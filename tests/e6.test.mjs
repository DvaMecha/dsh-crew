// E6 pure/boundary tests: handoff mention parsing, context compression,
// room auto-handoff settings, usage statistics aggregation and legacy defaults.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyCommand, CrewError } from '../src/host/domain.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { CrewStore } from '../src/host/store.js'
import { buildRoomDeltaContext, CONTEXT_BUDGET, formatContextLine } from '../src/host/context.js'
import { DEFAULT_HANDOFF_LIMIT, normalizeHandoffLimit, parseHandoffMentions, roomAutoHandoff } from '../src/host/handoff.js'

test('E6 handoff mention parsing ignores quotes/@all and matches names or member ids', () => {
  const state = createSeedState()
  const room = state.rooms.find(r => r.id === 'room-general')
  const employees = state.employees
  assert.deepEqual(parseHandoffMentions('@阿澈 请接手，@emp-test-writer 也看一下', room, employees).map(e => e.id), ['emp-test-arch', 'emp-test-writer'])
  assert.deepEqual(parseHandoffMentions('> @阿澈 这是引用\n@小满 请跟进', room, employees).map(e => e.id), ['emp-test-writer'], 'quoted mention ignored')
  assert.deepEqual(parseHandoffMentions('@all 大家看一下', room, employees), [], '@all ignored for AI authors')
  assert.deepEqual(parseHandoffMentions('@阿岚 请整理', state.rooms.find(r => r.id === 'room-lab'), employees).map(e => e.id), ['emp-test-ops'], 'unavailable members are parsed but filtered by the orchestrator')
  assert.deepEqual(parseHandoffMentions('没有点名', room, employees), [])
  assert.equal(normalizeHandoffLimit(6), 6)
  assert.equal(normalizeHandoffLimit(99), 6, 'invalid falls back')
  assert.equal(roomAutoHandoff(undefined), true)
  assert.equal(roomAutoHandoff({ autoHandoff: false }), false)
  assert.equal(DEFAULT_HANDOFF_LIMIT, 6)
})

test('E6 context compression keeps recent messages verbatim and summarizes older ones within budget', () => {
  const state = createSeedState()
  const small = [
    { id: 'a', roomId: 'room-general', type: 'user', content: '你好', time: 1 },
    { id: 'b', roomId: 'room-general', type: 'assistant', senderId: 'emp-eula', content: '你好，我是优菈。', time: 2 },
  ]
  const smallOut = buildRoomDeltaContext({ delta: small, state })
  assert.equal(smallOut.compressed, false)
  assert.equal(smallOut.kept, 2)
  assert.equal(smallOut.omitted, 0)
  assert.match(smallOut.text, /用户：你好/)
  assert.match(smallOut.text, /优菈（前端工程师 · 需求分析）：你好，我是优菈。/)
  // 60 older messages with long content exceed both message and character budgets.
  const big = []
  for (let i = 0; i < 60; i++) {
    big.push({
      id: 'm' + i, roomId: 'room-general', type: i % 3 === 0 ? 'user' : (i % 3 === 1 ? 'assistant' : 'system'),
      senderId: 'emp-eula', time: i,
      content: `历史消息 #${i} ` + '内容'.repeat(500),
    })
  }
  big.push({ id: 'latest', roomId: 'room-general', type: 'assistant', senderId: 'emp-test-arch', content: '最新结论：已经完成。', time: 999 })
  const rawChars = big.map(m => formatContextLine(m, state)).join('\n').length
  const out = buildRoomDeltaContext({ delta: big, state })
  assert.equal(out.compressed, true)
  assert.equal(out.total, 61)
  assert.ok(out.omitted > 0, 'older messages were compressed')
  assert.ok(out.kept <= CONTEXT_BUDGET.maxMessages && out.kept >= 1)
  assert.ok(out.text.includes('更早'), 'compressed digest header present')
  assert.ok(out.text.includes('最近房间动态 · 完整保留'))
  assert.ok(out.text.includes('最新结论：已经完成。'), 'most recent message always preserved')
  assert.ok(out.text.length < rawChars, 'compressed prompt is smaller than raw transcript')
  assert.ok(out.text.length <= CONTEXT_BUDGET.maxChars + CONTEXT_BUDGET.summaryMax + 600, `compressed output stays bounded: ${out.text.length}`)
  assert.equal(formatContextLine(big[0], state).length <= CONTEXT_BUDGET.singleMax + 20, true, 'single message is clipped')
})

test('E6 room settings domain validates auto-handoff fields and records system events', () => {
  const state = createSeedState()
  const room = state.rooms.find(r => r.id === 'room-general')
  assert.equal(room.autoHandoff, true)
  assert.equal(room.handoffLimit, 6)
  applyCommand(state, 'room.update', { roomId: 'room-general', patch: { autoHandoff: false, handoffLimit: 3 } })
  assert.equal(room.autoHandoff, false)
  assert.equal(room.handoffLimit, 3)
  assert.ok(state.messages.some(m => m.type === 'system' && m.content.includes('AI 自动接棒已关闭')))
  assert.ok(state.messages.some(m => m.type === 'system' && m.content.includes('自动接棒上限已改为 3 次')))
  assert.throws(() => applyCommand(state, 'room.update', { roomId: 'room-general', patch: { handoffLimit: 99 } }), err => err instanceof CrewError && err.code === 'invalid_handoff_limit')
  assert.throws(() => applyCommand(state, 'room.update', { roomId: 'room-general', patch: { handoffLimit: 0 } }), err => err.code === 'invalid_handoff_limit')
  assert.throws(() => applyCommand(state, 'room.create', { draft: { name: '新群', members: [{ employeeId: 'emp-eula', role: '成员' }], handoffLimit: 1.5 } }), err => err.code === 'invalid_handoff_limit')
  const created = applyCommand(state, 'room.create', { draft: { name: '新群', members: [{ employeeId: 'emp-eula', role: '成员' }], autoHandoff: false, handoffLimit: 2 } })
  const nr = state.rooms.find(r => r.id === created.result.roomId)
  assert.equal(nr.autoHandoff, false)
  assert.equal(nr.handoffLimit, 2)
  applyCommand(state, 'view.set', { view: 'usage' })
  assert.equal(state.activeView, 'usage')
})

test('E6 usage.record aggregates totals/byEmployee/byRoom and old state gets defaults', async () => {
  const state = createSeedState()
  applyCommand(state, 'usage.record', { roomId: 'room-general', employeeId: 'emp-eula', usage: { inputTokens: 100, outputTokens: 25, totalTokens: 125, cacheReadTokens: 80, cacheWriteTokens: 10, reasoningTokens: 7 }, durationMs: 1200 })
  applyCommand(state, 'usage.record', { roomId: 'room-general', employeeId: 'emp-eula', usage: { inputTokens: 50, outputTokens: 10 }, durationMs: 800 })
  applyCommand(state, 'usage.record', { roomId: 'room-lab', employeeId: 'emp-test-writer', usage: { inputTokens: 10, outputTokens: 5 }, durationMs: 500 })
  const usage = state.usage
  assert.equal(usage.totals.runs, 3)
  assert.equal(usage.totals.inputTokens, 160)
  assert.equal(usage.totals.outputTokens, 40)
  assert.equal(usage.totals.totalTokens, 125 + 60 + 15, 'totalTokens falls back to input+output when absent')
  assert.equal(usage.totals.cacheReadTokens, 80)
  assert.equal(usage.totals.reasoningTokens, 7)
  assert.equal(usage.totals.durationMs, 2500)
  assert.equal(usage.byEmployee['emp-eula'].runs, 2)
  assert.equal(usage.byEmployee['emp-eula'].totalTokens, 185)
  assert.equal(usage.byEmployee['emp-test-writer'].totalTokens, 15)
  assert.equal(usage.byRoom['room-general'].runs, 2)
  assert.equal(usage.byRoom['room-lab'].runs, 1)
  assert.throws(() => applyCommand(state, 'usage.record', { roomId: 'room-general', employeeId: 'nope', usage: {} }), err => err.code === 'employee_not_found')
  // Legacy state (pre-E6) normalizes room defaults + usage buckets.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-e6-legacy-'))
  const file = join(dir, 'state.json')
  const legacy = createSeedState()
  for (const room of legacy.rooms) { delete room.autoHandoff; delete room.handoffLimit }
  delete legacy.usage
  writeFileSync(file, JSON.stringify(legacy), 'utf8')
  const store = new CrewStore({ file, createSeed: createSeedState })
  const snap = await store.snapshot()
  for (const room of snap.state.rooms) {
    assert.equal(room.autoHandoff, true)
    assert.equal(room.handoffLimit, 6)
  }
  assert.equal(snap.state.usage.totals.runs, 0)
  assert.equal(snap.state.usage.totals.totalTokens, 0)
  assert.deepEqual(snap.state.usage.byEmployee, {})
})
