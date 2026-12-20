// Regression tests for review batch 3 (R05 memory concurrency/editor patch,
// R06 recovery protects memories/backups/version/read failures, R19 durable rev).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CrewStore } from '../src/host/store.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { MemoryStore } from '../src/host/memory.js'

function tempDir(prefix) { return mkdtempSync(join(tmpdir(), `dsh-crew-${prefix}-`)) }
function makeStore(dir, extra = {}) {
  return new CrewStore({ file: join(dir, 'state.json'), createSeed: createSeedState, ...extra })
}
async function expectRejectCode(fn, code) {
  let caught = null
  try { await fn() } catch (err) { caught = err }
  assert.ok(caught, `expected rejection with code ${code}`)
  assert.equal(caught.code, code)
  return caught
}

test('R05 memory append merges inside the store queue; concurrent appends both survive and overflow rejects one', async () => {
  const dir = tempDir('r05')
  const store = makeStore(dir)
  const memory = new MemoryStore({ dir })
  await store.snapshot()
  await store.command('employee.memory.set', { employeeId: 'emp-eula', text: 'BASE', capacity: 4000 })
  const results = await Promise.allSettled([
    store.command('employee.memory.set', { employeeId: 'emp-eula', append: 'APPEND_A' }),
    store.command('employee.memory.set', { employeeId: 'emp-eula', append: 'APPEND_B' }),
  ])
  for (const r of results) assert.equal(r.status, 'fulfilled', 'concurrent appends should both succeed when they fit')
  let snap = await store.snapshot()
  let emp = snap.state.employees.find(e => e.id === 'emp-eula')
  assert.equal(emp.memory, 'BASE\nAPPEND_A\nAPPEND_B', 'neither append may overwrite the other')
  assert.equal(emp.memory.split('APPEND_A').length - 1, 1)
  assert.equal(emp.memory.split('APPEND_B').length - 1, 1)
  let updatedAt = emp.memoryUpdatedAt
  memory.syncFromState(snap.state)
  assert.equal(memory.read('emp-eula').trim(), emp.memory)

  // Append overflow is rejected at the queue's latest-value check; earlier append stays.
  await store.command('employee.memory.set', { employeeId: 'emp-eula', text: 'X'.repeat(70), capacity: 100 })
  const [ok, tooBig] = await Promise.allSettled([
    store.command('employee.memory.set', { employeeId: 'emp-eula', append: 'A'.repeat(15) }), // 70+1+15=86 fits
    store.command('employee.memory.set', { employeeId: 'emp-eula', append: 'B'.repeat(15) }), // 86+1+15=102 > 100 rejected
  ])
  assert.equal(ok.status, 'fulfilled')
  assert.equal(tooBig.status, 'rejected')
  assert.equal(tooBig.reason.code, 'memory_capacity_exceeded')
  snap = await store.snapshot()
  emp = snap.state.employees.find(e => e.id === 'emp-eula')
  assert.ok(emp.memory.includes('A'.repeat(15)))
  assert.ok(!emp.memory.includes('B'.repeat(15)))
  memory.syncFromState(snap.state)
  assert.equal(memory.read('emp-eula').trim(), emp.memory)

  // Replace carries expected version: stale replace rejected, current succeeds.
  const staleVersion = updatedAt
  await expectRejectCode(() => store.command('employee.memory.set', { employeeId: 'emp-eula', text: 'STALE_REPLACE', expectedMemoryUpdatedAt: staleVersion }), 'memory_conflict')
  snap = await store.snapshot()
  assert.ok(snap.state.employees.find(e => e.id === 'emp-eula').memory.includes('A'.repeat(15)))
  const current = snap.state.employees.find(e => e.id === 'emp-eula').memoryUpdatedAt
  await store.command('employee.memory.set', { employeeId: 'emp-eula', text: 'FRESH_REPLACE', expectedMemoryUpdatedAt: current })
  snap = await store.snapshot()
  assert.equal(snap.state.employees.find(e => e.id === 'emp-eula').memory, 'FRESH_REPLACE')
  updatedAt = snap.state.employees.find(e => e.id === 'emp-eula').memoryUpdatedAt

  // Profile-only save must not overwrite concurrent memory or bump its timestamp.
  await store.command('employee.memory.set', { employeeId: 'emp-eula', append: 'AGENT_APPEND' })
  snap = await store.snapshot()
  const before = snap.state.employees.find(e => e.id === 'emp-eula')
  await store.command('employee.save', { isNew: false, draft: { id: 'emp-eula', title: '只改岗位' } })
  snap = await store.snapshot()
  const after = snap.state.employees.find(e => e.id === 'emp-eula')
  assert.equal(after.title, '只改岗位')
  assert.equal(after.memory, before.memory)
  assert.equal(after.memoryUpdatedAt, before.memoryUpdatedAt)
  assert.ok(after.memory.includes('AGENT_APPEND'))
  // Stale memory draft with expected version is rejected atomically (title not changed).
  await expectRejectCode(() => store.command('employee.save', { isNew: false, draft: { id: 'emp-eula', title: '不应该生效', memory: 'OLD_DRAFT', memoryCapacity: 4000, expectedMemoryUpdatedAt: staleVersion } }), 'memory_conflict')
  snap = await store.snapshot()
  assert.equal(snap.state.employees.find(e => e.id === 'emp-eula').title, '只改岗位')
  assert.ok(snap.state.employees.find(e => e.id === 'emp-eula').memory.includes('AGENT_APPEND'))
  // Capacity-only edit validates against current memory and does not change memory/timestamp.
  await store.command('employee.memory.set', { employeeId: 'emp-eula', capacity: 4000 })
  await store.command('employee.memory.set', { employeeId: 'emp-eula', append: 'M'.repeat(200) })
  snap = await store.snapshot()
  const beforeCapEdit = snap.state.employees.find(e => e.id === 'emp-eula')
  await expectRejectCode(() => store.command('employee.save', { isNew: false, draft: { id: 'emp-eula', memoryCapacity: 100 } }), 'memory_capacity_exceeded')
  await store.command('employee.save', { isNew: false, draft: { id: 'emp-eula', memoryCapacity: 5000 } })
  snap = await store.snapshot()
  assert.equal(snap.state.employees.find(e => e.id === 'emp-eula').memory, beforeCapEdit.memory)
  assert.equal(snap.state.employees.find(e => e.id === 'emp-eula').memoryUpdatedAt, beforeCapEdit.memoryUpdatedAt)
  memory.syncFromState(snap.state)
  assert.equal(memory.read('emp-eula').trim(), beforeCapEdit.memory)
})

test('R06 corrupt JSON recovery keeps backup, hydrates seed memory and does not prune imported memory files', async () => {
  const dir = tempDir('r06-corrupt')
  const memory = new MemoryStore({ dir })
  const store = makeStore(dir, { memoryDir: join(dir, 'memories') })
  await store.snapshot()
  // Import a non-seed employee + memory, and customize a seed employee's file.
  const imported = await store.command('library.import', { items: [{ name: '独立记忆员工', soul: 's', memory: '独立记忆不能被清理', memoryCapacity: 4000 }] })
  memory.syncFromState(imported.state)
  const importedId = imported.result.names.length ? imported.state.employees.find(e => e.name === '独立记忆员工').id : null
  assert.ok(importedId)
  memory.write('emp-eula', '种子员工独立文件里的新记忆')
  const stateFile = join(dir, 'state.json')
  const corrupt = '{"version":2,"employees":[{"id":"emp-eula"}], "rooms": [ BROKEN'
  writeFileSync(stateFile, corrupt, 'utf8')
  const reloaded = makeStore(dir, { memoryDir: join(dir, 'memories') })
  const snap = await reloaded.snapshot()
  assert.ok(snap.recovery && snap.recovery.kind === 'corrupt', 'recovery state exposed')
  assert.ok(snap.recovery.preserveUnknownMemories)
  assert.ok(snap.recovery.backupPath && existsSync(snap.recovery.backupPath), 'corrupt backup exists')
  assert.equal(readFileSync(snap.recovery.backupPath, 'utf8'), corrupt, 'backup is byte-identical to original corrupt state')
  assert.match(snap.warning, /备份|corrupt|恢复/)
  assert.equal(snap.state.employees.length, 5, 'seed restored')
  const eula = snap.state.employees.find(e => e.id === 'emp-eula')
  assert.equal(eula.memory, '种子员工独立文件里的新记忆', 'same-id seed employee memory hydrated from independent file')
  assert.ok(existsSync(join(dir, 'memories', `${importedId}.md`)), 'imported memory file still exists')
  // Host-style sync must not prune unknown files or overwrite hydrated seed memory during recovery.
  memory.syncFromState(snap.state, { prune: !snap.recovery.preserveUnknownMemories })
  assert.ok(existsSync(join(dir, 'memories', `${importedId}.md`)), 'unknown employee memory preserved during recovery')
  assert.equal(readFileSync(join(dir, 'memories', 'emp-eula.md'), 'utf8').trim(), '种子员工独立文件里的新记忆')
  assert.equal(memory.read(importedId).trim(), '独立记忆不能被清理')
})

test('R06 future version and read failures fail closed without reseeding; backup failure stops corrupt recovery', async () => {
  // Future version: original file and memories must be untouched.
  const dir1 = tempDir('r06-future')
  const memory1 = new MemoryStore({ dir: dir1 })
  memory1.write('emp-eula', 'future memory')
  const future = { version: 99, employees: [], rooms: [], tasks: [], messages: [], marker: 'FUTURE_STATE' }
  const futureText = JSON.stringify(future)
  writeFileSync(join(dir1, 'state.json'), futureText, 'utf8')
  const s1 = makeStore(dir1, { memoryDir: join(dir1, 'memories') })
  await expectRejectCode(() => s1.snapshot(), 'state_version_unsupported')
  assert.equal(readFileSync(join(dir1, 'state.json'), 'utf8'), futureText)
  assert.equal(memory1.read('emp-eula').trim(), 'future memory')
  assert.deepEqual(readdirSync(dir1).filter(n => n.includes('.corrupt-')), [], 'future version is not treated as corruption')

  // Backup failure: corrupt state + pre-existing directory at the exact backup path -> stop, no seed write.
  const dir2 = tempDir('r06-backupfail')
  const memory2 = new MemoryStore({ dir: dir2 })
  memory2.write('emp-test-arch', 'keep this memory')
  const corrupt2 = '{"version":2,TRUNCATED'
  const file2 = join(dir2, 'state.json')
  writeFileSync(file2, corrupt2, 'utf8')
  const realNow = Date.now
  const fixed = 1899999999999
  Date.now = () => fixed
  let backupDir = ''
  try {
    backupDir = `${file2}.corrupt-${fixed}-${process.pid}.bak`
    mkdirSync(backupDir, { recursive: true })
    writeFileSync(join(backupDir, 'blocker.txt'), 'x', 'utf8')
    const s2 = makeStore(dir2, { memoryDir: join(dir2, 'memories') })
    await expectRejectCode(() => s2.snapshot(), 'state_backup_failed')
  } finally {
    Date.now = realNow
  }
  assert.equal(readFileSync(file2, 'utf8'), corrupt2, 'corrupt original is still intact when backup failed')
  assert.equal(memory2.read('emp-test-arch').trim(), 'keep this memory')
  assert.ok(existsSync(join(backupDir, 'blocker.txt')))

  // Read failure (path is a directory): fail closed, no seed/backup, memory untouched.
  const dir3 = tempDir('r06-readfail')
  const memory3 = new MemoryStore({ dir: dir3 })
  memory3.write('emp-test-writer', 'writer preserved')
  mkdirSync(join(dir3, 'state.json'), { recursive: true })
  writeFileSync(join(dir3, 'state.json', 'sentinel.txt'), 'not state', 'utf8')
  const s3 = makeStore(dir3, { memoryDir: join(dir3, 'memories') })
  await expectRejectCode(() => s3.snapshot(), 'state_unreadable')
  assert.equal(readFileSync(join(dir3, 'state.json', 'sentinel.txt'), 'utf8'), 'not state')
  assert.equal(memory3.read('emp-test-writer').trim(), 'writer preserved')
  assert.deepEqual(readdirSync(dir3).filter(n => n.includes('.corrupt-')), [])
})

test('R19 store revision is durable and monotonic across restarts and reset', async () => {
  const dir = tempDir('r19')
  const file = join(dir, 'state.json')
  const store1 = new CrewStore({ file, createSeed: createSeedState })
  let snap = await store1.snapshot()
  assert.equal(snap.rev, 1)
  await store1.command('room.update', { roomId: 'room-general', patch: { displayMode: 'detailed' } })
  await store1.command('room.update', { roomId: 'room-general', patch: { handoffLimit: 4 } })
  const beforeRestartRev = (await store1.snapshot()).rev
  assert.equal(beforeRestartRev, 3)
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))._rev, 3, 'revision persisted in the state file')
  // Restart: same state, rev must not fall back to 1.
  const store2 = new CrewStore({ file, createSeed: createSeedState })
  snap = await store2.snapshot()
  assert.equal(snap.rev, beforeRestartRev, 'restart keeps monotonic revision')
  assert.equal(Object.prototype.hasOwnProperty.call(snap.state, '_rev'), false, 'internal _rev is not leaked into UI state')
  const next = await store2.command('room.update', { roomId: 'room-general', patch: { hitlTimeoutSec: 30 } })
  assert.equal(next.rev, beforeRestartRev + 1)
  // Reset also increments (never goes backwards), and survives another restart.
  const reset = await store2.command('state.reset', {})
  assert.equal(reset.rev, beforeRestartRev + 2)
  const store3 = new CrewStore({ file, createSeed: createSeedState })
  assert.equal((await store3.snapshot()).rev, beforeRestartRev + 2)
})

test('R05 re-review: frozen wall clock cannot make a stale memory replacement collide; memoryVersion + logical stamp reject it', async () => {
  const dir = tempDir('r05-frozen')
  const store = makeStore(dir)
  await store.snapshot()
  const realNow = Date.now
  const frozen = 1800000000000
  Date.now = () => frozen
  try {
    const base = await store.command('employee.memory.set', { employeeId: 'emp-eula', text: 'BASE', capacity: 4000 })
    const baseTs = base.result.memoryUpdatedAt
    const baseVer = base.result.memoryVersion
    assert.equal(typeof baseVer, 'number')
    const appended = await store.command('employee.memory.set', { employeeId: 'emp-eula', append: 'APPEND_UNDER_FROZEN_CLOCK' })
    assert.ok(appended.result.memoryUpdatedAt > baseTs, 'logical memory timestamp advances even if wall clock does not')
    assert.ok(appended.result.memoryVersion > baseVer, 'memoryVersion advances even if wall clock does not')
    // A stale replacement using the pre-append timestamp (from the same frozen
    // clock tick) must fail; otherwise an old full-memory save would erase the append.
    await expectRejectCode(() => store.command('employee.memory.set', { employeeId: 'emp-eula', text: 'STALE_TS_REPLACE', expectedMemoryUpdatedAt: baseTs }), 'memory_conflict')
    await expectRejectCode(() => store.command('employee.memory.set', { employeeId: 'emp-eula', text: 'STALE_VERSION_REPLACE', expectedMemoryVersion: baseVer }), 'memory_conflict')
    await expectRejectCode(() => store.command('employee.save', { isNew: false, draft: { id: 'emp-eula', memory: 'STALE_DRAFT_REPLACE', memoryCapacity: 4000, expectedMemoryUpdatedAt: baseTs, expectedMemoryVersion: baseVer } }), 'memory_conflict')
    let snap = await store.snapshot()
    let emp = snap.state.employees.find(e => e.id === 'emp-eula')
    assert.equal(emp.memory, 'BASE\nAPPEND_UNDER_FROZEN_CLOCK', 'append survives all stale replacements')
    assert.equal(emp.memoryUpdatedAt, appended.result.memoryUpdatedAt)
    assert.equal(emp.memoryVersion, appended.result.memoryVersion)
    // Current version/timestamp still allows an explicit replacement; it advances both tokens.
    const fresh = await store.command('employee.memory.set', { employeeId: 'emp-eula', text: 'FRESH_REPLACE', expectedMemoryUpdatedAt: emp.memoryUpdatedAt, expectedMemoryVersion: emp.memoryVersion })
    assert.equal(fresh.result.memoryUpdatedAt, emp.memoryUpdatedAt + 1)
    assert.equal(fresh.result.memoryVersion, emp.memoryVersion + 1)
    snap = await store.snapshot()
    emp = snap.state.employees.find(e => e.id === 'emp-eula')
    assert.equal(emp.memory, 'FRESH_REPLACE')
  } finally {
    Date.now = realNow
  }
})
