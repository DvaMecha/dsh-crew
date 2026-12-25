// E8 tests: backup/verify/restore + safe dev reset + explicit project registration.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CrewStore } from '../src/host/store.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { applyCommand } from '../src/host/domain.js'
import { ProjectKnowledge } from '../src/host/project.js'
import { createApiHandler, createProjectCoordinator, revealFolder } from '../src/host/index.js'
import { backupData, verifyBackup, restoreBackup, listBackups, dataStatus } from '../scripts/data-backup.mjs'
import { resetDevData } from '../scripts/reset-dev-data.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
function temp(prefix) { return mkdtempSync(join(tmpdir(), `dsh-crew-e8-${prefix}-`)) }

async function callHandler(handler, { method = 'POST', url = '/dsh-crew/api/command', body = null } = {}) {
  const raw = body === null ? '' : JSON.stringify(body)
  const req = Readable.from(raw ? [Buffer.from(raw, 'utf8')] : [])
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:12345', 'content-type': 'application/json' }
  const res = {
    status: 0, headers: {}, body: '', writableEnded: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v },
    writeHead(status) { this.status = status },
    end(text) { this.body = text || ''; this.writableEnded = true },
    destroy() { this.writableEnded = true },
  }
  await handler(req, res)
  let parsed = null
  try { parsed = JSON.parse(res.body) } catch { /* leave null */ }
  return { status: res.status, json: parsed }
}

test('E8 data-backup: backup/verify/restore, tamper detection, extras and no --yes refusal', async () => {
  const work = temp('backup')
  const home = join(work, 'home'); mkdirSync(home, { recursive: true })
  const data = join(home, 'dsh-crew')
  mkdirSync(join(data, 'memories'), { recursive: true })
  writeFileSync(join(data, 'state.json'), JSON.stringify({ version: 2, _rev: 7, employees: [{ id: 'emp-eula' }], rooms: [{ id: 'room-general' }], tasks: [] }), 'utf8')
  writeFileSync(join(data, 'memories', 'emp-eula.md'), '原始记忆：不可丢失\n', 'utf8')
  writeFileSync(join(data, 'agent-bindings.json'), JSON.stringify({ version: 1, bindings: { 'room-general:emp-eula': { sessionId: 's1', workspaceKey: 'x' } } }), 'utf8')
  const originalState = readFileSync(join(data, 'state.json'))
  const originalMemory = readFileSync(join(data, 'memories', 'emp-eula.md'))

  const backed = await backupData({ home, label: 'e8-test' })
  assert.ok(existsSync(backed.backupDir)); assert.equal(backed.fileCount, 3)
  assert.equal(backed.manifest.kind, 'dsh-crew-backup'); assert.equal(backed.manifest.label, 'e8-test')
  const verified = await verifyBackup(backed.backupDir)
  assert.equal(verified.ok, true); assert.equal(verified.fileCount, 3)
  const listed = await listBackups({ home })
  assert.equal(listed.length, 1); assert.equal(listed[0].backupDir, backed.backupDir)
  const status = await dataStatus({ home })
  assert.equal(status.state.rev, 7); assert.equal(status.memories, 1); assert.equal(status.bindings, 1)

  // Mutate active data (simulate a bad upgrade / accidental change).
  writeFileSync(join(data, 'state.json'), '{"bad":"changed"}', 'utf8')
  writeFileSync(join(data, 'memories', 'emp-eula.md'), 'changed memory', 'utf8')
  assert.equal((await verifyBackup(backed.backupDir)).ok, true, 'backup itself is immutable when active data changes')
  await assert.rejects(() => restoreBackup(backed.backupDir, { home }), /restore_requires_yes/)
  assert.equal(readFileSync(join(data, 'state.json'), 'utf8'), '{"bad":"changed"}', 'refused restore must not touch active data')

  const restored = await restoreBackup(backed.backupDir, { home, yes: true })
  assert.equal(restored.restored, true)
  assert.deepEqual(readFileSync(join(data, 'state.json')), originalState, 'state restored byte-for-byte')
  assert.deepEqual(readFileSync(join(data, 'memories', 'emp-eula.md')), originalMemory, 'memory file restored byte-for-byte')
  assert.ok(existsSync(restored.previousBackup), 'pre-restore data preserved as a timestamped directory')
  assert.equal(readFileSync(join(restored.previousBackup, 'memories', 'emp-eula.md'), 'utf8'), 'changed memory')
  assert.ok(!existsSync(join(data, 'manifest.json')), 'backup manifest must not be copied into live data')

  // Tamper detection: modify one backup file.
  const corruptCopy = join(work, 'corrupt-copy')
  const cp = spawnSync(process.execPath, ['-e', `require('fs').cpSync(${JSON.stringify(backed.backupDir)},${JSON.stringify(corruptCopy)},{recursive:true})`])
  assert.equal(cp.status, 0)
  writeFileSync(join(corruptCopy, 'memories', 'emp-eula.md'), 'tampered\n', 'utf8')
  await assert.rejects(() => verifyBackup(corruptCopy), /backup_file_corrupt/)
  await assert.rejects(() => restoreBackup(corruptCopy, { home, yes: true }), /backup_file_corrupt/)
  // Unexpected extra file in backup is rejected.
  const extraCopy = join(work, 'extra-copy')
  const cp2 = spawnSync(process.execPath, ['-e', `require('fs').cpSync(${JSON.stringify(backed.backupDir)},${JSON.stringify(extraCopy)},{recursive:true})`])
  assert.equal(cp2.status, 0)
  writeFileSync(join(extraCopy, 'evil.txt'), 'extra', 'utf8')
  await assert.rejects(() => verifyBackup(extraCopy), /backup_unexpected_file/)
  // Missing file is rejected.
  const missingCopy = join(work, 'missing-copy')
  const cp3 = spawnSync(process.execPath, ['-e', `require('fs').cpSync(${JSON.stringify(backed.backupDir)},${JSON.stringify(missingCopy)},{recursive:true})`])
  assert.equal(cp3.status, 0)
  spawnSync(process.execPath, ['-e', `require('fs').rmSync(${JSON.stringify(join(missingCopy, 'memories', 'emp-eula.md'))})`])
  await assert.rejects(() => verifyBackup(missingCopy), /backup_file_missing/)
})

test('E8 data-backup CLI: backup/verify/list/status and restore require explicit --yes', async () => {
  const home = join(temp('cli'), 'home'); mkdirSync(join(home, 'dsh-crew'), { recursive: true })
  writeFileSync(join(home, 'dsh-crew', 'state.json'), JSON.stringify({ version: 2, _rev: 2, employees: [], rooms: [], tasks: [] }), 'utf8')
  const script = join(ROOT, 'scripts', 'data-backup.mjs')
  const run = args => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  const b = run(['backup', '--home', home, '--json'])
  assert.equal(b.status, 0, b.stderr); const info = JSON.parse(b.stdout); assert.equal(info.fileCount, 1)
  const v = run(['verify', info.backupDir]); assert.equal(v.status, 0, v.stderr); assert.match(v.stdout, /校验通过/)
  const l = run(['list', '--home', home]); assert.equal(l.status, 0, l.stderr); assert.match(l.stdout, /e8|✓/)
  const s = run(['status', '--home', home]); assert.equal(s.status, 0, s.stderr); assert.equal(JSON.parse(s.stdout).state.version, 2)
  writeFileSync(join(home, 'dsh-crew', 'state.json'), '{"tampered":true}', 'utf8')
  const noYes = run(['restore', info.backupDir, '--home', home]); assert.notEqual(noYes.status, 0); assert.match(noYes.stderr, /--yes/)
  assert.equal(readFileSync(join(home, 'dsh-crew', 'state.json'), 'utf8'), '{"tampered":true}')
  const yes = run(['restore', info.backupDir, '--home', home, '--yes']); assert.equal(yes.status, 0, yes.stderr); assert.match(yes.stdout, /恢复成功/)
  assert.equal(JSON.parse(readFileSync(join(home, 'dsh-crew', 'state.json'), 'utf8'))._rev, 2)
})

test('E8 reset-dev-data: only inside .dev; preserves profiles/credentials/backups; dry-run and symlink safety', async () => {
  const repo = temp('repo')
  const dev = join(repo, '.dev'); mkdirSync(dev, { recursive: true })
  const home = join(dev, 'dog-home')
  for (const dir of ['profiles/crew-x', 'dsh-crew/memories', 'crew-workspaces/biz', 'sessions/a', 'storages/b', 'dsh-crew-backups/b1']) mkdirSync(join(home, dir), { recursive: true })
  writeFileSync(join(home, '.credentials.yaml'), 'account: keep-me\n', 'utf8')
  writeFileSync(join(home, 'profiles', 'crew-x', 'package.json'), '{"name":"keep"}', 'utf8')
  writeFileSync(join(home, 'dsh-crew', 'state.json'), '{"version":2}', 'utf8')
  writeFileSync(join(home, 'dsh-crew-backups', 'b1', 'manifest.json'), '{"keep":true}', 'utf8')
  // Outside .dev and root/.dev themselves must be refused.
  await assert.rejects(() => resetDevData({ home: join(repo, 'outside'), repoRoot: repo }), /home_outside_dev/)
  await assert.rejects(() => resetDevData({ home: dev, repoRoot: repo }), /home_invalid/)
  await assert.rejects(() => resetDevData({ home: repo, repoRoot: repo }), /home_invalid/)
  const dry = await resetDevData({ home, dryRun: true, repoRoot: repo })
  assert.equal(dry.removed.length, 4); assert.ok(existsSync(join(home, 'dsh-crew', 'state.json')), 'dry-run must not delete')
  const out = await resetDevData({ home, repoRoot: repo })
  assert.equal(out.removed.length, 4)
  for (const name of ['dsh-crew', 'crew-workspaces', 'sessions', 'storages']) assert.equal(existsSync(join(home, name)), false, name + ' removed')
  assert.equal(readFileSync(join(home, '.credentials.yaml'), 'utf8'), 'account: keep-me\n')
  assert.equal(readFileSync(join(home, 'profiles', 'crew-x', 'package.json'), 'utf8'), '{"name":"keep"}')
  assert.equal(readFileSync(join(home, 'dsh-crew-backups', 'b1', 'manifest.json'), 'utf8'), '{"keep":true}')
  // A symlink/junction target is skipped and its external content preserved.
  const outside = join(temp('outside'), 'sentinel'); mkdirSync(outside, { recursive: true }); writeFileSync(join(outside, 'keep.txt'), 'KEEP', 'utf8')
  const home2 = join(dev, 'link-home'); mkdirSync(home2, { recursive: true })
  let linked = false
  try { symlinkSync(outside, join(home2, 'crew-workspaces'), 'junction'); linked = true } catch { /* platform */ }
  if (linked) {
    const r2 = await resetDevData({ home: home2, repoRoot: repo })
    assert.equal(r2.removed.length, 0); assert.equal(r2.skipped.length, 1); assert.equal(r2.skipped[0].reason, 'symlink_or_special')
    assert.equal(readFileSync(join(outside, 'keep.txt'), 'utf8'), 'KEEP')
  }
  // .dev being a junction is refused before any deletion.
  const repo2 = temp('repo-junction'); mkdirSync(repo2, { recursive: true })
  const externalDev = join(temp('external-dev')); mkdirSync(join(externalDev, 'home', 'dsh-crew'), { recursive: true }); writeFileSync(join(externalDev, 'home', 'dsh-crew', 'state.json'), 'KEEP')
  let devLinked = false
  try { symlinkSync(externalDev, join(repo2, '.dev'), 'junction'); devLinked = true } catch { /* platform */ }
  if (devLinked) {
    await assert.rejects(() => resetDevData({ home: join(externalDev, 'home'), repoRoot: repo2 }), /dev_root_invalid/)
    assert.equal(readFileSync(join(externalDev, 'home', 'dsh-crew', 'state.json'), 'utf8'), 'KEEP')
  }
})

test('E8 junction safety: real Windows junctions are detected by lstat/readlink/realpath; reset skips them, backup refuses them, and external sentinels survive', async (t) => {
  const work = temp('junction-safety')
  const outside = join(work, 'outside-sentinel'); mkdirSync(outside, { recursive: true })
  writeFileSync(join(outside, 'keep.txt'), 'JUNCTION-SENTINEL', 'utf8')
  const createJunction = (target, link) => {
    try {
      symlinkSync(target, link, 'junction')
    } catch (err) {
      if (process.platform === 'win32') assert.fail(`真实 Windows junction 创建失败：${err && err.message || err}`)
      t.skip(`当前平台不支持 junction 创建：${err && err.code || err}`)
      return false
    }
    // The fixture must really be a reparse point; this prevents a green test
    // that silently created a normal directory instead of a junction.
    const st = lstatSync(link)
    let linkTarget = ''
    try { linkTarget = readlinkSync(link) } catch { /* some platforms only expose lstat */ }
    assert.ok(st.isSymbolicLink() || Boolean(linkTarget), 'fixture must be a real junction/reparse point')
    return true
  }

  // Reset must SKIP a junction entry inside the isolated home (no traversal,
  // no deletion); a normal sibling directory is still removed (positive control).
  const repo = join(work, 'repo'); const dev = join(repo, '.dev'); mkdirSync(dev, { recursive: true })
  const homeJ = join(dev, 'junction-home'); mkdirSync(homeJ, { recursive: true })
  if (!createJunction(outside, join(homeJ, 'crew-workspaces'))) return
  mkdirSync(join(homeJ, 'storages'), { recursive: true })
  writeFileSync(join(homeJ, 'storages', 'local.txt'), 'LOCAL', 'utf8')
  const outJ = await resetDevData({ home: homeJ, repoRoot: repo })
  assert.equal(outJ.skipped.length, 1, 'the junction entry is skipped')
  assert.equal(outJ.skipped[0].path, join(homeJ, 'crew-workspaces'))
  assert.equal(outJ.skipped[0].reason, 'symlink_or_special')
  assert.deepEqual(outJ.removed, [join(homeJ, 'storages')], 'only the real sibling directory is removed')
  assert.equal(readFileSync(join(outside, 'keep.txt'), 'utf8'), 'JUNCTION-SENTINEL', 'external sentinel survives reset')
  assert.equal(existsSync(join(outside, 'keep.txt')), true)
  assert.equal(existsSync(join(homeJ, 'storages')), false, 'normal directory was actually removed (negative/positive control)')
  // Dry-run also reports the junction as skipped without removing anything.
  const dryJ = await resetDevData({ home: homeJ, repoRoot: repo, dryRun: true })
  assert.equal(dryJ.skipped.length, 1)
  assert.equal(existsSync(join(homeJ, 'crew-workspaces')), true)
  assert.equal(existsSync(join(outside, 'keep.txt')), true)

  // .dev being a junction is refused before any deletion even when the target
  // is a real directory with a valid-looking home.
  const repoJ = join(work, 'repo-dotdev-junction'); mkdirSync(repoJ, { recursive: true })
  const externalDev = join(work, 'external-dev'); mkdirSync(join(externalDev, 'home', 'dsh-crew'), { recursive: true })
  writeFileSync(join(externalDev, 'home', 'dsh-crew', 'state.json'), 'OUTSIDE-STATE', 'utf8')
  if (!createJunction(externalDev, join(repoJ, '.dev'))) return
  await assert.rejects(() => resetDevData({ home: join(externalDev, 'home'), repoRoot: repoJ }), /dev_root_invalid/)
  assert.equal(readFileSync(join(externalDev, 'home', 'dsh-crew', 'state.json'), 'utf8'), 'OUTSIDE-STATE')

  // Backup must REFUSE a source tree containing a junction, clean up its own
  // staging directory, and leave both the external sentinel and unrelated
  // backup directories untouched.
  const homeB = join(work, 'backup-home'); mkdirSync(join(homeB, 'dsh-crew', 'nested'), { recursive: true })
  writeFileSync(join(homeB, 'dsh-crew', 'state.json'), '{"ok":true}', 'utf8')
  writeFileSync(join(homeB, 'dsh-crew', 'nested', 'real.txt'), 'REAL', 'utf8')
  mkdirSync(join(homeB, 'dsh-crew-backups'), { recursive: true })
  const unrelated = join(homeB, 'dsh-crew-backups', 'keep-unrelated'); mkdirSync(unrelated, { recursive: true })
  if (!createJunction(outside, join(homeB, 'dsh-crew', 'unsafe-junction'))) return
  await assert.rejects(() => backupData({ home: homeB, label: 'junction-refuse' }), /backup_source_symlink/)
  assert.equal(readFileSync(join(outside, 'keep.txt'), 'utf8'), 'JUNCTION-SENTINEL', 'external sentinel survives backup refusal')
  assert.equal(existsSync(unrelated), true, 'unrelated backup directory is untouched')
  assert.deepEqual(readdirSync(join(homeB, 'dsh-crew-backups')), ['keep-unrelated'], 'failed backup leaves no staging directory')

  // Remove the junction: the same source now backs up and verifies successfully
  // (positive control); the real nested file is included.
  rmSync(join(homeB, 'dsh-crew', 'unsafe-junction'), { recursive: false })
  const good = await backupData({ home: homeB, label: 'positive-control' })
  assert.equal(good.manifest.files.some(f => f.path === 'nested/real.txt'), true)
  assert.equal((await verifyBackup(good.backupDir)).ok, true)
})

test('E8 project.register: adopt a real directory before any room; Host binds/initializes it; old state gets projects[]', async () => {
  const work = temp('project')
  const projectDir = join(work, 'my-real-project'); mkdirSync(projectDir, { recursive: true }); writeFileSync(join(projectDir, 'README.md'), '# My Real Project\n', 'utf8')
  // Pure domain: register + duplicate normalization.
  const seed = createSeedState()
  const r = applyCommand(seed, 'project.register', { path: projectDir, name: '我的真实项目' })
  assert.equal(r.result.created, true); assert.equal(r.result.project.id.startsWith('proj-'), true); assert.match(r.result.project.id, /^proj-my-real-project/)
  const duplicate = applyCommand(r.state, 'project.register', { path: projectDir.replace(/\\/g, '/') + '/' })
  assert.equal(duplicate.result.created, false); assert.equal(duplicate.result.project.id, r.result.project.id)
  assert.equal(r.state.projects.length, 1)
  // Renaming a room-derived (legacy seed) project creates its registry entry with the room's projectId/name.
  const seed2 = createSeedState()
  const seedRename = applyCommand(applyCommand(seed2, 'project.rename', { path: seed2.rooms[0].workspacePath, name: '改名后的项目' }).state, 'project.rename', { path: seed2.rooms[0].workspacePath, name: '再改一次' })
  assert.equal(seedRename.result.project.name, '再改一次'); assert.equal(seedRename.state.projects.length, 1); assert.equal(seedRename.state.projects[0].id, seed2.rooms[0].projectId)
  // Reveal helper only passes the validated path as one argument to the platform opener (no shell).
  let spawnArgs = null
  const reveal = revealFolder('Z:\\synthetic\\项目 目录', { platform: 'win32', spawnImpl: (cmd, args, opts) => { spawnArgs = { cmd, args, opts }; return { on() {}, unref() {} } } })
  assert.equal(reveal.command, 'explorer.exe'); assert.deepEqual(spawnArgs.args, ['Z:\\synthetic\\项目 目录']); assert.equal(spawnArgs.opts.detached, true)

  // Store + Host: old state has no projects array; normalizeLoaded supplies [].
  const home = join(work, 'home'); mkdirSync(home, { recursive: true })
  const stateFile = join(home, 'state.json')
  const seedObj = createSeedState(); delete seedObj.projects
  writeFileSync(stateFile, JSON.stringify({ ...seedObj, _rev: 3 }, null, 2), 'utf8')
  const store = new CrewStore({ file: stateFile, createSeed: createSeedState })
  let snap = await store.snapshot(); assert.deepEqual(snap.state.projects, [])
  const pk = new ProjectKnowledge(); const coordinator = createProjectCoordinator(store, pk)
  const handler = createApiHandler(store, { logger: { warn() {} }, projects: coordinator })
  // Missing directory and file paths are rejected.
  const missing = await callHandler(handler, { body: { command: 'project.register', payload: { path: join(work, 'does-not-exist') } } })
  assert.equal(missing.status, 404); assert.equal(missing.json.error.code, 'workspace_not_found')
  const filePath = join(work, 'file.txt'); writeFileSync(filePath, 'x')
  const notDir = await callHandler(handler, { body: { command: 'project.register', payload: { path: filePath } } })
  assert.equal(notDir.status, 400); assert.equal(notDir.json.error.code, 'workspace_not_directory')
  // Registered project appears in /projects before any room exists and can be initialized.
  const reg = await callHandler(handler, { body: { command: 'project.register', payload: { path: projectDir, name: 'E8 Dogfood' } } })
  assert.equal(reg.status, 200, JSON.stringify(reg.json)); assert.equal(reg.json.ok, true); assert.equal(reg.json.mode, 'host')
  assert.equal(reg.json.project.workspacePath, reg.json.project.workspacePath)
  assert.ok(reg.json.rev > 3)
  const projectsRes = await callHandler(handler, { method: 'GET', url: '/dsh-crew/api/projects', body: null })
  assert.equal(projectsRes.status, 200)
  const listed = projectsRes.json.projects.find(p => p.path.toLowerCase() === reg.json.project.workspacePath.toLowerCase())
  assert.ok(listed, 'registered project appears in /projects with zero rooms'); assert.equal(listed.name, 'E8 Dogfood'); assert.equal(listed.rooms.length, 0)
  const init = await callHandler(handler, { body: { command: 'project.init', payload: { path: reg.json.project.workspacePath } } })
  assert.equal(init.status, 200, JSON.stringify(init.json)); assert.equal(init.json.project.initialized, true); assert.ok(existsSync(join(projectDir, '.project', 'README.md')))
  // room.create can bind to the registered project (R03 guard isn't weakened for arbitrary paths).
  const created = await callHandler(handler, { body: { command: 'room.create', payload: { draft: { name: '示例协作小组', workspacePath: reg.json.project.workspacePath, projectId: reg.json.project.id, members: [{ employeeId: 'emp-eula', role: '成员' }] } } } })
  assert.equal(created.status, 200, JSON.stringify(created.json)); assert.equal(created.json.ok, true)
  assert.ok(created.json.state.rooms.some(x => x.name === '示例协作小组' && x.workspacePath.toLowerCase() === reg.json.project.workspacePath.toLowerCase()))
  // Rename persists through the project registry and is shown by /projects.
  const renamed = await callHandler(handler, { body: { command: 'project.rename', payload: { path: reg.json.project.workspacePath, name: 'E8 重命名项目' } } })
  assert.equal(renamed.status, 200, JSON.stringify(renamed.json)); assert.equal(renamed.json.project.name, 'E8 重命名项目')
  const projectsAfterRename = await callHandler(handler, { method: 'GET', url: '/dsh-crew/api/projects', body: null })
  assert.equal(projectsAfterRename.json.projects.find(p => p.id === reg.json.project.id).name, 'E8 重命名项目')
  const blankRename = await callHandler(handler, { body: { command: 'project.rename', payload: { path: reg.json.project.workspacePath, name: '   ' } } })
  assert.equal(blankRename.status, 400); assert.equal(blankRename.json.error.code, 'project_name_required')
// Reveal of an unregistered path is refused before touching anything.
const otherDir = join(work, 'unregistered'); mkdirSync(otherDir)
const revealDenied = await callHandler(handler, { body: { command: 'project.reveal', payload: { path: otherDir } } })
  assert.equal(revealDenied.status, 403); assert.equal(revealDenied.json.error.code, 'workspace_not_bound')
  // Still refuses an unregistered arbitrary path.
const denied = await callHandler(handler, { body: { command: 'room.create', payload: { draft: { name: '不应成功', workspacePath: otherDir, projectId: 'x', members: [{ employeeId: 'emp-eula', role: '成员' }] } } } })
  assert.equal(denied.status, 403); assert.equal(denied.json.error.code, 'project_binding_not_allowed')
  // Registration persists across a store restart.
  const store2 = new CrewStore({ file: stateFile, createSeed: createSeedState })
  const snap2 = await store2.snapshot()
  assert.ok(snap2.state.projects.some(p => p.id === reg.json.project.id && p.workspacePath === reg.json.project.workspacePath))
})

// P1/P2 review follow-ups: backup staging/cleanup/output boundary.
function backupStamp(ms = Date.now()) { return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z') }
function seedBackupHome(prefix) {
  const work = temp(prefix); const home = join(work, 'home'); const data = join(home, 'dsh-crew')
  mkdirSync(data, { recursive: true }); writeFileSync(join(data, 'state.json'), JSON.stringify({ version: 2, _rev: 3, employees: [], rooms: [], tasks: [] }), 'utf8')
  return { work, home, data }
}

test('E8 data-backup: concurrent same-label backups use unique mkdtemp staging and all publish validly', async () => {
  const { home } = seedBackupHome('backup-race')
  const results = await Promise.all([
    backupData({ home, label: 'same-second' }), backupData({ home, label: 'same-second' }), backupData({ home, label: 'same-second' }),
  ])
  assert.equal(new Set(results.map(r => r.backupDir)).size, 3, 'three concurrent backups publish to distinct directories')
  for (const r of results) { assert.equal(r.fileCount, 1); assert.equal((await verifyBackup(r.backupDir)).ok, true) }
  const listed = await listBackups({ home })
  assert.equal(listed.filter(x => !x.error).length, 3)
  const names = readdirSync(join(home, 'dsh-crew-backups'))
  assert.equal(names.some(n => n.includes('.tmp-')), false, 'no staging directories left behind')
})

test('E8 data-backup: failed backup never deletes a pre-existing temp directory and leaves no new staging dir', async () => {
  const { work, home, data } = seedBackupHome('backup-cleanup')
  const backups = join(home, 'dsh-crew-backups'); mkdirSync(backups, { recursive: true })
  const now = Date.now()
  const decoys = [now - 1000, now, now + 1000].map(ms => join(backups, `${backupStamp(ms)}-pre.tmp-${process.pid}`))
  for (const d of decoys) mkdirSync(d, { recursive: true })
  const outside = join(work, 'outside-dir'); mkdirSync(outside)
  let linked = false
  try { symlinkSync(outside, join(data, 'unsafe-junction'), 'junction'); linked = true } catch { /* platform */ }
  if (linked) {
    await assert.rejects(() => backupData({ home, label: 'pre' }), /backup_source_symlink/)
    for (const d of decoys) assert.equal(existsSync(d), true, 'unrelated old-style temp dir must survive cleanup')
    assert.deepEqual(readdirSync(backups).sort(), decoys.map(d => d.split(/[\\/]/).pop()).sort(), 'failed run cleans only its own staging dir')
  }
})

test('E8 data-backup: --out pointing at the source dir itself, a descendant, or a junction alias is refused before creating it', async () => {
  const { work, home, data } = seedBackupHome('backup-out')
  await assert.rejects(() => backupData({ home, outDir: data, label: 'bad' }), /backup_output_inside_source/)
  const nested = join(data, 'nested-backups')
  await assert.rejects(() => backupData({ home, outDir: nested, label: 'bad' }), /backup_output_inside_source/)
  assert.equal(existsSync(nested), false, 'nested output must not be created')
  const alias = join(work, 'alias-to-data'); let linked = false
  try { symlinkSync(data, alias, 'junction'); linked = true } catch { /* platform */ }
  if (linked) {
    const viaAlias = join(alias, 'nested-via-junction')
    await assert.rejects(() => backupData({ home, outDir: viaAlias, label: 'bad' }), /backup_output_inside_source/)
    assert.equal(existsSync(viaAlias), false, 'junction alias inside target must not be created')
  }
  // Sibling default still works.
  const good = await backupData({ home, label: 'sibling' })
  assert.equal((await verifyBackup(good.backupDir)).ok, true)
})

test('project.remove unregisters an unused workspace without touching disk; room-bound workspaces are refused', async () => {
  const work = temp('project-remove')
  const dir = join(work, 'unused-project'); mkdirSync(join(dir, '.project'), { recursive: true })
  const pk = new ProjectKnowledge()
  await pk.ensureInit(dir, { name: '待删除项目' })
  const readmeBefore = readFileSync(join(dir, '.project', 'README.md'), 'utf8')

  // Pure domain: registration is removed, rooms are untouched.
  const seed = createSeedState()
  const reg = applyCommand(seed, 'project.register', { path: dir, name: '待删除项目' })
  assert.equal(reg.result.created, true)
  const removed = applyCommand(reg.state, 'project.remove', { path: dir.replace(/\\/g, '/') + '/' })
  assert.equal(removed.result.removed, true)
  assert.equal(removed.result.project.id, reg.result.project.id)
  assert.equal(removed.state.projects.some(p => p.id === reg.result.project.id), false)
  assert.deepEqual(removed.state.rooms, reg.state.rooms)

  // Host handler: register -> remove -> not listed; files on disk survive.
  const home = join(work, 'home'); mkdirSync(home)
  const store = new CrewStore({ file: join(home, 'state.json'), createSeed: createSeedState })
  const coordinator = createProjectCoordinator(store, pk)
  const handler = createApiHandler(store, { logger: { warn() {} }, projects: coordinator })
  const added = await callHandler(handler, { body: { command: 'project.register', payload: { path: dir, name: '待删除项目' } } })
  assert.equal(added.status, 200, JSON.stringify(added.json))
  const del = await callHandler(handler, { body: { command: 'project.remove', payload: { path: added.json.project.workspacePath } } })
  assert.equal(del.status, 200, JSON.stringify(del.json)); assert.equal(del.json.ok, true); assert.equal(del.json.result.removed, true)
  const listed = await callHandler(handler, { method: 'GET', url: '/dsh-crew/api/projects', body: null })
  assert.equal(listed.status, 200)
  assert.equal(listed.json.projects.some(p => String(p.workspacePath).toLowerCase() === added.json.project.workspacePath.toLowerCase()), false)
  assert.equal(readFileSync(join(dir, '.project', 'README.md'), 'utf8'), readmeBefore, 'disk files are not modified or deleted')

  // Unknown path -> 404.
  const unknown = await callHandler(handler, { body: { command: 'project.remove', payload: { path: join(work, 'not-registered') } } })
  assert.equal(unknown.status, 404); assert.equal(unknown.json.error.code, 'project_not_found')

  // Re-register and bind a room: removal must fail with project_in_use and keep state/files.
  const added2 = await callHandler(handler, { body: { command: 'project.register', payload: { path: dir, name: '待删除项目' } } })
  assert.equal(added2.status, 200, JSON.stringify(added2.json))
  const created = await callHandler(handler, { body: { command: 'room.create', payload: { draft: { name: '绑定待删除项目的群', workspacePath: added2.json.project.workspacePath, projectId: added2.json.project.id, members: [{ employeeId: 'emp-eula', role: '成员' }] } } } })
  assert.equal(created.status, 200, JSON.stringify(created.json))
  const blocked = await callHandler(handler, { body: { command: 'project.remove', payload: { path: added2.json.project.workspacePath } } })
  assert.equal(blocked.status, 409); assert.equal(blocked.json.error.code, 'project_in_use'); assert.match(blocked.json.error.message, /群聊/)
  const snap = await store.snapshot()
  assert.ok(snap.state.projects.some(p => p.id === added2.json.project.id), 'bound registration stays')
  assert.ok(snap.state.rooms.some(r => r.name === '绑定待删除项目的群' && r.workspacePath.toLowerCase() === added2.json.project.workspacePath.toLowerCase()), 'bound room stays')
  assert.equal(readFileSync(join(dir, '.project', 'README.md'), 'utf8'), readmeBefore)
})

test('project.saveFeature command writes feature blocks and returns fresh overview through the Host coordinator', async () => {
  const work = temp('feature-api')
  const dir = join(work, 'project'); mkdirSync(dir)
  const pk = new ProjectKnowledge()
  await pk.ensureInit(dir, { name: '功能接口测试' })
  const home = join(work, 'home'); mkdirSync(home)
  const store = new CrewStore({ file: join(home, 'state.json'), createSeed: createSeedState })
  const coordinator = createProjectCoordinator(store, pk)
  const handler = createApiHandler(store, { logger: { warn() {} }, projects: coordinator })
  const registered = await callHandler(handler, { body: { command: 'project.register', payload: { path: dir, name: '功能接口测试' } } })
  assert.equal(registered.status, 200, JSON.stringify(registered.json))
  const saved = await callHandler(handler, { body: { command: 'project.saveFeature', payload: {
    path: dir, title: '功能接口写入', version: '1.0', modules: ['项目', '接口'], summary: '经 Host API 写入',
    files: ['src/host/project.js'], related: ['P-001'], description: '功能描述', implementation: '实现方法',
    relatedContent: '关联内容', notes: '处理说明',
  } } })
  assert.equal(saved.status, 200, JSON.stringify(saved.json))
  assert.equal(saved.json.ok, true)
  assert.equal(saved.json.result.id, 'F-001')
  const feature = saved.json.project.items.features.find(f => f.id === 'F-001')
  assert.ok(feature, 'fresh overview returned with the new feature')
  assert.equal(feature.version, '1.0')
  assert.deepEqual(feature.modules, ['项目', '接口'])
  assert.ok(saved.json.project.files.some(f => f.path === feature.file))
  const listed = await callHandler(handler, { method: 'GET', url: '/dsh-crew/api/projects', body: null })
  assert.equal(listed.status, 200)
  assert.ok(listed.json.projects.some(p => p.workspacePath.toLowerCase() === dir.toLowerCase()))
})
