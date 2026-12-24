import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(join(root, 'src', 'client', 'projects-host.js'), 'utf8')
const treeSource = readFileSync(join(root, 'src', 'client', 'project-tree.js'), 'utf8')

function loadTree() {
  const fn = new Function(`${treeSource}\nreturn { buildProjectFileTree, projectTreeEntries, countProjectTreeFiles, buildPlanTopology, projectPlanProgress, projectTaskCompletion, projectCompletionColor, projectIssueStatusLabel, projectTaskStatusLabel, projectIssueProblems, projectIssueProblemSummary, projectProblemSeverityLabel, PROJECT_TASK_LANES, PROJECT_ISSUE_STATUS_ORDER, PROJECT_ISSUE_TYPE_LABELS }`)
  return fn()
}

test('project knowledge places category tabs directly under the knowledge title', () => {
  const head = source.indexOf("className: 'crew-project-knowledge-head'")
  const title = source.indexOf("'项目文档'")
  const subtitle = source.indexOf("'工作区 .project 目录下'")
  const tabs = source.indexOf("className: 'crew-project-kind-tabs'")
  const body = source.indexOf("className: 'crew-project-knowledge-body'")
  assert.ok(head >= 0)
  assert.ok(title > head)
  assert.ok(subtitle > title)
  assert.ok(tabs > head, 'tabs are inside the knowledge header after the title row')
  assert.match(source, /label: '方案', code: 'plan'/)
  assert.match(source, /h\('span', \{ className: 'crew-project-kind-label' \}, tab\.label\)/)
  assert.ok(body > tabs, 'file content begins below the top tabs')
  assert.equal(source.includes("className: 'crew-file-layout'"), false, 'old nested three-column layout is gone')
  assert.equal(source.includes("className: 'crew-file-item'"), false, 'old flat file-list rows are gone')
  assert.match(source, /categoryFiles\.map|buildProjectFileTree\(categoryFiles\)/)
})

test('project category labels have distinct readable colors and compact English codes', () => {
  for (const token of ['crew-macaron-blue', 'crew-macaron-pink', 'crew-macaron-lavender', 'crew-macaron-peach', 'crew-macaron-mint', 'crew-macaron-lemon']) {
    assert.ok((readFileSync(join(root, 'src', 'client', 'styles.js'), 'utf8')).includes(token), `missing category color ${token}`)
  }
  const styles = readFileSync(join(root, 'src', 'client', 'styles.js'), 'utf8')
  assert.match(styles, /\.crew-project-kind-label[^\n]*font-weight: 750/)
  assert.match(styles, /\.crew-project-doc-subtitle[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-project-kind-tab small[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-project-kind-count[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-project-kind-tab\.active[^\n]*background/)
})

test('project file list rows and auxiliary labels are at least 14px', () => {
  const styles = readFileSync(join(root, 'src', 'client', 'styles.js'), 'utf8')
  assert.match(styles, /\.crew-file-tree-folder, \.crew-file-tree-file[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-tree-heading[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-tree-folder small[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-content-head[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-tree-empty[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-pre[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-tree-generated[^\n]*font-size: 14px/)
})

test('project file tree groups nested POSIX paths and keeps root files at root', () => {
  const { buildProjectFileTree, projectTreeEntries, countProjectTreeFiles } = loadTree()
  const tree = buildProjectFileTree([
    { path: 'README.md', kind: 'doc' },
    { path: 'features/F-001-login.md', kind: 'features' },
    { path: 'features/auth/F-002-oauth.md', kind: 'features' },
    { path: 'features/auth/F-003-mfa.md', kind: 'features' },
    { path: 'features/ui/F-004-shell.md', kind: 'features' },
    { path: 'SUMMARY.md', kind: 'doc', generated: true },
    { path: '../escape.md', kind: 'features' },
    { path: 'features/./bad.md', kind: 'features' },
  ])
  const rootEntries = projectTreeEntries(tree)
  assert.deepEqual(rootEntries.map(e => [e.type, e.value.name]), [
    ['folder', 'features'], ['file', 'README.md'], ['file', 'SUMMARY.md'],
  ])
  const features = tree.folders.get('features')
  assert.deepEqual(projectTreeEntries(features).map(e => [e.type, e.value.name]), [
    ['folder', 'auth'], ['folder', 'ui'], ['file', 'F-001-login.md'],
  ])
  assert.equal(projectTreeEntries(features.folders.get('auth')).filter(e => e.type === 'file').length, 2)
  assert.equal(countProjectTreeFiles(tree), 6)
  assert.equal(tree.folders.get('features').path, 'features')
  assert.equal(tree.folders.get('features').folders.get('auth').files[0].path, 'features/auth/F-002-oauth.md')
})

test('tree source uses the selected category and safe relative overview paths only', () => {
  assert.match(source, /files\.filter\(f => f\.kind === activeKind/)
  assert.match(treeSource, /String\(file && file\.path \|\| ''\)/)
  assert.equal(source.includes('hostReadProjectFile(selectedPath, folder'), false)
  assert.match(source, /SUMMARY\.md.*工具生成.*只读|工具生成 · 只读/)
  assert.match(source, /aria-expanded.*open/)
})

test('issues are rendered as information blocks, plans as topology and tasks as four-lane kanban', () => {
  assert.match(source, /crew-issue-list/)
  assert.match(source, /crew-issue-card/)
  assert.match(source, /类型：\$\{projectIssueTypeLabel\(issue\.type\)\}/)
  assert.match(source, /严重程度：\$\{projectSeverityLabel\(issue\.severity\)\}/)
  assert.match(source, /修复记录（\$\{issue\.fixRounds/)
  assert.match(source, /送测未通过 → 待修复/)
  assert.match(source, /buildPlanTopology\(plans, tasks\)/)
  assert.match(source, /crew-topology/)
  assert.match(source, /crew-task-lanes/)
  assert.match(source, /crew-task-lane/)
  assert.match(source, /projectPlanProgress\(plan, tasks\)/)
  assert.match(source, /projectTaskCompletion\(task\)/)
  assert.match(source, /structuredView/)
  assert.match(source, /project\.deleteItem/)
  assert.match(source, /openModal\(activeKind\)/)
  const styles = readFileSync(join(root, 'src', 'client', 'styles.js'), 'utf8')
  for (const token of ['.crew-issue-list', '.crew-issue-card', '.crew-topology', '.crew-task-lanes', '.crew-task-lane', '.crew-fix-round', '.crew-progress-bar']) {
    assert.ok(styles.includes(token), `missing structured view style ${token}`)
  }
})

test('structured status/type labels cover the requested issue and task states', () => {
  const { PROJECT_ISSUE_STATUS_ORDER, PROJECT_ISSUE_TYPE_LABELS, PROJECT_TASK_LANES, projectIssueStatusLabel, projectTaskStatusLabel } = loadTree()
  assert.deepEqual(PROJECT_ISSUE_STATUS_ORDER.map(projectIssueStatusLabel), ['待修复', '已排期', '挂起', '修复中', '送测', '已修复'])
  assert.equal(PROJECT_ISSUE_TYPE_LABELS.bug, 'Bug')
  assert.equal(PROJECT_ISSUE_TYPE_LABELS.optimization, '优化')
  assert.deepEqual(PROJECT_TASK_LANES.map(l => l.label), ['未开始', '开发中', '测试中', '已完成'])
  assert.deepEqual(PROJECT_TASK_LANES.map(l => projectTaskStatusLabel(l.id)), ['未开始', '开发中', '测试中', '已完成'])
})

test('plan topology lays out dependencies and task associations with completion data', () => {
  const { buildPlanTopology, projectPlanProgress, projectTaskCompletion } = loadTree()
  const plans = [
    { id: 'P-001', title: '基础方案', status: 'active', tasks: [] },
    { id: 'P-002', title: '上层方案', status: 'active', tasks: ['T-001'], dependsOn: ['P-001'] },
  ]
  const tasks = [
    { id: 'T-001', title: '任务一', status: 'done', completion: 100 },
    { id: 'T-002', title: '任务二', status: 'doing', completion: 50, planId: 'P-002', dependsOn: ['T-001'] },
    { id: 'T-003', title: '孤立任务', status: 'todo', completion: 0 },
  ]
  assert.equal(projectTaskCompletion(tasks[1]), 50)
  const topology = buildPlanTopology(plans, tasks)
  assert.equal(topology.nodes.length, 5)
  assert.ok(topology.width > 400 && topology.height > 100)
  const byKey = Object.fromEntries(topology.nodes.map(n => [n.key, n]))
  assert.ok(byKey['plan:P-002'].layer > byKey['plan:P-001'].layer)
  assert.ok(byKey['task:T-001'].layer > byKey['plan:P-002'].layer, 'plan → associated task edge advances the layer')
  assert.ok(byKey['task:T-002'].layer > byKey['task:T-001'].layer, 'task dependency advances the layer')
  assert.ok(byKey['plan:P-002'].x > byKey['plan:P-001'].x)
  assert.ok(byKey['task:T-001'].x > byKey['plan:P-002'].x)
  assert.ok(topology.edges.some(e => e.type === 'depends' && e.from === 'plan:P-001' && e.to === 'plan:P-002'))
  assert.ok(topology.edges.some(e => e.type === 'task' && e.from === 'plan:P-002' && e.to === 'task:T-001'))
  assert.ok(topology.edges.some(e => e.type === 'task' && e.from === 'plan:P-002' && e.to === 'task:T-002'))
  assert.ok(topology.edges.some(e => e.type === 'depends' && e.from === 'task:T-001' && e.to === 'task:T-002'))
  const progress = projectPlanProgress(plans[1], tasks)
  assert.equal(progress.total, 2)
  assert.equal(progress.completed, 1)
  assert.equal(progress.progress, 75)
})

test('crew-project-detail scrolls as a whole instead of shrinking the project knowledge block', () => {
  const styles = readFileSync(join(root, 'src', 'client', 'styles.js'), 'utf8')
  assert.match(styles, /\.crew-project-detail\s*\{[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/)
  assert.match(styles, /\.crew-project-detail > \*\s*\{[^}]*flex:\s*0 0 auto/)
  assert.match(styles, /\.crew-project-knowledge\s*\{[^}]*flex:\s*0 0 auto[^}]*display:\s*flex[^}]*flex-direction:\s*column/)
  assert.doesNotMatch(styles, /\.crew-project-knowledge-body\s*\{[^}]*overflow-y:\s*auto/)
  assert.match(styles, /\.crew-project-knowledge-head\s*\{[^}]*flex:\s*none/)
  assert.match(styles, /\.crew-projects\s*\{[^}]*overflow:\s*hidden/)
})

test('issue info block renders a segmented color progress bar for each sub-problem', () => {
  const { projectIssueProblems, projectIssueProblemSummary, projectProblemSeverityLabel } = loadTree()
  const multi = { status: 'testing', problems: [
    { title: 'P1 选择器', status: 'fixed', severity: 'blocker' },
    { title: 'P2 版本', status: 'testing', severity: 'critical' },
    { title: 'P3 枚举', status: 'open', severity: 'low' },
  ] }
  assert.equal(projectIssueProblems(multi).length, 3)
  assert.equal(projectIssueProblemSummary(multi).label, '1/3 已修复')
  assert.deepEqual(['blocker', 'critical', 'medium', 'low'].map(projectProblemSeverityLabel), ['阻断', '严重', '中等', '一般'])
  assert.equal(projectIssueProblems({ status: 'fixed', problems: [] }).length, 1, 'single issue falls back to one overall segment')
  assert.match(source, /crew-problem-progress-row/)
  assert.match(source, /className: 'crew-problem-seg '/)
  assert.match(source, /problem\.status === 'fixed' \? 'is-done'/)
  assert.match(source, /projectCompletionColor\(progress\)/)
  assert.match(source, /project\.archiveItem/)
  assert.match(source, /归档问题/)
  assert.match(source, /归档任务/)
  assert.match(source, /子问题修复状态/)
  const styles = readFileSync(join(root, 'src', 'client', 'styles.js'), 'utf8')
  assert.match(styles, /\.crew-problem-bar\s*\{[^}]*display:\s*flex/)
  assert.match(styles, /\.crew-problem-seg\s*\{[^}]*flex:\s*0 0 40px[^}]*width:\s*40px/)
  assert.match(styles, /\.crew-problem-seg\.severity-blocker[^{]*\{[^}]*#dc2626/)
  assert.match(styles, /\.crew-problem-seg\.severity-critical[^{]*\{[^}]*#f97316/)
  assert.match(styles, /\.crew-problem-seg\.severity-medium[^{]*\{[^}]*#f59e0b/)
  assert.match(styles, /\.crew-problem-seg\.severity-low[^{]*\{[^}]*#fde047/)
  assert.match(styles, /\.crew-problem-seg\.is-done[^{]*\{[^}]*#22c55e/)
  const { projectCompletionColor } = loadTree()
  assert.equal(projectCompletionColor(0), 'rgb(249, 115, 22)')
  assert.equal(projectCompletionColor(100), 'rgb(34, 197, 94)')
  assert.notEqual(projectCompletionColor(50), projectCompletionColor(0))
})
