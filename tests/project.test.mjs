// E2 project-knowledge protocol tests: parsing, summary generation, safety,
// editing rules, structured operations and the bound-workspace coordinator.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, cpSync, readFileSync, writeFileSync, existsSync, mkdirSync, symlinkSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ProjectKnowledge } from '../src/host/project.js'
import { CrewError } from '../src/host/domain.js'
import { parseYaml, splitFrontmatter, replaceFrontmatterFields, renderSummary, parseYamlScalar, SUMMARY_BEGIN, SUMMARY_END, DEFAULT_PROJECT_README } from '../src/host/project-format.js'
import { ensureDemoWorkspaces } from '../src/host/demo-workspaces.js'
import { resolveWorkspaceRoot } from '../src/host/workspaces.js'
import { CrewStore } from '../src/host/store.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { createProjectCoordinator } from '../src/host/index.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const fixtures = join(root, 'tests', 'fixtures')

function tempWorkspace(withFixture = 'sample-project') {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-e2-'))
  if (withFixture) cpSync(join(fixtures, withFixture, '.project'), join(dir, '.project'), { recursive: true })
  return dir
}
function assertCode(fn, code) {
  return assert.rejects(fn, err => {
    if (typeof code === 'string') assert.equal(err.code, code)
    else assert.match(err.code, code)
    return true
  })
}

test('YAML subset parses frontmatter and project.yaml structures used by the fixtures', () => {
  assert.deepEqual(parseYamlScalar('[a, "b, c", 3]'), ['a', 'b, c', '3'])
  assert.equal(parseYamlScalar('true'), true)
  const yaml = parseYaml(readFileSync(join(fixtures, 'sample-project', '.project', 'project.yaml'), 'utf8'))
  assert.equal(yaml.name, '示例项目')
  assert.deepEqual(yaml.stack, ['Node.js', 'React'])
  assert.deepEqual(yaml.modules.core.paths, ['src/core'])
  assert.equal(yaml.modules.data.owner, '宵宫')
  assert.equal(yaml.workspaces[0].name, 'sample-project')
  const fm = splitFrontmatter(readFileSync(join(fixtures, 'sample-project', '.project', 'features', 'F-knowledge-index.md'), 'utf8'))
  assert.equal(fm.data.id, 'F-knowledge-index')
  assert.equal(fm.data.status, 'building')
  assert.deepEqual(fm.data.frontend, ['展示 .project 索引与最近变更'])
  assert.equal(fm.data.backend.length, 2)
  assert.ok(fm.body.includes('# 项目知识索引与按需读取'))
  // replaceFrontmatterFields keeps the body and updates/inserts only requested fields
  const changed = replaceFrontmatterFields('---\nid: X\nstatus: open\n---\n\n# Title\n\nbody\n', { status: 'fixed', owner: '优菈' })
  assert.match(changed, /status: fixed/)
  assert.match(changed, /owner: 优菈/)
  assert.match(changed, /# Title\n\nbody/)
  const created = replaceFrontmatterFields('# Fresh\n', { id: 'I-1', title: '带: 冒号' })
  assert.match(created, /^---\nid: I-1\ntitle: "带: 冒号"\n---\n\n# Fresh/)
})

test('ProjectKnowledge: overview of fixture project reads manifest, items, files and generated summary', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace('sample-project')
  const before = await pk.overview(dir)
  assert.equal(before.initialized, true)
  assert.equal(before.manifest.name, '示例项目')
  assert.deepEqual(before.manifest.stack, ['Node.js', 'React'])
  assert.equal(before.counts.features, 1)
  assert.equal(before.counts.issues, 1)
  assert.equal(before.counts.plans, 1)
  assert.equal(before.counts.decisions, 1)
  assert.equal(before.counts.tasks, 1)
  assert.equal(before.items.features[0].id, 'F-knowledge-index')
  assert.equal(before.items.features[0].owner, '优菈')
  assert.equal(before.items.issues[0].status, 'open')
  assert.equal(before.items.tasks[0].id, 'task-sample-1')
  assert.equal(before.summaryFile, false, 'fixture has no generated SUMMARY.md until init/sync')
  assert.ok(before.summary.startsWith(SUMMARY_BEGIN) && before.summary.trimEnd().endsWith(SUMMARY_END))
  assert.match(before.summary, /F-knowledge-index 项目知识索引与按需读取/)
  assert.match(before.summary, /I-001/)
  assert.match(before.summary, /D-001/)
  assert.ok(before.files.some(f => f.path === 'README.md') === false, 'fixture README is created by init')
  // ensureInit fills only missing files and generates SUMMARY.md; existing docs are untouched
  const issueBefore = readFileSync(join(dir, '.project', 'issues', 'I-001-edit-rules.md'), 'utf8')
  const after = await pk.ensureInit(dir)
  assert.equal(after.initialized, true)
  assert.equal(existsSync(join(dir, '.project', 'README.md')), true)
  assert.equal(readFileSync(join(dir, '.project', 'README.md'), 'utf8'), DEFAULT_PROJECT_README)
  assert.equal(existsSync(join(dir, '.project', 'SUMMARY.md')), true)
  assert.equal(readFileSync(join(dir, '.project', 'issues', 'I-001-edit-rules.md'), 'utf8'), issueBefore)
  const summaryOnDisk = readFileSync(join(dir, '.project', 'SUMMARY.md'), 'utf8')
  assert.ok(summaryOnDisk.startsWith(SUMMARY_BEGIN))
  assert.ok(after.files.some(f => f.path === 'SUMMARY.md' && f.generated))
 for (const d of ['features', 'issues', 'plans', 'decisions', 'tasks', 'docs']) assert.equal(existsSync(join(dir, '.project', d)), true)
})

test('ProjectKnowledge: initializes docs category and creates docs/features/plans files in their folders', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace(null)
  const initialized = await pk.ensureInit(dir, { name: '分类项目' })
  assert.ok(initialized.files.some(f => f.path === 'README.md'))
  for (const kind of ['features', 'issues', 'plans', 'decisions', 'tasks', 'docs']) assert.equal(existsSync(join(dir, '.project', kind)), true)
  const docs = await pk.createDoc(dir, { kind: 'docs', title: '用户使用说明', description: '# 使用说明\n\n这是用户文档。', slug: 'user-guide' })
  assert.equal(docs.file, 'docs/D-001-user-guide.md')
  const feature = await pk.createDoc(dir, { kind: 'features', title: '登录体验', description: '描述功能', slug: 'login-experience' })
  assert.equal(feature.file, 'features/F-001-login-experience.md')
  const plan = await pk.createDoc(dir, { kind: 'plans', title: '实施方案', description: '描述方案', slug: 'implementation-plan' })
  assert.equal(plan.file, 'plans/P-001-implementation-plan.md')
  const ov = await pk.overview(dir)
  assert.equal(ov.counts.docs, 1)
  assert.equal(ov.counts.features, 1)
  assert.equal(ov.counts.plans, 1)
  assert.ok(ov.files.some(f => f.path === 'docs/D-001-user-guide.md' && f.kind === 'docs'))
})

test('project.status rejects docs as status_not_supported without altering the document or summary', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace(null)
  await pk.ensureInit(dir)
  const { file } = await pk.createDoc(dir, { title: 'Guide', slug: 'guide' })
  const docPath = join(dir, '.project', file)
  const summaryPath = join(dir, '.project', 'SUMMARY.md')
  const beforeDoc = readFileSync(docPath)
  const beforeSummary = readFileSync(summaryPath)
  await assert.rejects(() => pk.execute('project.status', { path: join(dir, 'missing-workspace'), kind: 'docs', file, status: 'done' }), {
    name: CrewError.name, code: 'status_not_supported', status: 400,
  })
  // Public Host route must preserve the explicit domain status (400), never
  // turn an unsupported docs transition into generic internal_error (500).
  const { createApiHandler } = await import('../src/host/index.js')
  const workspace = tempWorkspace(null)
  await pk.ensureInit(workspace)
  const doc = await pk.createDoc(workspace, { title: 'Guide', slug: 'guide' })
  const store = {
    async snapshot() { return { rev: 1, state: { employees: [], rooms: [], projects: [] } } },
    async command() { throw new Error('unexpected store command') },
  }
  const handler = createApiHandler(store, { logger: { warn() {} }, projects: { execute: (...args) => pk.execute(...args) } })
  const { Readable } = await import('node:stream')
  const requestBody = Buffer.from(JSON.stringify({ command: 'project.status', payload: { path: join(workspace, 'missing-workspace'), kind: 'docs', file: doc.file, status: 'done' } }))
  const req = Readable.from([requestBody]); req.method = 'POST'; req.url = '/dsh-crew/api/command'; req.headers = { host: '127.0.0.1:12345', 'content-type': 'application/json' }
  const res = { status: 0, headers: {}, body: '', writableEnded: false, setHeader(k, v) { this.headers[k.toLowerCase()] = v }, writeHead(s) { this.status = s }, end(text) { this.body = text || ''; this.writableEnded = true }, destroy() { this.writableEnded = true } }
  await handler(req, res)
  assert.equal(res.status, 400)
  assert.deepEqual(JSON.parse(res.body).error, { code: 'status_not_supported', message: 'docs 不支持状态流转' })
  assert.deepEqual(readFileSync(docPath), beforeDoc)
  assert.deepEqual(readFileSync(summaryPath), beforeSummary)
  assert.equal((await pk.overview(dir)).items.docs[0].status, undefined)
})

test('ProjectKnowledge: blank workspace init + existing README/project.yaml are never overwritten', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace(null)
  const blank = await pk.overview(dir)
  assert.equal(blank.initialized, false)
  assert.equal(blank.files.length, 0)
  await assertCode(() => pk.readFile(dir, 'README.md'), 'project_not_initialized')
  const first = await pk.ensureInit(dir, { name: '新项目' })
  assert.equal(first.initialized, true)
  assert.equal(first.manifest.name, '新项目')
  assert.equal(existsSync(join(dir, '.project', 'README.md')), true)
  assert.ok(first.summary.startsWith(SUMMARY_BEGIN))
  writeFileSync(join(dir, '.project', 'README.md'), '# custom rules\nmy own README\n', 'utf8')
  writeFileSync(join(dir, '.project', 'project.yaml'), 'name: 自定义名\ndescription: keep me\n', 'utf8')
  const second = await pk.ensureInit(dir, { name: '会被忽略' })
  assert.equal(second.manifest.name, '自定义名')
  assert.match(readFileSync(join(dir, '.project', 'README.md'), 'utf8'), /my own README/)
})

test('ProjectKnowledge: file read/write, README edit rules, SUMMARY reserved, decisions append-only', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace('sample-project')
  await pk.ensureInit(dir)
  const readme = await pk.readFile(dir, 'README.md')
  assert.match(readme.content, /摘要块不手改/)
  assert.match(readme.content, /决策只追加/)
  assert.match(readme.content, /不越界/)
  // editing README is allowed (rules are guidance, not a locked file)
  await pk.writeFile(dir, 'README.md', readme.content + '\n<!-- 人补充的规则 -->\n')
  assert.match((await pk.readFile(dir, 'README.md')).content, /人补充的规则/)
  // SUMMARY.md is tool-generated and cannot be written directly
  await assertCode(() => pk.writeFile(dir, 'SUMMARY.md', 'tamper'), 'reserved_file')
  // disallowed extension / oversize content
  await assertCode(() => pk.writeFile(dir, 'notes/run.exe', 'x'), 'file_type_not_allowed')
  await assertCode(() => pk.writeFile(dir, 'notes/big.md', 'x'.repeat(600 * 1024)), 'content_too_large')
  // decisions: body may not be changed once written
  const d1 = await pk.readFile(dir, 'decisions/D-001-project-truth.md')
  await assertCode(() => pk.writeFile(dir, 'decisions/D-001-project-truth.md', d1.content + '\n偷偷改正文'), 'decision_append_only')
  // but status-only edit preserves body and is accepted
  const statusEdit = replaceFrontmatterFields(d1.content, { status: 'superseded' })
  await pk.writeFile(dir, 'decisions/D-001-project-truth.md', statusEdit)
  assert.equal((await pk.readFile(dir, 'decisions/D-001-project-truth.md')).content.includes('status: superseded'), true)
})

test('ProjectKnowledge: structured ops create/update issue, decision (+supersedes), task and refresh summary', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace('sample-project')
  await pk.ensureInit(dir)
  const issue = await pk.createIssue(dir, { title: '索引刷新太慢', severity: 'high', module: 'project-knowledge', description: '每次读取都全量扫描' })
  assert.equal(issue.id, 'I-002')
  assert.equal(issue.file, 'issues/I-002-索引刷新太慢.md')
  assert.equal(issue.status, 'open')
  await assertCode(() => pk.createIssue(dir, { title: '' }), 'title_required')

  const upd = await pk.updateStatus(dir, { kind: 'issues', id: 'I-001', status: 'fixed' })
  assert.equal(upd.oldStatus, 'open')
  assert.equal(upd.status, 'fixed')
  assert.equal(upd.changed, true)
  await assertCode(() => pk.updateStatus(dir, { kind: 'issues', id: 'I-001', status: 'not-a-status' }), 'invalid_status')
  await assertCode(() => pk.updateStatus(dir, { kind: 'issues', id: 'I-999', status: 'fixed' }), 'item_not_found')

  const decision = await pk.appendDecision(dir, { title: '索引改为按需增量刷新', body: '## 背景\n\n全量扫描太慢。\n\n## 决定\n\n只扫描 mtime 变化的文件。', supersedes: 'D-001' })
  assert.equal(decision.id, 'D-002')
  assert.equal(decision.supersedes, 'D-001')
  assert.equal(decision.status, 'accepted')
  const oldD1 = await pk.readFile(dir, 'decisions/D-001-project-truth.md')
  assert.equal(splitFrontmatter(oldD1.content).data.status, 'superseded')
  assert.match(oldD1.content, /项目知识以 \.project\/ 为唯一真相源/, 'old decision body must be preserved')
  await assertCode(() => pk.appendDecision(dir, { title: '不存在', supersedes: 'D-999' }), 'item_not_found')

  const task = await pk.upsertTask(dir, { title: '补增量索引探针', description: '覆盖 mtime 未变与变更两种情况', assignee: '阿澈', status: 'todo', priority: 'high' })
  assert.equal(task.id, 'T-001')
  assert.equal(task.created, true)
  const updatedTask = await pk.upsertTask(dir, { id: 'T-001', status: 'doing', assignee: '优菈' })
  assert.equal(updatedTask.created, false)
  assert.equal(updatedTask.file, task.file)
  const taskText = (await pk.readFile(dir, task.file)).content
  assert.equal(splitFrontmatter(taskText).data.status, 'doing')
  assert.equal(splitFrontmatter(taskText).data.assignee, '优菈')
  assert.match(taskText, /覆盖 mtime 未变与变更两种情况/)
  // update existing fixture task by its own id (task-sample-1)
  const fixtureTask = await pk.upsertTask(dir, { id: 'task-sample-1', status: 'done' })
  assert.equal(fixtureTask.created, false)
  assert.equal(fixtureTask.file, 'tasks/task-sample-1.md')

  const ov = await pk.overview(dir)
  assert.equal(ov.counts.issues, 2)
  assert.equal(ov.counts.decisions, 2)
  assert.equal(ov.counts.tasks, 2)
  assert.match(ov.summary, /I-002 索引刷新太慢/)
  assert.match(ov.summary, /D-002 索引改为按需增量刷新/)
  assert.equal(/D-001 项目知识以/.test(ov.summary), false, 'superseded decision is not listed as accepted')
  assert.match(ov.summary, /未处理问题（1）/, 'fixed I-001 + open I-002 means one active issue')
  const diskSummary = readFileSync(join(dir, '.project', 'SUMMARY.md'), 'utf8')
  assert.match(diskSummary, /I-002 索引刷新太慢/)
})

test('ProjectKnowledge: traversal, absolute paths and symlink escapes are rejected', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace('sample-project')
  await pk.ensureInit(dir)
  const outside = mkdtempSync(join(tmpdir(), 'dsh-crew-outside-'))
  writeFileSync(join(outside, 'secret.md'), 'outside secret', 'utf8')
  for (const bad of ['../secret.md', '..\\secret.md', 'features/../../secret.md', '/etc/passwd', 'C:\\Windows\\win.ini', 'a\\..\\b.md', '']) {
    await assertCode(() => pk.readFile(dir, bad), /invalid_path|path_escape/)
  }
  await assertCode(() => pk.writeFile(dir, '../escape.md', 'x'), 'path_escape')
  // a symlink inside .project pointing outside must never be followed
  let linked = false
  try {
    symlinkSync(join(outside, 'secret.md'), join(dir, '.project', 'notes-link.md'), 'file')
    linked = true
  } catch { /* symlink creation may require privileges on Windows */ }
  if (linked) await assertCode(() => pk.readFile(dir, 'notes-link.md'), 'symlink_not_allowed')
  // a `.project` that is itself a symlink is rejected
  const dir2 = mkdtempSync(join(tmpdir(), 'dsh-crew-e2-link-'))
  const fake = mkdtempSync(join(tmpdir(), 'dsh-crew-fake-'))
  mkdirSync(join(fake, 'features'), { recursive: true })
  let dirLinked = false
  try { symlinkSync(fake, join(dir2, '.project'), 'junction'); dirLinked = true } catch { /* ignore */ }
  if (dirLinked) await assertCode(() => pk.ensureInit(dir2), 'invalid_project_dir')
  // missing workspace and uninitialized read
  await assertCode(() => pk.overview(join(outside, 'does-not-exist')), 'workspace_not_found')
  await assertCode(() => pk.readFile(mkdtempSync(join(tmpdir(), 'dsh-crew-empty-')), 'README.md'), 'project_not_initialized')
})

test('ensureDemoWorkspaces has no bundled demo projects and never creates project dirs', async () => {
  const env = { DSH_CREW_WORKSPACES_DIR: mkdtempSync(join(tmpdir(), 'dsh-crew-e2-ws-')) }
  assert.equal(resolveWorkspaceRoot(env), env.DSH_CREW_WORKSPACES_DIR)
  const ready = await ensureDemoWorkspaces(env)
  assert.deepEqual(ready, [])
  assert.deepEqual(readdirSync(env.DSH_CREW_WORKSPACES_DIR), [])
})

test('coordinator: only room-bound workspaces are accessible; project commands return fresh overview', async () => {
  const env = { DSH_CREW_WORKSPACES_DIR: mkdtempSync(join(tmpdir(), 'dsh-crew-e2-coord-')) }
  const pk = new ProjectKnowledge()
  const workspace = join(env.DSH_CREW_WORKSPACES_DIR, 'general-demo')
  mkdirSync(workspace, { recursive: true })
  await pk.ensureInit(workspace, { name: '示例项目' })
  const file = join(env.DSH_CREW_WORKSPACES_DIR, 'state.json')
  const store = new CrewStore({ file, createSeed: () => { const s = createSeedState({ workspaceRoot: env.DSH_CREW_WORKSPACES_DIR }); s.rooms = s.rooms.filter(r => r.id === 'room-general'); return s } })
  await store.snapshot()
  const coord = createProjectCoordinator(store, new ProjectKnowledge(), [])
  const projects = await coord.listProjects()
  assert.equal(projects.length, 1)
  assert.equal(projects[0].name, '示例项目')
  assert.equal(projects[0].initialized, true)
  const generalPath = projects[0].workspacePath
  const ov = await coord.getOverview(generalPath)
  assert.equal(ov.initialized, true)
  const f = await coord.readFile(generalPath, 'README.md')
  assert.match(f.file.content, /编辑规则/)
  const created = await coord.execute('project.createIssue', { path: generalPath, title: '经协调器创建的问题', severity: 'high' })
  assert.equal(created.result.id, 'I-001')
  assert.equal(created.project.counts.issues, 1)
  const summary = await coord.execute('project.syncSummary', { path: generalPath })
  assert.equal(summary.result.path, 'SUMMARY.md')
  // an arbitrary path not bound to any room is rejected
  const unbound = mkdtempSync(join(tmpdir(), 'dsh-crew-unbound-'))
  await assertCode(() => coord.getOverview(unbound), 'workspace_not_bound')
  await assertCode(() => coord.execute('project.write', { path: unbound, file: 'README.md', content: 'x' }), 'workspace_not_bound')
  // path traversal through the coordinator is still blocked by the project service
  await assertCode(() => coord.readFile(generalPath, '../project.yaml'), 'path_escape')
})
