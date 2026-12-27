// Regression tests for review batch 2 (R02 IDs/no-overwrite, R03 Host binding guard,
// R20 partial task update, R27 stable junction error code).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ProjectKnowledge } from '../src/host/project.js'
import { CrewStore } from '../src/host/store.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { createApiHandler, createProjectCoordinator } from '../src/host/index.js'
import { splitFrontmatter } from '../src/host/project-format.js'

function tempWorkspace(name = 'ws') {
  const dir = mkdtempSync(join(tmpdir(), `dsh-crew-r02-${name}-`))
  return dir
}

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

test('R02: large-entry and >600-item indexes allocate unique IDs and never overwrite old content', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace('large')
  await pk.ensureInit(dir)
  // 300 KiB task body exceeds the old 256 KiB display-scan budget.
  const bigBody = '大'.repeat(150 * 1024) // ~450 KiB UTF-8, within the 512 KiB write limit
  const first = await pk.upsertTask(dir, { title: 'Task', description: bigBody, status: 'todo', priority: 'medium' })
  assert.equal(first.id, 'T-001')
  assert.equal(first.created, true)
  const firstPath = join(dir, '.project', first.file)
  const firstBytes = readFileSync(firstPath)
  assert.ok(firstBytes.length > 256 * 1024)
  const second = await pk.upsertTask(dir, { title: 'Task', description: '短任务' })
  assert.equal(second.id, 'T-002', 'large T-001 must be counted when allocating the next id')
  assert.equal(second.created, true)
  assert.notEqual(second.file, first.file)
  assert.deepEqual(readFileSync(firstPath), firstBytes, 'old large task bytes must be unchanged')
  // Authoritative lookup works for the large entry and summary includes it.
  const ov = await pk.overview(dir)
  assert.ok(ov.items.tasks.some(t => t.id === 'T-001' && t.file === first.file))
  assert.ok(ov.summary.includes('T-001'))
  assert.ok(readFileSync(join(dir, '.project', 'SUMMARY.md'), 'utf8').includes('T-001'))

  // >600 entries: allocate from the full directory, not a 600-entry display cap.
  const dir2 = tempWorkspace('many')
  await pk.ensureInit(dir2)
  for (let i = 1; i <= 601; i++) {
    const id = `I-${String(i).padStart(3, '0')}`
    mkdirSync(join(dir2, '.project', 'issues'), { recursive: true })
    writeFileSync(join(dir2, '.project', 'issues', `${id}-bulk-${i}.md`), `---\nid: ${id}\ntitle: 批量问题 ${i}\nstatus: open\nseverity: low\n---\n\n# 批量问题 ${i}\n`, 'utf8')
  }
  const sentinelBytes = readFileSync(join(dir2, '.project', 'issues', 'I-001-bulk-1.md'))
  const next = await pk.createIssue(dir2, { title: '第602个问题', severity: 'low' })
  assert.equal(next.id, 'I-602')
  assert.equal(next.file, 'issues/I-602-第602个问题.md')
  assert.deepEqual(readFileSync(join(dir2, '.project', 'issues', 'I-001-bulk-1.md')), sentinelBytes)
  const foundLate = await pk.updateStatus(dir2, { kind: 'issues', id: 'I-601', status: 'fixed' })
  assert.equal(foundLate.file, 'issues/I-601-bulk-601.md')
  const ov2 = await pk.overview(dir2)
  assert.equal(ov2.counts.issues, 602)
  assert.equal(ov2.items.issues.length, 602)
  assert.equal(ov2.items.issues.find(i => i.id === 'I-602').title, '第602个问题')
  // Summary counts match the final collection: 602 total, I-601 fixed -> 601 open,
  // rendered as the first 12 listed plus "另有 589 条" (not a stale 600-item scan).
  assert.match(ov2.summary, /未处理问题（601）/)
  assert.match(ov2.summary, /I-012 批量问题 12/)
  assert.match(ov2.summary, /另有 589 条/)
  assert.match(readFileSync(join(dir2, '.project', 'SUMMARY.md'), 'utf8'), /未处理问题（601）/)
})

test('R02: concurrent structured creates across two service instances get distinct IDs and matching summaries', async () => {
  const dir = tempWorkspace('concurrent')
  const pkA = new ProjectKnowledge()
  const pkB = new ProjectKnowledge()
  await pkA.ensureInit(dir)
  const titles = ['并发一', '并发二', '并发三', '并发四', '并发五', '并发六']
  const results = await Promise.all(titles.map((title, i) => (i % 2 ? pkB : pkA).createIssue(dir, { title, severity: 'low' })))
  const ids = results.map(r => r.id)
  assert.equal(new Set(ids).size, ids.length, `IDs must be unique: ${ids.join(',')}`)
  assert.deepEqual([...ids].sort(), ['I-001', 'I-002', 'I-003', 'I-004', 'I-005', 'I-006'])
  const files = readdirSync(join(dir, '.project', 'issues')).filter(n => n.endsWith('.md') && n.toLowerCase() !== 'readme.md')
  assert.equal(files.length, 6, 'six distinct issue files; no filename collisions/overwrites')
  const summary = readFileSync(join(dir, '.project', 'SUMMARY.md'), 'utf8')
  for (const title of titles) assert.match(summary, new RegExp(title))
  // Parallel tasks/decisions also serialize through the same workspace lock.
  const [t1, t2, d1, d2] = await Promise.all([
    pkA.upsertTask(dir, { title: '并行任务甲' }),
    pkB.upsertTask(dir, { title: '并行任务乙' }),
    pkA.appendDecision(dir, { title: '并行决策甲', body: 'A' }),
    pkB.appendDecision(dir, { title: '并行决策乙', body: 'B' }),
  ])
  assert.notEqual(t1.id, t2.id)
  assert.notEqual(d1.id, d2.id)
  assert.ok(existsSync(join(dir, '.project', t1.file)))
  assert.ok(existsSync(join(dir, '.project', t2.file)))
})

test('R20: updating project task assignee preserves done/high and other unspecified fields', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace('r20')
  await pk.ensureInit(dir)
  const created = await pk.upsertTask(dir, { title: '高优已完成任务', description: '验收标准原文', assignee: '甲', status: 'done', priority: 'high' })
  assert.equal(created.created, true)
  const readTask = async () => splitFrontmatter((await pk.readFile(dir, created.file)).content)
  let before = await readTask()
  assert.equal(before.data.status, 'done')
  assert.equal(before.data.priority, 'high')
  // Only assignee in payload -> status/priority/title/body remain untouched.
  await pk.upsertTask(dir, { id: created.id, assignee: '乙' })
  let after = await readTask()
  assert.equal(after.data.assignee, '乙')
  assert.equal(after.data.status, 'done')
  assert.equal(after.data.priority, 'high')
  assert.equal(after.data.title, '高优已完成任务')
  assert.match(after.body, /验收标准原文/)
  // Title only -> still done/high/乙.
  await pk.upsertTask(dir, { id: created.id, title: '改名后的任务' })
  after = await readTask()
  assert.equal(after.data.title, '改名后的任务')
  assert.equal(after.data.assignee, '乙')
  assert.equal(after.data.status, 'done')
  assert.equal(after.data.priority, 'high')
  // Explicit changes still work; summary reflects merged state.
  await pk.upsertTask(dir, { id: created.id, status: 'doing', priority: 'low' })
  after = await readTask()
  assert.equal(after.data.status, 'doing')
  assert.equal(after.data.priority, 'low')
  await pk.upsertTask(dir, { id: created.id, description: '新的验收标准' })
  after = await readTask()
  assert.equal(after.data.status, 'doing')
  assert.equal(after.data.priority, 'low')
  assert.match(after.body, /新的验收标准/)
  await assert.rejects(() => pk.upsertTask(dir, { id: created.id, status: 'bogus' }), err => err.code === 'invalid_status')
  await assert.rejects(() => pk.upsertTask(dir, { id: created.id, priority: 'urgent' }), err => err.code === 'invalid_priority')
})

test('R27: a junctioned .project consistently returns invalid_project_dir and is never followed', async (t) => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace('r27')
  const fake = tempWorkspace('r27-fake')
  mkdirSync(join(fake, 'features'), { recursive: true })
  writeFileSync(join(fake, 'keep.md'), 'outside', 'utf8')
  let linked = false
  try { symlinkSync(fake, join(dir, '.project'), 'junction'); linked = true } catch { /* environment may not permit links */ }
  if (!linked) { t.skip('junction creation not supported in this environment'); return }
  await assert.rejects(() => pk.ensureInit(dir), err => err.code === 'invalid_project_dir')
  await assert.rejects(() => pk.overview(dir), err => err.code === 'invalid_project_dir')
  await assert.rejects(() => pk.writeFile(dir, 'keep.md', 'tampered'), err => err.code === 'invalid_project_dir')
  await assert.rejects(() => pk.readFile(dir, 'keep.md'), err => err.code === 'invalid_project_dir')
  assert.equal(readFileSync(join(fake, 'keep.md'), 'utf8'), 'outside')
  assert.equal(readdirSync(fake).includes('SUMMARY.md'), false)
})

test('R03 Host: room save cannot rebind via demo/arbitrary paths; ordinary save and explicit registered switch work', async () => {
  const oldEnv = process.env.DSH_CREW_WORKSPACES_DIR
  const root = mkdtempSync(join(tmpdir(), 'dsh-crew-r03-'))
  process.env.DSH_CREW_WORKSPACES_DIR = join(root, 'workspaces')
  try {
    const workspaces = [join(root, 'workspaces', 'general-demo'), join(root, 'workspaces', 'lab-demo')]
    const seeder = new ProjectKnowledge()
    for (const ws of workspaces) { mkdirSync(ws, { recursive: true }); await seeder.ensureInit(ws, { name: '示例工作区' }) }
    const store = new CrewStore({ file: join(root, 'state.json'), createSeed: () => createSeedState() })
    const coordinator = createProjectCoordinator(store, new ProjectKnowledge(), workspaces)
    const handler = createApiHandler(store, { logger: { warn() {} }, projects: coordinator })
    const initial = await store.snapshot()
    const biz = initial.state.rooms.find(r => r.id === 'room-general')
    const other = initial.state.rooms.find(r => r.id === 'room-lab')
    assert.ok(biz.workspacePath.includes(root), 'seed binding is in isolated test workspace')
    assert.notEqual(biz.workspacePath, 'D:\\synthetic\\unregistered-view')
    // Malicious/demo fallback attempt: rebind plus rename must be rejected atomically.
    const rebind = await callHandler(handler, { body: { command: 'room.update', payload: { roomId: 'room-general', patch: { name: '恶意改名', workspacePath: 'D:\\synthetic\\unregistered-view', projectId: 'proj-general' } } } })
    assert.equal(rebind.status, 403)
    assert.equal(rebind.json.error.code, 'project_binding_not_allowed')
    let snap = await store.snapshot()
    assert.equal(snap.state.rooms.find(r => r.id === 'room-general').workspacePath, biz.workspacePath)
    assert.equal(snap.state.rooms.find(r => r.id === 'room-general').name, biz.name)
    // Ordinary settings save without binding fields works and keeps binding.
    const ordinary = await callHandler(handler, { body: { command: 'room.update', payload: { roomId: 'room-general', patch: { name: '只改群名', topic: '新主题', handoffLimit: 4 } } } })
    assert.equal(ordinary.status, 200, JSON.stringify(ordinary.json))
    snap = await store.snapshot()
    assert.equal(snap.state.rooms.find(r => r.id === 'room-general').name, '只改群名')
    assert.equal(snap.state.rooms.find(r => r.id === 'room-general').workspacePath, biz.workspacePath)
    // Submitting unchanged binding alongside other edits remains valid (old client shape).
    const unchanged = await callHandler(handler, { body: { command: 'room.update', payload: { roomId: 'room-general', patch: { name: '普通再次改名', workspacePath: biz.workspacePath, projectId: biz.projectId } } } })
    assert.equal(unchanged.status, 200, JSON.stringify(unchanged.json))
    // Explicit switch to another registered project is allowed with matching id.
    const switchToOther = await callHandler(handler, { body: { command: 'room.update', payload: { roomId: 'room-general', patch: { workspacePath: other.workspacePath, projectId: other.projectId } } } })
    assert.equal(switchToOther.status, 200, JSON.stringify(switchToOther.json))
    snap = await store.snapshot()
    assert.equal(snap.state.rooms.find(r => r.id === 'room-general').workspacePath, other.workspacePath)
    // Mismatched projectId with another registered path is rejected.
    const mismatch = await callHandler(handler, { body: { command: 'room.update', payload: { roomId: 'room-general', patch: { workspacePath: biz.workspacePath, projectId: 'wrong-id' } } } })
    assert.equal(mismatch.status, 403)
    // New room on demo path rejected; on a registered path it succeeds.
    const badNew = await callHandler(handler, { body: { command: 'room.create', payload: { draft: { name: '坏房间', workspacePath: 'D:\\synthetic\\unregistered-view', projectId: 'proj-general', members: [{ employeeId: 'emp-eula', role: '成员' }] } } } })
    assert.equal(badNew.status, 403)
    const goodNew = await callHandler(handler, { body: { command: 'room.create', payload: { draft: { name: '好房间', workspacePath: other.workspacePath, projectId: other.projectId, members: [{ employeeId: 'emp-eula', role: '成员' }] } } } })
    assert.equal(goodNew.status, 200, JSON.stringify(goodNew.json))
  } finally {
    if (oldEnv === undefined) delete process.env.DSH_CREW_WORKSPACES_DIR
    else process.env.DSH_CREW_WORKSPACES_DIR = oldEnv
  }
})

test('R02 re-review: explicit IDs normalize before lookup; separate child processes get globally unique IDs', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace('id-normalize')
  await pk.ensureInit(dir)
  const a = await pk.upsertTask(dir, { id: 'T-001', title: 'Alpha', description: 'ORIGINAL' })
  const b = await pk.upsertTask(dir, { id: ' T-001 ', title: 'Beta', description: 'OTHER' })
  assert.equal(a.created, true)
  assert.equal(b.created, false, 'trimmed explicit id must find the existing task instead of creating a duplicate')
  assert.equal(b.id, 'T-001')
  assert.equal(b.file, a.file)
  const taskFiles = readdirSync(join(dir, '.project', 'tasks')).filter(n => /^T-001-/i.test(n))
  assert.equal(taskFiles.length, 1, 'only one file may exist for explicit ID T-001')
  const text = readFileSync(join(dir, '.project', a.file), 'utf8')
  assert.match(text, /title: Beta/)
  assert.match(text, /OTHER/)
  assert.doesNotMatch(text, /ORIGINAL/)
  const updatedBySpaces = await pk.upsertTask(dir, { id: '  T-001  ', status: 'doing' })
  assert.equal(updatedBySpaces.created, false)
  assert.equal(updatedBySpaces.id, 'T-001')
  const auto = await pk.upsertTask(dir, { id: '   ', title: '空白 id 自动分配' })
  assert.equal(auto.created, true)
  assert.notEqual(auto.id, 'T-001')
  const found = await pk.updateStatus(dir, { kind: 'tasks', id: ' T-001 ', status: 'done' })
  assert.equal(found.id, 'T-001')
  // Real multi-process barrier: each child has its own module-level in-process
  // lock map. Only the filesystem/OS lock can serialize their ID allocation.
  const moduleUrl = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'host', 'project.js')).href
  for (let round = 0; round < 3; round++) {
    const ws = tempWorkspace('cross-proc-' + round)
    const seedPk = new ProjectKnowledge()
    await seedPk.ensureInit(ws)
    const barrier = mkdtempSync(join(tmpdir(), 'dsh-crew-barrier-'))
    const worker = `import { ProjectKnowledge } from ${JSON.stringify(moduleUrl)}; import { writeFileSync, existsSync } from 'node:fs'; const ws=process.env.WS, tag=process.env.TAG, barrier=process.env.BARRIER; writeFileSync(barrier+'/ready-'+tag,'1'); const t0=Date.now(); while(!existsSync(barrier+'/go')){ if(Date.now()-t0>20000) throw new Error('barrier timeout'); await new Promise(r=>setTimeout(r,4)); } const pk=new ProjectKnowledge(); try{ const r=await pk.createIssue(ws,{title:'跨进程并行 '+tag,severity:'low'}); console.log(JSON.stringify({ok:true,...r})); }catch(e){ console.log(JSON.stringify({ok:false,code:e&&e.code,message:String(e&&e.message||e)})); process.exitCode=1; }`
    const tags = ['A', 'B', 'C']
    const children = tags.map(tag => new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', worker], { env: { ...process.env, WS: ws, TAG: tag, BARRIER: barrier }, stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = '', stderr = ''
      child.stdout.on('data', d => { stdout += d })
      child.stderr.on('data', d => { stderr += d })
      child.on('error', rejectPromise)
      child.on('close', code => resolvePromise({ tag, code, stdout, stderr }))
    }))
    for (let i = 0; i < 500; i++) {
      if (tags.every(tag => existsSync(join(barrier, 'ready-' + tag)))) break
      await new Promise(r => setTimeout(r, 10))
    }
    assert.ok(tags.every(tag => existsSync(join(barrier, 'ready-' + tag))), 'all workers reached barrier')
    writeFileSync(join(barrier, 'go'), '1', 'utf8')
    const results = await Promise.all(children)
    for (const r of results) {
      assert.equal(r.code, 0, `worker ${r.tag} failed: stdout=${r.stdout} stderr=${r.stderr}`)
    }
    const parsed = results.map(r => JSON.parse(r.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1)))
    assert.equal(parsed.every(p => p.ok === true), true, 'all concurrent workers succeeded: ' + JSON.stringify(parsed))
    const ids = parsed.map(p => p.id)
    assert.equal(new Set(ids).size, tags.length, `cross-process IDs must be globally unique in round ${round}: ${ids.join(',')}`)
    assert.deepEqual([...ids].sort(), ['I-001', 'I-002', 'I-003'])
    const issueFiles = readdirSync(join(ws, '.project', 'issues')).filter(n => n.endsWith('.md') && n.toLowerCase() !== 'readme.md')
    assert.equal(issueFiles.length, tags.length)
    const summary = readFileSync(join(ws, '.project', 'SUMMARY.md'), 'utf8')
    for (const [idx, p] of parsed.entries()) {
      assert.ok(issueFiles.includes(p.file.replace(/^issues\//, '')))
      assert.ok(summary.includes(`${p.id} 跨进程并行 ${tags[idx]}`), `summary should include ${p.id} ${tags[idx]}`)
    }
    assert.match(summary, /未处理问题（3）/)
  }
})

test('R03 re-review: binding changes fail closed when coordinator is missing/throwing/invalid; ordinary saves still work', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-crew-r03-failclosed-'))
  const stateFile = join(root, 'state.json')
  const make = async () => {
    const store = new CrewStore({ file: stateFile, createSeed: createSeedState })
    const snap = await store.snapshot()
    return { store, snap, room: snap.state.rooms.find(r => r.id === 'room-general') }
  }
  for (const [label, projects] of [
    ['missing', undefined],
    ['throwing', { async listProjects() { throw new Error('project service down') } }],
    ['non-array', { async listProjects() { return null } }],
  ]) {
    const { store, room } = await make()
    const handler = createApiHandler(store, { logger: { warn() {} }, projects })
    const rebind = await callHandler(handler, { body: { command: 'room.update', payload: { roomId: 'room-general', patch: { name: '不应保存', workspacePath: 'Z:/synthetic/unregistered', projectId: 'unregistered-project' } } } })
    assert.equal(rebind.status, 503, label + ': binding change must fail closed, got ' + JSON.stringify(rebind.json))
    assert.equal(rebind.json.error.code, 'projects_unavailable')
    let snap = await store.snapshot()
    let current = snap.state.rooms.find(r => r.id === 'room-general')
    assert.equal(current.workspacePath, room.workspacePath, label + ': workspace path unchanged')
    assert.equal(current.projectId, room.projectId, label + ': projectId unchanged')
    assert.equal(current.name, room.name, label + ': whole command (including name) rejected atomically')
    // Ordinary settings save (no binding change) still works.
    const ordinary = await callHandler(handler, { body: { command: 'room.update', payload: { roomId: 'room-general', patch: { name: '普通改名 ' + label, handoffLimit: 5 } } } })
    assert.equal(ordinary.status, 200, label + ': ordinary save should work: ' + JSON.stringify(ordinary.json))
    snap = await store.snapshot()
    current = snap.state.rooms.find(r => r.id === 'room-general')
    assert.equal(current.name, '普通改名 ' + label)
    assert.equal(current.workspacePath, room.workspacePath)
    // Old-client shape carrying the UNCHANGED binding alongside other edits is allowed without service.
    const unchangedShape = await callHandler(handler, { body: { command: 'room.update', payload: { roomId: 'room-general', patch: { name: '兼容改名 ' + label, workspacePath: room.workspacePath, projectId: room.projectId } } } })
    assert.equal(unchangedShape.status, 200, label + ': unchanged binding shape allowed: ' + JSON.stringify(unchangedShape.json))
    // New room with a binding cannot be created while the project service is unavailable.
    const create = await callHandler(handler, { body: { command: 'room.create', payload: { draft: { name: '新房间', workspacePath: 'Z:/synthetic/new', projectId: 'new-project', members: [{ employeeId: 'emp-eula', role: '成员' }] } } } })
    assert.equal(create.status, 503, label + ': create with binding must fail closed')
    snap = await store.snapshot()
    assert.ok(!snap.state.rooms.some(r => r.name === '新房间'))
  }
})
