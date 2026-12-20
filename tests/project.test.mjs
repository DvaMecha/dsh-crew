// E2 project-knowledge protocol tests: parsing, summary generation, safety,
// editing rules, structured operations and the bound-workspace coordinator.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, cpSync, readFileSync, writeFileSync, existsSync, mkdirSync, symlinkSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ProjectKnowledge } from '../src/host/project.js'
import { parseYaml, splitFrontmatter, replaceFrontmatterFields, renderSummary, parseYamlScalar, SUMMARY_BEGIN, SUMMARY_END, DEFAULT_PROJECT_README } from '../src/host/project-format.js'
import { ensureDemoWorkspaces } from '../src/host/demo-workspaces.js'
import { resolveWorkspaceRoot } from '../src/host/workspaces.js'
import { CrewStore } from '../src/host/store.js'
import { createSeedState } from '../src/host/seed.js'
import { createProjectCoordinator } from '../src/host/index.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const fixtures = join(root, 'fixtures', 'demo-projects')

function tempWorkspace(withFixture = 'bizfin-view') {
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
  const yaml = parseYaml(readFileSync(join(fixtures, 'bizfin-view', '.project', 'project.yaml'), 'utf8'))
  assert.equal(yaml.name, 'bizfin-view · 业财管理系统')
  assert.deepEqual(yaml.stack, ['Vue 3', 'Element Plus', 'Vite'])
  assert.deepEqual(yaml.modules.project.paths, ['src/views/project'])
  assert.equal(yaml.modules.contract.owner, '优菈')
  assert.equal(yaml.workspaces[0].name, 'bizfin-view')
  const fm = splitFrontmatter(readFileSync(join(fixtures, 'bizfin-view', '.project', 'features', 'F-knowledge-index.md'), 'utf8'))
  assert.equal(fm.data.id, 'F-knowledge-index')
  assert.equal(fm.data.status, 'building')
  assert.deepEqual(fm.data.frontend, ['项目概览中展示 .project 的索引与最近变更'])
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
  const dir = tempWorkspace('bizfin-view')
  const before = await pk.overview(dir)
  assert.equal(before.initialized, true)
  assert.equal(before.manifest.name, 'bizfin-view · 业财管理系统')
  assert.deepEqual(before.manifest.stack, ['Vue 3', 'Element Plus', 'Vite'])
  assert.equal(before.counts.features, 1)
  assert.equal(before.counts.issues, 1)
  assert.equal(before.counts.plans, 1)
  assert.equal(before.counts.decisions, 1)
  assert.equal(before.counts.tasks, 1)
  assert.equal(before.items.features[0].id, 'F-knowledge-index')
  assert.equal(before.items.features[0].owner, '银狼')
  assert.equal(before.items.issues[0].status, 'open')
  assert.equal(before.items.tasks[0].id, 'task-silver-1')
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
  for (const d of ['features', 'issues', 'plans', 'decisions', 'tasks']) assert.equal(existsSync(join(dir, '.project', d)), true)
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
  const dir = tempWorkspace('bizfin-view')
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
  const dir = tempWorkspace('bizfin-view')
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

  const task = await pk.upsertTask(dir, { title: '补增量索引探针', description: '覆盖 mtime 未变与变更两种情况', assignee: '银狼', status: 'todo', priority: 'high' })
  assert.equal(task.id, 'T-001')
  assert.equal(task.created, true)
  const updatedTask = await pk.upsertTask(dir, { id: 'T-001', status: 'doing', assignee: '优菈' })
  assert.equal(updatedTask.created, false)
  assert.equal(updatedTask.file, task.file)
  const taskText = (await pk.readFile(dir, task.file)).content
  assert.equal(splitFrontmatter(taskText).data.status, 'doing')
  assert.equal(splitFrontmatter(taskText).data.assignee, '优菈')
  assert.match(taskText, /覆盖 mtime 未变与变更两种情况/)
  // update existing fixture task by its own id (task-silver-1)
  const fixtureTask = await pk.upsertTask(dir, { id: 'task-silver-1', status: 'done' })
  assert.equal(fixtureTask.created, false)
  assert.equal(fixtureTask.file, 'tasks/task-silver-1.md')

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
  const dir = tempWorkspace('bizfin-view')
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

test('ensureDemoWorkspaces copies fixtures into isolated workspace root without overwriting user edits', async () => {
  const env = { DSH_CREW_WORKSPACES_DIR: mkdtempSync(join(tmpdir(), 'dsh-crew-e2-ws-')) }
  assert.equal(resolveWorkspaceRoot(env), env.DSH_CREW_WORKSPACES_DIR)
  const ready = await ensureDemoWorkspaces(env)
  assert.equal(ready.length, 2)
  const biz = join(env.DSH_CREW_WORKSPACES_DIR, 'bizfin-view')
  const ling = join(env.DSH_CREW_WORKSPACES_DIR, 'linglan')
  assert.equal(existsSync(join(biz, '.project', 'README.md')), true)
  assert.equal(existsSync(join(biz, '.project', 'SUMMARY.md')), true)
  assert.equal(existsSync(join(ling, '.project', 'SUMMARY.md')), true)
  const pk = new ProjectKnowledge()
  const ov = await pk.overview(biz)
  assert.equal(ov.manifest.name, 'bizfin-view · 业财管理系统')
  // user edit must survive another ensureDemoWorkspaces call (files are never deleted/overwritten)
  await pk.createIssue(biz, { title: '用户自己新增的问题' })
  const issueFile = readdirSync(join(biz, '.project', 'issues')).find(n => n.startsWith('I-002'))
  assert.ok(issueFile)
  const before = readFileSync(join(biz, '.project', 'issues', issueFile), 'utf8')
  await ensureDemoWorkspaces(env)
  assert.equal(readFileSync(join(biz, '.project', 'issues', issueFile), 'utf8'), before)
})

test('coordinator: only room-bound workspaces are accessible; project commands return fresh overview', async () => {
  const env = { DSH_CREW_WORKSPACES_DIR: mkdtempSync(join(tmpdir(), 'dsh-crew-e2-coord-')) }
  const ready = ensureDemoWorkspaces(env)
  const file = join(env.DSH_CREW_WORKSPACES_DIR, 'state.json')
  const store = new CrewStore({ file, createSeed: () => createSeedState({ workspaceRoot: env.DSH_CREW_WORKSPACES_DIR }) })
  await store.snapshot()
  const coord = createProjectCoordinator(store, new ProjectKnowledge(), ready)
  const projects = await coord.listProjects()
  assert.equal(projects.length, 2)
  assert.deepEqual(projects.map(p => p.name).sort(), ['bizfin-view · 业财管理系统', '铃兰 · 网文创作项目'].sort())
  assert.equal(projects.every(p => p.initialized && p.counts.decisions >= 1), true)
  const bizPath = projects.find(p => p.name.startsWith('bizfin-view')).workspacePath
  const ov = await coord.getOverview(bizPath)
  assert.equal(ov.initialized, true)
  const f = await coord.readFile(bizPath, 'README.md')
  assert.match(f.file.content, /编辑规则/)
  const created = await coord.execute('project.createIssue', { path: bizPath, title: '经协调器创建的问题', severity: 'high' })
  assert.equal(created.result.id, 'I-002')
  assert.equal(created.project.counts.issues, 2)
  const summary = await coord.execute('project.syncSummary', { path: bizPath })
  assert.equal(summary.result.path, 'SUMMARY.md')
  // an arbitrary path not bound to any room is rejected
  const unbound = mkdtempSync(join(tmpdir(), 'dsh-crew-unbound-'))
  await assertCode(() => coord.getOverview(unbound), 'workspace_not_bound')
  await assertCode(() => coord.execute('project.write', { path: unbound, file: 'README.md', content: 'x' }), 'workspace_not_bound')
  // path traversal through the coordinator is still blocked by the project service
  await assertCode(() => coord.readFile(bizPath, '../project.yaml'), 'path_escape')
})
