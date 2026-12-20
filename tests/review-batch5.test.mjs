// Regression tests for review batch 5: R13 mention resolution, R21 strict import
// validation, R25 context truncation semantics, R26 memoryUpdatedAt round-trip.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCommand } from '../src/host/domain.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { parseHandoffMentions, parseHumanMentions } from '../src/host/handoff.js'
import { normalizeImportPayload, previewImportPayload, RS_BUNDLE_FORMAT, EMPLOYEE_FORMAT_V2, LIBRARY_FORMAT_V2, buildEmployeePackage } from '../src/host/employee-format.js'
import { buildRoomDeltaContext, formatContextLine, CONTEXT_BUDGET } from '../src/host/context.js'

test('R13 longest-token mention resolver prevents imported-name prefix from waking the original employee', () => {
  const employees = [
    { id: 'emp-a', name: '甲', model: {} },
    { id: 'emp-b', name: '甲（导入）', model: {} },
    { id: 'emp-c', name: '甲乙', model: {} },
  ]
  const room = { id: 'r', members: employees.map(e => ({ employeeId: e.id, role: '成员' })) }
  assert.deepEqual(parseHandoffMentions('@甲（导入） 请回复', room, employees).map(e => e.id), ['emp-b'])
  assert.deepEqual(parseHandoffMentions('@甲（导入） @甲 请看', room, employees).map(e => e.id), ['emp-b', 'emp-a'])
  assert.deepEqual(parseHandoffMentions('> @甲（导入） 引用不触发\n普通内容', room, employees), [])
  assert.deepEqual(parseHandoffMentions('@甲 和 @甲乙', room, employees).map(e => e.id), ['emp-a', 'emp-c'])
  assert.deepEqual(parseHandoffMentions('@emp-b 用稳定 ID', room, employees).map(e => e.id), ['emp-b'])
  assert.deepEqual(parseHandoffMentions('@emp-a2 不是合法 ID 提及', room, employees), [], 'ASCII id boundary required')
  assert.deepEqual(parseHandoffMentions('@all 不触发 AI 接棒', room, employees), [])
  const humanSingle = parseHumanMentions('@甲（导入） 请回复', room, employees)
  assert.equal(humanSingle.wantsAll, false)
  assert.deepEqual(humanSingle.mentioned.map(e => e.id), ['emp-b'])
  assert.deepEqual(parseHumanMentions('> @甲\n@甲（导入） 请', room, employees).mentioned.map(e => e.id), ['emp-b'])
  assert.equal(parseHumanMentions('@all 开会', room, employees).wantsAll, true)
  assert.equal(parseHumanMentions('> @all 只是引用', room, employees).wantsAll, false)
})

test('R13 domain message.send uses the same resolver for single/double mentions, stable ids and @all', () => {
  const state = createSeedState()
  const imp = { ...state.employees.find(e => e.id === 'emp-eula'), id: 'emp-eula-imported', handle: 'eula', name: '优菈（导入）' }
  state.employees.push(imp)
  const room = state.rooms.find(r => r.id === 'room-general')
  room.members.push({ employeeId: imp.id, role: '前端' })
  let out = applyCommand(state, 'message.send', { roomId: 'room-general', text: '@优菈（导入） 请回复' }).result
  assert.deepEqual(out.targets.map(t => t.id), ['emp-eula-imported'], 'single mention wakes only the imported duplicate')
  out = applyCommand(state, 'message.send', { roomId: 'room-general', text: '@优菈（导入） @优菈 两位一起' }).result
  assert.deepEqual(out.targets.map(t => t.id).sort(), ['emp-eula', 'emp-eula-imported'])
  out = applyCommand(state, 'message.send', { roomId: 'room-general', text: '> @优菈（导入） 引用\n普通消息' }).result
  assert.deepEqual(out.targets, [])
  out = applyCommand(state, 'message.send', { roomId: 'room-general', text: '请 @emp-eula-imported 用 ID' }).result
  assert.deepEqual(out.targets.map(t => t.id), ['emp-eula-imported'])
  out = applyCommand(state, 'message.send', { roomId: 'room-general', text: '@all 全员' }).result
  assert.ok(out.targets.some(t => t.id === 'emp-eula') && out.targets.some(t => t.id === 'emp-eula-imported'))
})

test('R21 known-version import validates types/missing fields explicitly; unsupported versions never count as importable', () => {
  const validB = { name: '合法员工乙', soul: '人设', memory: '有效正文', memoryCapacity: 4000, model: { provider: 'yitian', model: 'gpt-6.1-sol' }, skills: ['research'] }
  const payload = {
    format: LIBRARY_FORMAT_V2, schemaVersion: 2,
    employees: [
      { ...validB, name: '坏记忆对象甲', memory: { text: '对象不是文本' } },
      validB,
      { ...validB, name: '缺失记忆', memory: undefined },
      { ...validB, name: '缺失容量', memoryCapacity: undefined },
      { ...validB, name: '容量类型错', memoryCapacity: '4000' },
      { ...validB, name: '人设类型错', soul: { text: 'x' } },
    ],
  }
  const out = normalizeImportPayload(payload)
  assert.equal(out.items.length, 1, 'only the valid v2 employee is importable')
  assert.equal(out.items[0].name, '合法员工乙')
  assert.equal(out.items[0].memory, '有效正文')
  const skipText = out.skipped.join('\n')
  assert.match(skipText, /坏记忆对象甲: invalid_memory_type/)
  assert.match(skipText, /缺失记忆: missing_memory/)
  assert.match(skipText, /缺失容量: missing_memory_capacity/)
  assert.match(skipText, /容量类型错: invalid_memory_capacity/)
  assert.match(skipText, /人设类型错: invalid_soul_type/)
  const preview = previewImportPayload(payload)
  assert.equal(preview.count, out.items.length)
  assert.equal(preview.skipped.length, out.skipped.length)
  // Explicitly unsupported package versions are rejected as a whole.
  for (const bad of [
    { format: 'dsh-crew.library/3', schemaVersion: 3, employees: [validB] },
    { format: LIBRARY_FORMAT_V2, schemaVersion: 3, employees: [validB] },
    { format: EMPLOYEE_FORMAT_V2, schemaVersion: 99, employee: validB },
  ]) {
    const r = normalizeImportPayload(bad)
    assert.equal(r.items.length, 0)
    assert.equal(r.skipped.length, 1)
    assert.match(r.skipped[0], /unsupported_format|unsupported_schema_version/)
    assert.equal(previewImportPayload(bad).count, 0)
  }
  // Legacy v1 arrays remain supported, malformed entry types are reported.
  const legacy = normalizeImportPayload({ format: 'dsh-crew.library/1', employees: [
    { name: '旧包员工', memory: ['条目一', { text: '条目二' }], soul: 's' },
    { name: '旧包坏条目', memory: ['好', { text: 123 }] },
    { name: '旧包对象错', memory: { text: 'x' } },
  ] })
  assert.equal(legacy.items.length, 1)
  assert.equal(legacy.items[0].memory, '条目一\n条目二')
  assert.match(legacy.skipped.join('\n'), /旧包坏条目: invalid_memory_entry_type/)
  assert.match(legacy.skipped.join('\n'), /旧包对象错: invalid_memory_type/)
  // Raw single objects infer legacy format: missing memory is defaulted with a warning, not silently for v2.
  const raw = normalizeImportPayload({ name: '裸对象员工', soul: 's' })
  assert.equal(raw.items.length, 1)
  assert.ok(raw.warnings.some(w => w.includes('缺少 memory')))
})

test('R21 RS adapter reports malformed top-level memory instead of masking it with files memory', () => {
  const recordA = { profile: 'rs-a', displayName: '坏记忆旧员工', soul: '人设', memory: { text: '坏' }, files: { 'MEMORY.md': '文件里的有效记忆' } }
  const recordB = { profile: 'rs-b', displayName: '正常旧员工', soul: '人设', files: { 'MEMORY.md': '文件有效记忆' } }
  const recordC = { profile: 'rs-c', displayName: '只有元数据' }
  const out = normalizeImportPayload({ format: RS_BUNDLE_FORMAT, employees: [recordA, recordB, recordC] })
  assert.deepEqual(out.items.map(i => i.name), ['正常旧员工'])
  assert.equal(out.items[0].memory, '文件有效记忆')
  assert.match(out.skipped.join('\n'), /坏记忆旧员工: invalid_memory_type/)
  assert.match(out.skipped.join('\n'), /只有元数据: missing_employee_content/)
  // Top-level memory string still takes precedence over files even if empty.
  const explicitEmpty = normalizeImportPayload({ format: RS_BUNDLE_FORMAT, employees: [{ profile: 'rs-d', name: '显式空记忆', soul: '人设', memory: '', files: { 'MEMORY.md': '不应回退' } }] })
  assert.equal(explicitEmpty.items[0].memory, '')
})

test('R25 context keeps newest long message in full when budget allows; truncation preserves tail and is labelled', () => {
  const state = createSeedState()
  const longButFits = '开头' + '甲'.repeat(2600) + '末尾验收条件_END'
  const single = [{ id: 'm-1', type: 'user', content: longButFits, time: Date.now() }]
  let out = buildRoomDeltaContext({ delta: single, state })
  assert.equal(out.compressed, false)
  assert.equal(out.omitted, 0)
  assert.ok(out.text.includes('末尾验收条件_END'), 'tail must survive when the total budget is sufficient')
  assert.ok(out.text.includes(longButFits), 'the whole newest message is preserved, not truncated at 2500')
  assert.ok(!out.text.includes('已截断'))
  assert.equal(formatContextLine(single[0], state, 100).includes('末尾验收条件_END'), true, 'explicit truncation keeps the tail')
  assert.ok(formatContextLine(single[0], state, 100).length <= 100)
  assert.match(formatContextLine(single[0], state, 100), /已截断.*房间日志消息 m-1/)

  // A single message larger than the recent budget must be explicitly truncated (head+tail) and never called 完整保留.
  const huge = '超大开头' + '乙'.repeat(14000) + '尾部关键信息_TAIL_XYZ'
  const hugeOut = buildRoomDeltaContext({ delta: [{ id: 'm-huge', type: 'assistant', senderId: 'emp-eula', content: huge, time: Date.now() }], state })
  assert.equal(hugeOut.compressed, true)
  assert.equal(hugeOut.truncated, 1)
  assert.ok(hugeOut.text.includes('尾部关键信息_TAIL_XYZ'))
  assert.match(hugeOut.text, /已截断 \d+ 字符；完整原文见房间日志消息 m-huge/)
  assert.match(hugeOut.text, /部分消息因单条超长被截断/)
  assert.ok(!hugeOut.text.includes('完整保留'), 'truncated recent content must not be labelled 完整保留')
  assert.ok(hugeOut.text.length < huge.length, 'model-facing text is actually bounded')

  // Long history: oldest summarized, newest messages kept verbatim (including their tails).
  const many = []
  for (let i = 0; i < 36; i++) many.push({ id: `m-${i}`, type: 'user', content: `消息${i} ` + '丙'.repeat(480) + ` 末尾${i}_END`, time: Date.now() - (36 - i) * 1000 })
  const hist = buildRoomDeltaContext({ delta: many, state })
  assert.equal(hist.compressed, true)
  assert.equal(hist.truncated, 0)
  assert.match(hist.text, /更早 \d+ 条消息已自动压缩/)
  assert.match(hist.text, /【最近房间动态 · 完整保留】/)
  assert.ok(hist.text.includes('末尾35_END'), 'newest message tail preserved')
  assert.ok(hist.text.includes('末尾34_END'), 'second-newest message preserved')
  assert.ok(!hist.text.includes('末尾0_END'), 'oldest message moved into summary only')
  assert.equal(hist.kept <= 16 && hist.kept >= 1, true)
})

test('R26 memoryUpdatedAt survives export/import and non-memory edits; memory edits still advance it', () => {
  const state = createSeedState()
  const historical = 1700000000000
  const emp = state.employees.find(e => e.id === 'emp-eula')
  emp.memory = '历史记忆'
  emp.memoryCapacity = 4000
  emp.memoryUpdatedAt = historical
  const pkg = buildEmployeePackage(emp, { exportedAt: '2026-01-01T00:00:00.000Z' })
  assert.equal(pkg.employee.memoryUpdatedAt, historical)
  const normalized = normalizeImportPayload(pkg)
  assert.equal(normalized.items[0].memoryUpdatedAt, historical)
  applyCommand(state, 'library.import', { items: normalized.items })
  const imported = state.employees.find(e => e.name === '优菈（导入）')
  assert.ok(imported)
  const importedId = imported.id
  const current = () => state.employees.find(e => e.id === importedId)
  assert.equal(current().memoryUpdatedAt, historical, 'domain import preserves the historical timestamp')
  // Missing timestamp falls back to import time (not 0/undefined).
  const before = Date.now()
  const noTs = normalizeImportPayload({ format: EMPLOYEE_FORMAT_V2, schemaVersion: 2, employee: { ...pkg.employee, name: '无时间戳员工', memoryUpdatedAt: undefined } })
  assert.ok(noTs.items[0].memoryUpdatedAt >= before)
  // Profile-only edit keeps memory timestamp; explicit memory edit advances it.
  applyCommand(state, 'employee.save', { isNew: false, draft: { id: importedId, title: '新岗位' } })
  assert.equal(current().memoryUpdatedAt, historical)
  assert.equal(current().memory, '历史记忆')
  applyCommand(state, 'employee.save', { isNew: false, draft: { id: importedId, memory: '改写后的记忆', memoryCapacity: 4000, expectedMemoryUpdatedAt: historical } })
  assert.ok(current().memoryUpdatedAt > historical)
  assert.equal(current().memory, '改写后的记忆')
})
