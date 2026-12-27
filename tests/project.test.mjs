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
import { parseYaml, splitFrontmatter, replaceFrontmatterFields, renderSummary, parseYamlScalar, SUMMARY_BEGIN, SUMMARY_END, DEFAULT_PROJECT_README, parseIssueProblems } from '../src/host/project-format.js'
import { FOLDER_README_TEMPLATES } from '../src/host/project-templates.js'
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

test('ProjectKnowledge: file read/write, README edit rules, SUMMARY reserved, decisions manually editable', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace('sample-project')
  await pk.ensureInit(dir)
  const readme = await pk.readFile(dir, 'README.md')
  assert.match(readme.content, /目录与定位/)
  assert.match(readme.content, /强制阅读规则/)
  assert.match(readme.content, /决策是长期规则/)
  // editing README is allowed (rules are guidance, not a locked file)
  await pk.writeFile(dir, 'README.md', readme.content + '\n<!-- 人补充的规则 -->\n')
  assert.match((await pk.readFile(dir, 'README.md')).content, /人补充的规则/)
  // SUMMARY.md is tool-generated and cannot be written directly
  await assertCode(() => pk.writeFile(dir, 'SUMMARY.md', 'tamper'), 'reserved_file')
  // disallowed extension / oversize content
  await assertCode(() => pk.writeFile(dir, 'notes/run.exe', 'x'), 'file_type_not_allowed')
  await assertCode(() => pk.writeFile(dir, 'notes/big.md', 'x'.repeat(600 * 1024)), 'content_too_large')
  // decisions are user-managed rules: manual file edits are allowed
  const d1 = await pk.readFile(dir, 'decisions/D-001-project-truth.md')
  await pk.writeFile(dir, 'decisions/D-001-project-truth.md', d1.content + '\n用户手动补充的规则。')
  assert.match((await pk.readFile(dir, 'decisions/D-001-project-truth.md')).content, /用户手动补充的规则/)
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
  assert.match(f.file.content, /强制阅读规则/)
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

test('ProjectKnowledge: issue type/status/files/tasks and per-round fix history with test rollback', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace(null)
  await pk.ensureInit(dir)
  const issue = await pk.createIssue(dir, {
    title: '列表刷新闪烁', type: '优化', severity: '高', status: '待修复',
    description: '切换分类时列表闪烁', workaround: '暂时用刷新按钮',
    files: ['src/client/projects-host.js', 'src/client/styles.js'], tasks: ['T-001'],
  })
  assert.equal(issue.status, 'open')
  assert.equal(issue.type, 'optimization')
  assert.equal(issue.severity, 'high')
  assert.deepEqual(issue.files, ['src/client/projects-host.js', 'src/client/styles.js'])
  assert.deepEqual(issue.tasks, ['T-001'])
  let ov = await pk.overview(dir)
  let item = ov.items.issues.find(i => i.id === issue.id)
  assert.equal(item.type, 'optimization')
  assert.equal(item.severity, 'high')
  assert.deepEqual(item.tasks, ['T-001'])
  assert.deepEqual(item.fixRounds, [])

  const round1 = await pk.recordIssueFix(dir, {
    id: issue.id, summary: '增加稳定 key 避免重渲染', files: ['src/client/projects-host.js'], result: 'pending',
  })
  assert.equal(round1.round, 1)
  assert.equal(round1.status, 'testing')
  ov = await pk.overview(dir)
  item = ov.items.issues.find(i => i.id === issue.id)
  assert.equal(item.status, 'testing')
  assert.equal(item.fixRounds.length, 1)
  assert.equal(item.fixRounds[0].summary, '增加稳定 key 避免重渲染')
  assert.equal(item.fixRounds[0].result, 'pending')

  const failed = await pk.resolveIssueTest(dir, { id: issue.id, passed: false, note: '快速切换仍闪烁' })
  assert.equal(failed.status, 'open')
  assert.equal(failed.result, 'failed')
  ov = await pk.overview(dir)
  item = ov.items.issues.find(i => i.id === issue.id)
  assert.equal(item.status, 'open', 'failed test must set issue back to 待修复')
  assert.equal(item.fixRounds[0].result, 'failed')
  assert.equal(item.fixRounds[0].note, '快速切换仍闪烁')
  await assertCode(() => pk.resolveIssueTest(dir, { id: issue.id, passed: true }), 'invalid_issue_state')

  const round2 = await pk.recordIssueFix(dir, {
    id: issue.id, summary: '改用批量状态更新', files: ['src/client/styles.js'], result: 'pending',
  })
  assert.equal(round2.round, 2)
  assert.equal(round2.status, 'testing')
  const passed = await pk.resolveIssueTest(dir, { id: issue.id, passed: true })
  assert.equal(passed.status, 'fixed')
  ov = await pk.overview(dir)
  item = ov.items.issues.find(i => i.id === issue.id)
  assert.equal(item.status, 'fixed')
  assert.equal(item.fixRounds.length, 2)
  assert.equal(item.fixRounds[0].summary, '增加稳定 key 避免重渲染')
  assert.equal(item.fixRounds[1].summary, '改用批量状态更新')
  assert.equal(item.fixRounds[1].result, 'passed')
  const fileText = readFileSync(join(dir, '.project', issue.file), 'utf8')
  assert.match(fileText, /## 修复记录/)
  assert.match(fileText, /### 第 1 轮/)
  assert.match(fileText, /### 第 2 轮/)
  assert.match(fileText, /改用批量状态更新/)
  assert.match(FOLDER_README_TEMPLATES.issues, /代码审核前先看 issue 状态/)
  assert.match(FOLDER_README_TEMPLATES.issues, /尚未开始本轮修改的不要重复审核/)
  assert.match(FOLDER_README_TEMPLATES.issues, /送测未通过把 `status` 改回 `open`/)
})

test('ProjectKnowledge: plan links, task progress/testing lane and manual deletion', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace(null)
  await pk.ensureInit(dir)
  const task1 = await pk.upsertTask(dir, {
    title: '实现拓扑布局', description: '- [x] 计算层级\n- [ ] 画连线', status: '开发中', priority: 'high', assignee: '优菈',
  })
  assert.equal(task1.created, true)
  let ov = await pk.overview(dir)
  let t1 = ov.items.tasks.find(t => t.id === task1.id)
  assert.equal(t1.status, 'doing')
  assert.equal(t1.completion, 50, 'checklist completion is 1/2')

  const task2 = await pk.upsertTask(dir, { title: '补充任务看板', status: 'testing', progress: 30, planId: '' })
  const plan = await pk.createPlan(dir, {
    title: '项目知识结构化展示', status: 'active',
    tasks: [task1.id], dependsOn: [], description: '问题列表 + 方案拓扑 + 任务泳道',
  })
  await pk.updatePlan(dir, { id: plan.id, tasks: [task1.id, task2.id] })
  const issue = await pk.createIssue(dir, { title: '测试中发现连线错位', type: 'bug', tasks: [task2.id], status: 'open', severity: 'medium' })
  await pk.upsertTask(dir, { id: task2.id, status: 'testing' })
  ov = await pk.overview(dir)
  const p = ov.items.plans.find(x => x.id === plan.id)
  const t2 = ov.items.tasks.find(x => x.id === task2.id)
  assert.deepEqual(p.tasks, [task1.id, task2.id])
  assert.deepEqual(p.linkedTaskIds, [task1.id, task2.id])
  assert.equal(t2.status, 'testing')
  assert.equal(t2.progress, 30)
  assert.deepEqual(t2.issueIds, [issue.id])
  assert.ok(t2.planIds.includes(plan.id))
  assert.deepEqual(ov.items.issues.find(i => i.id === issue.id).tasks, [task2.id])
  assert.match(ov.summary, /测试中 1/)

  await pk.deleteItem(dir, { kind: 'issues', id: issue.id })
  await pk.deleteItem(dir, { kind: 'plans', id: plan.id })
  await pk.deleteItem(dir, { kind: 'tasks', id: task1.id })
  ov = await pk.overview(dir)
  assert.equal(ov.items.issues.length, 0)
  assert.equal(ov.items.plans.length, 0)
  assert.equal(ov.items.tasks.length, 1)
  assert.equal(existsSync(join(dir, '.project', issue.file)), false)
  assert.equal(existsSync(join(dir, '.project', plan.file)), false)
  assert.equal(existsSync(join(dir, '.project', task1.file)), false)
  // decisions are not deletable through the generic AI delete endpoint, but
  // the dedicated manual deleteDecision operation removes them.
  const decision = await pk.appendDecision(dir, { title: '保留决策', body: '不应被删除' })
  await assertCode(() => pk.deleteItem(dir, { kind: 'decisions', id: decision.id }), 'delete_not_supported')
  const deletedDecision = await pk.deleteDecision(dir, { id: decision.id })
  assert.equal(deletedDecision.deleted, true)
  assert.equal(deletedDecision.id, decision.id)
  assert.equal(existsSync(join(dir, '.project', decision.file)), false)
})

test('ProjectKnowledge: legacy/Chinese status aliases normalize on read and update', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace('sample-project')
  await pk.ensureInit(dir)
  await pk.writeFile(dir, 'issues/I-001-edit-rules.md', `---\nid: I-001\ntitle: 旧状态问题\nstatus: in_progress\ntype: optimization\nseverity: high\n---\n\n# 旧状态问题\n\n旧描述\n`)
  let ov = await pk.overview(dir)
  let issue = ov.items.issues.find(i => i.id === 'I-001')
  assert.equal(issue.status, 'fixing', 'in_progress maps to fixing 修复中')
  assert.equal(issue.type, 'optimization')
  const upd = await pk.updateStatus(dir, { kind: 'issues', id: 'I-001', status: '送测' })
  assert.equal(upd.status, 'testing')
  const task = await pk.upsertTask(dir, { title: '旧任务', status: '测试中' })
  ov = await pk.overview(dir)
  assert.equal(ov.items.tasks.find(t => t.id === task.id).status, 'testing')
  await pk.writeFile(dir, task.file, readFileSync(join(dir, '.project', task.file), 'utf8').replace('status: testing', 'status: blocked'))
  ov = await pk.overview(dir)
  assert.equal(ov.items.tasks.find(t => t.id === task.id).status, 'todo', 'legacy blocked task maps into the four-lane board')
})

test('project.execute exposes issue rounds, plan updates, task testing and delete commands with fresh overview', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace(null)
  await pk.ensureInit(dir)
  const created = await pk.execute('project.createIssue', { path: dir, title: '命令问题', type: 'optimization', severity: 'high', tasks: ['T-001'] })
  const issueId = created.result.id
  assert.equal(created.overview.items.issues[0].type, 'optimization')
  const fixed = await pk.execute('project.recordIssueFix', { path: dir, id: issueId, summary: '第一轮修复', files: ['src/a.js'], result: 'pending' })
  assert.equal(fixed.result.round, 1)
  assert.equal(fixed.overview.items.issues[0].status, 'testing')
  const rejected = await pk.execute('project.resolveIssueTest', { path: dir, id: issueId, passed: false, note: '未通过' })
  assert.equal(rejected.result.status, 'open')
  assert.equal(rejected.overview.items.issues[0].fixRounds[0].result, 'failed')
  const updated = await pk.execute('project.updateIssue', { path: dir, id: issueId, status: '已排期', type: 'bug' })
  assert.equal(updated.result.status, 'scheduled')
  assert.equal(updated.overview.items.issues[0].type, 'bug')
  const task = await pk.execute('project.upsertTask', { path: dir, title: '测试任务', status: '测试中', planId: 'P-001' })
  assert.equal(task.overview.items.tasks[0].status, 'testing')
  const plan = await pk.execute('project.createPlan', { path: dir, title: '拓扑方案', tasks: [task.result.id], status: 'active' })
  const planId = plan.result.id
  assert.deepEqual(plan.overview.items.plans[0].tasks, [task.result.id])
  const planUpdated = await pk.execute('project.updatePlan', { path: dir, id: planId, tasks: [] })
  assert.deepEqual(planUpdated.overview.items.plans[0].linkedTaskIds, [], 'removing a plan task also clears the task.planId reverse link')
  assert.equal(planUpdated.overview.items.tasks[0].planId, '')
  await pk.execute('project.updatePlan', { path: dir, id: planId, tasks: [task.result.id] })
  const linkedIssue = await pk.execute('project.createIssue', { path: dir, title: '关联清理', tasks: [task.result.id] })
  const removedTask = await pk.execute('project.deleteItem', { path: dir, kind: 'tasks', id: task.result.id })
  assert.deepEqual(removedTask.overview.items.plans.find(p => p.id === planId).tasks, [], 'deleting a task removes plan references')
  assert.deepEqual(removedTask.overview.items.issues.find(i => i.id === linkedIssue.result.id).tasks, [], 'deleting a task removes issue references')
  const deleted = await pk.execute('project.deleteItem', { path: dir, kind: 'issue', id: issueId })
  assert.equal(deleted.result.deleted, true)
  assert.equal(deleted.overview.counts.issues, 1)
  assert.equal(deleted.overview.items.issues[0].id, linkedIssue.result.id)
})

test('createIssue and createPlan reject explicit invalid enums and only default omitted fields', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace(null)
  await pk.ensureInit(dir)
  await assertCode(() => pk.createIssue(dir, { title: '非法类型', type: 'bogus' }), 'invalid_issue_type')
  await assertCode(() => pk.createIssue(dir, { title: '非法严重程度', severity: 'bogus' }), 'invalid_severity')
  await assertCode(() => pk.createIssue(dir, { title: '非法状态', status: 'bogus' }), 'invalid_status')
  await assertCode(() => pk.createIssue(dir, { title: '空类型', type: '' }), 'invalid_issue_type')
  await assertCode(() => pk.createIssue(dir, { title: '空状态', status: '' }), 'invalid_status')
  await assertCode(() => pk.createPlan(dir, { title: '非法方案状态', status: 'bogus' }), 'invalid_status')
  await assertCode(() => pk.createDoc(dir, { title: '非法方案文档状态', kind: 'plans', status: 'bogus' }), 'invalid_status')
  let ov = await pk.overview(dir)
  assert.equal(ov.counts.issues, 0)
  assert.equal(ov.counts.plans, 0)

  const issue = await pk.createIssue(dir, { title: '使用默认值的问题' })
  assert.equal(issue.type, 'bug')
  assert.equal(issue.severity, 'medium')
  assert.equal(issue.status, 'open')
  const plan = await pk.createPlan(dir, { title: '使用默认值的方案' })
  assert.equal(plan.status, 'draft')
  ov = await pk.overview(dir)
  assert.equal(ov.counts.issues, 1)
  assert.equal(ov.counts.plans, 1)
})

test('issue sub-problem status table is parsed into per-problem states for the UI progress bar', async () => {
  const body = [
    '## 问题状态',
    '',
    '| 问题 | 状态 |',
    '| --- | --- |',
    '| P1 普通会话选择器不显示 | 已修复 |',
    '| P2 版本元数据不一致 | 送测 |',
    '| P3 非法枚举静默回退 | 待修复 |',
  ].join('\n')
  assert.deepEqual(parseIssueProblems(body), [
    { title: 'P1 普通会话选择器不显示', status: 'fixed' },
    { title: 'P2 版本元数据不一致', status: 'testing' },
    { title: 'P3 非法枚举静默回退', status: 'open' },
  ])
  assert.deepEqual(parseIssueProblems([
    '## 问题状态', '', '| 问题 | 状态 | 严重程度 |', '| --- | --- | --- |',
    '| P1 选择器 | 已修复 | 阻断 |', '| P2 版本 | 送测 | 严重 |', '| P3 枚举 | 待修复 | 一般 |',
  ].join('\n')), [
    { title: 'P1 选择器', status: 'fixed', severity: 'blocker' },
    { title: 'P2 版本', status: 'testing', severity: 'critical' },
    { title: 'P3 枚举', status: 'open', severity: 'low' },
  ])
  assert.deepEqual(parseIssueProblems('没有状态表'), [])
  assert.match(FOLDER_README_TEMPLATES.issues, /## 多问题状态表/)
  assert.match(FOLDER_README_TEMPLATES.issues, /复查或测试完成后直接改对应行状态/)
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace(null)
  await pk.ensureInit(dir)
  await pk.writeFile(dir, 'issues/I-001-multi.md', [
    '---', 'id: I-001', 'title: 多问题审核文档', 'status: testing', 'type: bug', 'severity: high', '---', '',
    '# 多问题审核文档', '', body, '',
  ].join('\n'))
  const ov = await pk.overview(dir)
  const issue = ov.items.issues.find(i => i.id === 'I-001')
  assert.deepEqual(issue.problems, [
    { title: 'P1 普通会话选择器不显示', status: 'fixed', severity: 'critical' },
    { title: 'P2 版本元数据不一致', status: 'testing', severity: 'critical' },
    { title: 'P3 非法枚举静默回退', status: 'open', severity: 'critical' },
  ])
})

test('issues and tasks can be archived without deleting their files, and hidden from overview', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace(null)
  await pk.ensureInit(dir)
  const issue = await pk.createIssue(dir, { title: '待归档问题', severity: 'high' })
  const task = await pk.upsertTask(dir, { title: '待归档任务', status: 'done' })
  const plan = await pk.createPlan(dir, { title: '不可归档方案' })
  const archivedIssue = await pk.execute('project.archiveItem', { path: dir, kind: 'issues', id: issue.id })
  assert.equal(archivedIssue.result.archived, true)
  assert.equal(archivedIssue.overview.counts.issues, 0)
  assert.equal(archivedIssue.overview.items.issues.length, 0)
  assert.equal(existsSync(join(dir, '.project', issue.file)), true, 'archive keeps the issue file')
  assert.equal(splitFrontmatter(readFileSync(join(dir, '.project', issue.file), 'utf8')).data.archived, true)

  const archivedTask = await pk.execute('project.archiveItem', { path: dir, kind: 'tasks', id: task.id })
  assert.equal(archivedTask.result.archived, true)
  assert.equal(archivedTask.overview.counts.tasks, 0)
  assert.equal(archivedTask.overview.items.tasks.length, 0)
  assert.equal(existsSync(join(dir, '.project', task.file)), true, 'archive keeps the task file')
  assert.equal(splitFrontmatter(readFileSync(join(dir, '.project', task.file), 'utf8')).data.archived, true)
  assert.doesNotMatch(archivedTask.overview.summary, /待归档问题|待归档任务/)

  await assertCode(() => pk.archiveItem(dir, { kind: 'plans', id: plan.id }), 'archive_not_supported')
  assert.equal(existsSync(join(dir, '.project', plan.file)), true)
})

test('ProjectKnowledge: fix summaries keep multi-line content across reloads and plan reassignment clears old links', async () => {
  const pk = new ProjectKnowledge()
  const dir = tempWorkspace(null)
  await pk.ensureInit(dir)
  const issue = await pk.createIssue(dir, { title: '多行修复记录', type: 'bug', severity: 'high' })
  await pk.recordIssueFix(dir, {
    id: issue.id,
    summary: '第一行说明\n第二行说明',
    files: ['src/a.js'],
    result: 'pending',
    note: '复测备注第一行\n复测备注第二行',
  })
  let ov = await pk.overview(dir)
  let item = ov.items.issues.find(i => i.id === issue.id)
  assert.equal(item.status, 'testing')
  assert.equal(item.fixRounds[0].summary, '第一行说明 第二行说明', 'multi-line summary survives overview parsing')
  assert.equal(item.fixRounds[0].note, '复测备注第一行 复测备注第二行', 'multi-line note survives overview parsing')
  assert.match(ov.summary, /修复记录 1 轮/)
  assert.doesNotMatch(ov.summary, /已修复 1 轮/, 'an issue still in testing is not reported as already fixed')
  const passed = await pk.resolveIssueTest(dir, { id: issue.id, passed: true })
  assert.equal(passed.status, 'fixed')
  ov = await pk.overview(dir)
  item = ov.items.issues.find(i => i.id === issue.id)
  assert.equal(item.fixRounds[0].result, 'passed')
  assert.equal(item.fixRounds[0].note, '复测备注第一行 复测备注第二行')

  const planA = await pk.createPlan(dir, { title: '方案甲' })
  const planB = await pk.createPlan(dir, { title: '方案乙' })
  const task = await pk.upsertTask(dir, { title: '跨方案任务', status: 'doing', planId: planA.id })
  await pk.updatePlan(dir, { id: planA.id, tasks: [task.id, 'T-999'] })
  await pk.upsertTask(dir, { id: task.id, planId: planB.id })
  ov = await pk.overview(dir)
  assert.deepEqual(ov.items.plans.find(p => p.id === planA.id).tasks, ['T-999'], 'the old plan drops only the reassigned task and keeps other links')
  assert.deepEqual(ov.items.plans.find(p => p.id === planA.id).linkedTaskIds, ['T-999'])
  assert.ok(ov.items.plans.find(p => p.id === planB.id).linkedTaskIds.includes(task.id))
  assert.deepEqual(ov.items.tasks.find(t => t.id === task.id).planIds, [planB.id], 'the moved task is no longer shown under its old plan')
  // Detaching the task removes it from the new plan too.
  await pk.upsertTask(dir, { id: task.id, planId: '' })
  ov = await pk.overview(dir)
  assert.deepEqual(ov.items.tasks.find(t => t.id === task.id).planIds, [])
  assert.equal(ov.items.plans.some(p => p.linkedTaskIds.includes(task.id)), false)
})
