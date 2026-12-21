// E5 memory model tests: one capacity-limited memory text/file per employee,
// Unicode character counting, domain validation (no silent truncation),
// file mirroring/pruning, and legacy memory-entry migration.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyCommand, CrewError } from '../src/host/domain.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { CrewStore } from '../src/host/store.js'
import { DEFAULT_MEMORY_CAPACITY, MemoryStore, memoryCharCount, normalizeMemoryText } from '../src/host/memory.js'

test('memory characters are Unicode code points and legacy entry arrays normalize to one text', () => {
  assert.equal(memoryCharCount('你好a😀'), 4)
  assert.equal(memoryCharCount('  你好\r\n世界  '), 5)
  assert.equal(normalizeMemoryText([{ text: '第一条' }, { text: '第二条' }, { text: '  ' }]), '第一条\n第二条')
  assert.equal(normalizeMemoryText('  a\r\nb  '), 'a\nb')
  assert.equal(normalizeMemoryText(null), '')
})

test('domain rejects over-capacity memory and invalid capacity without truncating', () => {
  const state = createSeedState()
  const eula = state.employees.find(e => e.id === 'emp-eula')
  assert.equal(typeof eula.memory, 'string')
  assert.equal(eula.memoryCapacity, DEFAULT_MEMORY_CAPACITY)
  const original = eula.memory
  assert.throws(
    () => applyCommand(state, 'employee.memory.set', { employeeId: 'emp-eula', text: '字'.repeat(4001) }),
    err => err instanceof CrewError && err.code === 'memory_capacity_exceeded' && /超出容量/.test(err.message),
  )
  assert.equal(state.employees.find(e => e.id === 'emp-eula').memory, original, 'rejected write leaves memory untouched')
  assert.throws(() => applyCommand(state, 'employee.memory.set', { employeeId: 'emp-eula', capacity: 50 }), err => err.code === 'memory_capacity_invalid')
  assert.throws(() => applyCommand(state, 'employee.memory.set', { employeeId: 'emp-eula', capacity: 200001 }), err => err.code === 'memory_capacity_invalid')
  // Raise capacity, write 6000 chars, then lowering capacity below current usage must fail.
  applyCommand(state, 'employee.memory.set', { employeeId: 'emp-eula', text: '甲'.repeat(6000), capacity: 8000 })
  let current = state.employees.find(e => e.id === 'emp-eula')
  assert.equal(current.memoryCapacity, 8000)
  assert.equal(memoryCharCount(current.memory), 6000)
  assert.throws(
    () => applyCommand(state, 'employee.memory.set', { employeeId: 'emp-eula', text: current.memory, capacity: 4000 }),
    err => err.code === 'memory_capacity_exceeded',
  )
  current = state.employees.find(e => e.id === 'emp-eula')
  assert.equal(current.memoryCapacity, 8000, 'failed capacity change leaves capacity untouched')
  // employee.save accepts memory string + capacity; legacy array still normalizes.
  const saved = applyCommand(state, 'employee.save', {
    isNew: true,
    draft: { id: 'memoryTester', name: '记忆测试员', memory: '  a\r\nb  ', memoryCapacity: 500, model: { provider: 'deepseek-account', model: 'deepseek-flash' } },
  })
  const created = state.employees.find(e => e.id === saved.result.id)
  assert.equal(created.memory, 'a\nb')
  assert.equal(created.memoryCapacity, 500)
  const imported = applyCommand(state, 'library.import', { items: [{ name: '旧包员工', memory: [{ text: '旧条目一' }, { text: '旧条目二' }] }] })
  assert.equal(imported.result.imported, 1)
  const imp = state.employees.find(e => e.name === '旧包员工')
  assert.equal(imp.memory, '旧条目一\n旧条目二')
  assert.equal(imp.memoryCapacity, 4000)
  // Over-capacity employee.save is rejected, not truncated.
  assert.throws(
    () => applyCommand(state, 'employee.save', { isNew: true, draft: { id: 'tooLongMemory', name: '超限员工', memory: 'x'.repeat(401), memoryCapacity: 400 } }),
    err => err.code === 'memory_capacity_exceeded',
  )
  assert.ok(!state.employees.some(e => e.name === '超限员工'))
})

test('MemoryStore mirrors state to per-employee files, prunes deleted employees and rejects unsafe ids', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-memory-'))
  const store = new MemoryStore({ dir })
  const state = createSeedState()
  store.syncFromState(state)
  const files = readdirSync(join(dir, 'memories')).sort()
  assert.deepEqual(files, ['emp-eula.md', 'emp-test-arch.md', 'emp-test-ops.md', 'emp-test-writer.md', 'emp-yoimiya.md'])
  assert.match(readFileSync(join(dir, 'memories', 'emp-eula.md'), 'utf8'), /用户希望用中文沟通/)
  assert.equal(readFileSync(join(dir, 'memories', 'emp-test-ops.md'), 'utf8'), '')
  // Update one, delete another, sync again.
  state.employees.find(e => e.id === 'emp-eula').memory = '新的记忆\r\n第二行'
  state.employees = state.employees.filter(e => e.id !== 'emp-test-ops')
  store.syncFromState(state)
  assert.equal(readFileSync(join(dir, 'memories', 'emp-eula.md'), 'utf8'), '新的记忆\n第二行\n')
  assert.ok(!existsSync(join(dir, 'memories', 'emp-test-ops.md')), 'deleted employee memory file pruned')
  assert.match(readFileSync(join(dir, 'memories', 'emp-test-arch.md'), 'utf8'), /边界与验收/)
  // Path traversal ids are rejected and never touch files outside /memories.
  assert.throws(() => store.write('../escape', 'bad'), /非法的员工 id/)
  assert.ok(!existsSync(join(dir, 'escape.md')))
  assert.throws(() => store.read('a/b'), /非法的员工 id/)
  // Idempotent sync does not rewrite unchanged files.
  assert.deepEqual(store.syncFromState(state), { changed: 0, removed: 0 })
})

test('legacy state.json with entry-list memory migrates to a string + 4000 capacity on load', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-legacy-memory-'))
  const file = join(dir, 'state.json')
  const legacy = createSeedState()
  legacy.employees[0].memory = [{ id: 'mem-e1', text: '旧条目一' }, { id: 'mem-e2', text: '旧条目二' }]
  delete legacy.employees[0].memoryCapacity
  delete legacy.employees[0].memoryUpdatedAt
  writeFileSync(file, JSON.stringify(legacy), 'utf8')
  const store = new CrewStore({ file, createSeed: createSeedState })
  const snap = await store.snapshot()
  const eula = snap.state.employees.find(e => e.id === 'emp-eula')
  assert.equal(eula.memory, '旧条目一\n旧条目二')
  assert.equal(eula.memoryCapacity, 4000)
  assert.equal(typeof eula.memoryUpdatedAt, 'number')
})
