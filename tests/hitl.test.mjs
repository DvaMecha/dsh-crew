// E6.5 human-in-the-loop helpers + room settings validation/defaults.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyCommand, CrewError } from '../src/host/domain.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { CrewStore } from '../src/host/store.js'
import { DEFAULT_HITL_TIMEOUT_SEC, MAX_HITL_TIMEOUT_SEC, cleanPermissionPreset, normalizeHitlTimeoutSec, normalizeQuestionAnswers, sanitizeHitlQuestions } from '../src/host/hitl.js'

test('E6.5 HITL timeout helpers: default 120s, 0 = wait forever, invalid falls back', () => {
  assert.equal(DEFAULT_HITL_TIMEOUT_SEC, 120)
  assert.equal(MAX_HITL_TIMEOUT_SEC, 1800)
  assert.equal(normalizeHitlTimeoutSec(undefined), 120)
  assert.equal(normalizeHitlTimeoutSec(0), 0)
  assert.equal(normalizeHitlTimeoutSec('30'), 30)
  assert.equal(normalizeHitlTimeoutSec(1800), 1800)
  assert.equal(normalizeHitlTimeoutSec(-1), 120)
  assert.equal(normalizeHitlTimeoutSec(1801), 120)
  assert.equal(normalizeHitlTimeoutSec(2.5), 120)
  assert.equal(cleanPermissionPreset('  workspace-write  '), 'workspace-write')
  assert.equal(cleanPermissionPreset(undefined), '')
})

test('E6.5 question answer normalization filters to offered labels and keeps custom text', () => {
  const questions = [
    { id: 'q1', question: '方案？', options: [{ label: 'A' }, { label: 'B' }] },
    { id: 'q2', question: '补充？' },
    { id: 'q3', question: '多选？', multiSelect: true, options: [{ label: 'X' }, { label: 'Y' }] },
  ]
  const ans = normalizeQuestionAnswers(questions, [
    { id: 'q1', selected: ['A', '伪造选项', 'A'] },
    { id: 'q2', selected: ['nope'], custom: '  自定义内容  ' },
    { id: 'q3', selected: ['X', 'Y', 'Z'], custom: '更多' },
  ])
  assert.deepEqual(ans, [
    { id: 'q1', selected: ['A'] },
    { id: 'q2', selected: [], custom: '自定义内容' },
    { id: 'q3', selected: ['X', 'Y'], custom: '更多' },
  ])
  assert.deepEqual(normalizeQuestionAnswers(questions, []), [{ id: 'q1', selected: [] }, { id: 'q2', selected: [] }, { id: 'q3', selected: [] }])
  const sanitized = sanitizeHitlQuestions([{ id: 1, question: 'Q', options: [{ label: 'A', description: 'd' }], multiSelect: true }])
  assert.deepEqual(sanitized, [{ id: '1', question: 'Q', options: [{ label: 'A', description: 'd' }], multiSelect: true }])
})

test('E6.5 room settings validate/store HITL wait and DSH permission preset, with defaults on old state', async () => {
  const state = createSeedState()
  const room = state.rooms.find(r => r.id === 'room-general')
  assert.equal(room.hitlTimeoutSec, 120)
  assert.equal(room.permissionPreset, '')
  applyCommand(state, 'room.update', { roomId: 'room-general', patch: { hitlTimeoutSec: 0, permissionPreset: 'workspace-write' } })
  assert.equal(room.hitlTimeoutSec, 0)
  assert.equal(room.permissionPreset, 'workspace-write')
  assert.ok(state.messages.some(m => m.type === 'system' && m.content.includes('一直等待（不超时）')))
  assert.ok(state.messages.some(m => m.type === 'system' && m.content.includes('DSH 权限预设已改为：workspace-write')))
  applyCommand(state, 'room.update', { roomId: 'room-general', patch: { hitlTimeoutSec: 45, permissionPreset: 'danger-full-access' } })
  assert.equal(room.hitlTimeoutSec, 45)
  assert.equal(room.permissionPreset, 'danger-full-access')
  assert.ok(state.messages.some(m => m.type === 'system' && m.content.includes('人工响应超时已改为 45 秒')))
  assert.throws(() => applyCommand(state, 'room.update', { roomId: 'room-general', patch: { hitlTimeoutSec: 1801 } }), err => err instanceof CrewError && err.code === 'invalid_hitl_timeout')
  assert.throws(() => applyCommand(state, 'room.update', { roomId: 'room-general', patch: { hitlTimeoutSec: -1 } }), err => err.code === 'invalid_hitl_timeout')
  const created = applyCommand(state, 'room.create', { draft: { name: 'HITL 群', members: [{ employeeId: 'emp-eula', role: '成员' }], hitlTimeoutSec: 30, permissionPreset: 'workspace-write' } })
  const nr = state.rooms.find(r => r.id === created.result.roomId)
  assert.equal(nr.hitlTimeoutSec, 30)
  assert.equal(nr.permissionPreset, 'workspace-write')
  assert.throws(() => applyCommand(state, 'room.create', { draft: { name: '坏群', members: [{ employeeId: 'emp-eula', role: '成员' }], hitlTimeoutSec: 99.5 } }), err => err.code === 'invalid_hitl_timeout')
  // Old state without E6.5 fields normalizes to defaults.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-hitl-legacy-'))
  const file = join(dir, 'state.json')
  const legacy = createSeedState()
  for (const r of legacy.rooms) { delete r.hitlTimeoutSec; delete r.permissionPreset }
  writeFileSync(file, JSON.stringify(legacy), 'utf8')
  const store = new CrewStore({ file, createSeed: createSeedState })
  const snap = await store.snapshot()
  for (const r of snap.state.rooms) {
    assert.equal(r.hitlTimeoutSec, 120)
    assert.equal(r.permissionPreset, '')
  }
})
