// Runtime render regression for the structured project views: issues as
// information blocks (with detail modal), plans as topology and tasks as a
// four-lane kanban. Runs the real built client in the tiny React renderer.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { createMiniRenderer } from './support/mini-react.mjs'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const bundlePath = join(rootDir, 'lib', 'client.js')

function loadClient(fetchImpl) {
  const renderer = createMiniRenderer()
  let definition = null
  renderer.fakeWindow.__ModuleLoader__ = { load(def) { definition = def } }
  renderer.fakeWindow.location = { reload() {} }
  renderer.fakeWindow.fetch = fetchImpl
  renderer.fakeWindow.confirm = () => true
  const sandbox = {
    window: renderer.fakeWindow,
    document: renderer.fakeDocument,
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    TextEncoder, TextDecoder, URL, URLSearchParams,
    AbortController, AbortSignal,
    FileReader: class { readAsDataURL() {} },
    navigator: { userAgent: 'node-test' },
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  let code = readFileSync(bundlePath, 'utf8')
  const tailRe = /\nreturn module\.exports;\}\}\);?\s*$/
  assert.match(code, tailRe, 'unexpected bundle tail')
  const hook = '\nreturn { HostProjectsView, buildPlanTopology, projectIssueStatusLabel, CrewConversationProjectView };}});'
  code = code.replace(tailRe, hook)
  vm.runInContext(code, sandbox, { filename: 'client.project.test.bundle.js' })
  assert.ok(definition, 'bundle did not register')
  const client = definition.factory(name => {
    if (name === 'react') return renderer.React
    if (name === 'react-dom') return {}
    throw new Error(`unexpected client require: ${name}`)
  })
  return { renderer, client }
}

const workspace = 'C:/work/demo'
const overview = {
  initialized: true,
  workspacePath: workspace,
  manifest: { name: '演示项目', description: '结构化项目视图', stack: ['React'], modules: {}, knowledgeBasePath: '' },
  files: [{ path: 'README.md', size: 20, modTime: 1, kind: 'doc' }],
  counts: { files: 1, features: 0, issues: 1, plans: 1, decisions: 0, tasks: 1, docs: 0 },
  summaryFile: false,
  items: {
    features: [],
    decisions: [],
    docs: [],
    issues: [{
      id: 'I-001', title: '列表切换时闪烁', status: 'testing', type: 'optimization', severity: 'high',
      module: 'project', files: ['src/client/a.js'], tasks: ['T-001'], description: '切换分类时列表闪烁',
      workaround: '暂无', file: 'issues/I-001-flash.md',
      problems: [
        { title: 'P1 列表状态未更新', status: 'fixed', severity: 'blocker' },
        { title: 'P2 刷新时闪烁', status: 'testing', severity: 'critical' },
        { title: 'P3 空状态残留', status: 'open', severity: 'low' },
      ],
      fixRounds: [
        { round: 1, date: '2026-12-24', summary: '增加稳定 key', files: ['src/client/a.js'], result: 'pending', note: '' },
      ],
    }],
    plans: [{
      id: 'P-001', title: '项目知识展示方案', status: 'active', tasks: ['T-001'], dependsOn: [],
      linkedTaskIds: ['T-001'], body: '# 项目知识展示方案\n\n问题列表、方案拓扑、任务泳道', file: 'plans/P-001-view.md',
    }],
    tasks: [{
      id: 'T-001', title: '实现任务看板泳道', status: 'testing', priority: 'high', assignee: '优菈',
      progress: 80, completion: 80, planId: 'P-001', planIds: ['P-001'], issueIds: ['I-001'],
      body: '# 实现任务看板泳道\n\n- [x] 四列布局\n- [ ] 关联问题', file: 'tasks/T-001-board.md',
    }],
  },
}

function jsonResponse(body) {
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

test('structured project views render issues list, topology graph, task lanes and detail modal', async () => {
  const requests = []
  const { renderer, client } = loadClient(async (url, options = {}) => {
    requests.push({ url: String(url), method: options.method || 'GET' })
    if (String(url).includes('/project/file?')) {
      return jsonResponse({ ok: true, file: { content: '# .project\n\nREADME', size: 16, modTime: 1 }, overview })
    }
    if (String(url).includes('/project?')) return jsonResponse({ ok: true, project: overview })
    return jsonResponse({ ok: true, result: {}, project: overview })
  })
  const notices = []
  renderer.mount(renderer.React.createElement(client.HostProjectsView, {
    state: { rooms: [] },
    projects: [{ workspacePath: workspace, name: '演示项目', initialized: true, rooms: [] }],
    notify: (msg, tone) => notices.push({ msg, tone }),
  }))
  await tick(); await tick(); await tick()
  assert.ok(renderer.textOf(renderer.root()).includes('项目文档'))
  assert.ok(requests.some(r => r.url.includes('/project?')), 'overview requested on mount')

  // Issues tab: information blocks, not a file tree.
  const issueTab = renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).includes('(issue)'))[0]
  assert.ok(issueTab, 'issue tab exists')
  await renderer.click(issueTab)
  let text = renderer.textOf(renderer.root())
  assert.match(text, /问题列表 · 1 条/)
  assert.match(text, /列表切换时闪烁/)
  assert.match(text, /类型：优化/)
  assert.match(text, /严重程度：高/)
  assert.match(text, /送测/)
  assert.match(text, /1\/3 已修复/)
  const problemSegments = renderer.allHosts(n => n.props && String(n.props.className || '').includes('crew-problem-seg'))
  assert.equal(problemSegments.length, 3, 'one colored segment per sub-problem')
  assert.match(problemSegments[0].props.title, /P1 列表状态未更新 · 阻断 · 已修复/)
  assert.match(problemSegments[0].props.className, /is-done/, 'fixed problem segment is green')
  assert.match(problemSegments[1].props.className, /severity-critical/)
  assert.equal(renderer.find(n => n.props && n.props.className === 'crew-file-tree-pane'), null, 'issues do not render a file-tree pane')

  // Issue detail modal shows involved files and each fix round's summary.
  const detailButton = renderer.button('详情')
  assert.ok(detailButton, 'issue detail button exists')
  await renderer.click(detailButton)
  text = renderer.textOf(renderer.root())
  assert.match(text, /问题详情 · I-001/)
  assert.match(text, /src\/client\/a\.js/)
  assert.match(text, /修复记录（1 轮）/)
  assert.match(text, /子问题修复状态（1\/3 已修复）/)
  assert.match(text, /P2 刷新时闪烁/)
  assert.match(text, /第 1 轮/)
  assert.match(text, /增加稳定 key/)
  assert.ok(renderer.button('记录本轮修复'))
  assert.ok(renderer.button('送测未通过 → 待修复'))
  await renderer.click(renderer.button('关闭'))

  // Plans tab: topology nodes for plan + task and completion text.
  const planTab = renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).includes('(plan)'))[0]
  await renderer.click(planTab)
  text = renderer.textOf(renderer.root())
  assert.match(text, /方案拓扑 · 1 个方案 \/ 1 个任务/)
  assert.match(text, /项目知识展示方案/)
  assert.match(text, /实现任务看板泳道/)
  assert.match(text, /0\/1 任务完成/)
  assert.match(text, /80%/)
  const coloredProgress = renderer.allHosts(n => n.props && n.props.style && typeof n.props.style.background === 'string' && n.props.style.background.startsWith('rgb('))
  assert.ok(coloredProgress.length >= 1, 'task progress bars carry an orange-to-green completion color')
  const planNodes = renderer.allHosts(n => n.props && String(n.props.className || '').includes('crew-topology-node'))
  assert.ok(planNodes.length >= 2, 'both plan and task nodes render in topology')
  assert.ok(renderer.allHosts(n => n.type === 'svg' && String(n.props.className || '').includes('crew-topology-edges')).length === 1)
  const hintActions = renderer.find(n => n.props && n.props.className === 'crew-view-actions')
  assert.ok(hintActions && renderer.textOf(hintActions).includes('独立窗口查看'), 'independent topology button sits on the right side of the hint bar')
  const topologyButton = renderer.button('独立窗口查看')
  assert.ok(topologyButton)
  await renderer.click(topologyButton)
  text = renderer.textOf(renderer.root())
  assert.match(text, /方案拓扑 · 独立窗口/)
  assert.match(text, /方案 1 个 \/ 任务 1 个/)
  const topologyWindow = renderer.find(n => n.props && n.props.className === 'crew-topology-window')
  assert.ok(topologyWindow, 'independent topology window renders the full topology')
  const topologyModal = renderer.find(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-modal'))
  assert.ok(topologyModal)
  assert.equal(topologyModal.props.style['--crew-modal-w'], '1280px', 'topology window uses a wide independent modal')
  assert.ok(renderer.allHosts(n => n.props && String(n.props.className || '').includes('crew-topology-node')).length >= 4, 'topology nodes exist both in the page and the independent window')
  await renderer.click(renderer.button('关闭'))
  assert.equal(renderer.find(n => n.props && n.props.className === 'crew-topology-window'), null)

  // Tasks tab: four swimlanes and testing-task issue creation entry.
  const taskTab = renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).includes('(task)'))[0]
  await renderer.click(taskTab)
  text = renderer.textOf(renderer.root())
  assert.match(text, /任务看板 · 1 个任务/)
  for (const lane of ['未开始', '开发中', '测试中', '已完成']) assert.ok(text.includes(lane), `lane ${lane} exists`)
  assert.match(text, /实现任务看板泳道/)
  assert.match(text, /80%/)
  assert.match(text, /I-001 · 送测/)
  assert.ok(renderer.button('新建问题'))
  await renderer.click(renderer.button('新建问题'))
  text = renderer.textOf(renderer.root())
  assert.match(text, /新建问题/)
  assert.match(text, /关联任务/)
})

test('project workspace list exposes a delete button; bound workspaces are refused before any request', async () => {
  const writes = []
  const { renderer, client } = loadClient(async (url, options = {}) => {
    const u = String(url)
    if (options.method === 'POST') {
      writes.push({ url: u, body: JSON.parse(options.body || '{}') })
      return jsonResponse({ ok: true, result: { removed: true }, project: overview })
    }
    if (u.includes('/project/file?')) return jsonResponse({ ok: true, file: { content: '# .project\n\nREADME', size: 16, modTime: 1 }, overview })
    if (u.includes('/project?')) return jsonResponse({ ok: true, project: overview })
    return jsonResponse({ ok: true })
  })
  const notices = []
  const freePath = 'C:/work/demo'
  const boundPath = 'C:/work/in-use'
  renderer.mount(renderer.React.createElement(client.HostProjectsView, {
    state: { rooms: [] },
    projects: [
      { workspacePath: freePath, name: '空闲项目', initialized: true, rooms: [] },
      { workspacePath: boundPath, name: '占用项目', initialized: true, rooms: [{ id: 'room-1', name: '绑定群' }] },
    ],
    notify: (msg, tone) => notices.push({ msg, tone }),
  }))
  await tick(); await tick()
  const deleteButtons = renderer.allHosts(n => n.type === 'button' && String((n.props && n.props['aria-label']) || '').startsWith('删除项目工作区'))
  assert.equal(deleteButtons.length, 2, 'every project workspace row has a delete button')
  const boundButton = deleteButtons.find(n => n.props['aria-label'].includes('占用项目'))
  assert.ok(boundButton, 'bound workspace still shows its delete button with an explanatory click')
  await renderer.click(boundButton)
  await tick()
  assert.match(notices[notices.length - 1].msg, /仍被 1 个群聊绑定/)
  assert.equal(notices[notices.length - 1].tone, 'error')
  assert.equal(writes.length, 0, 'bound workspace delete is refused before any request')
  // The delete button is not a nested submit/button inside the selection button.
  const itemWrapper = renderer.find(n => n.props && String(n.props.className || '').includes('crew-project-item') && String(n.props.className || '').includes('active'))
  assert.ok(itemWrapper, 'active project item wrapper exists')
  assert.equal(itemWrapper.type, 'div', 'project item wrapper is no longer a button, so the delete button is valid nested-free markup')

  const freeButton = deleteButtons.find(n => n.props['aria-label'].includes('空闲项目'))
  await renderer.click(freeButton)
  await tick(); await tick(); await tick()
  assert.ok(writes.some(w => w.body && w.body.command === 'project.remove' && w.body.payload && w.body.payload.path === freePath), 'delete sends project.remove for the chosen workspace')
  assert.ok(notices.some(n => n.tone === 'success' && /已删除项目工作区/.test(n.msg)), 'success notice mentions the workspace was removed from Crew only')
})

test('docs tab only lists .project/docs files (excluding README/SUMMARY/other root files); README opens read-only from the task board', async () => {
  const requests = []
  const readmeText = '# .project\n\n1. 规则一：送测之后才能审核。\n2. 规则二：决策是规则，AI 不能主动修改。\n'
  const docsGuideText = '# 项目背景\n\n用户文档：项目背景与目标。'
  const docsRequirementsText = '需求清单：仅位于 .project/docs 子目录。'
  const docsOverview = {
    ...overview,
    files: [
      { path: 'README.md', size: 20, modTime: 1, kind: 'doc' },
      { path: 'SUMMARY.md', size: 20, modTime: 1, kind: 'doc', generated: true },
      { path: 'project.yaml', size: 20, modTime: 1, kind: 'doc' },
      { path: 'other-notes.md', size: 20, modTime: 1, kind: 'doc' },
      { path: 'foo/bar.md', size: 20, modTime: 1, kind: 'doc' },
      { path: 'docs/guide.md', size: 20, modTime: 1, kind: 'docs' },
      { path: 'docs/sub/requirements.txt', size: 20, modTime: 1, kind: 'docs' },
    ],
    counts: { ...overview.counts, files: 7, docs: 2 },
  }
  const { renderer, client } = loadClient(async (url, options = {}) => {
    const u = String(url)
    requests.push({ url: u, method: options.method || 'GET' })
    if (u.includes('/project/file?')) {
      const file = new URLSearchParams(u.split('?')[1] || '').get('file')
      if (file === 'README.md') return jsonResponse({ ok: true, file: { content: readmeText, size: readmeText.length, modTime: 1 }, overview: docsOverview })
      if (file === 'docs/guide.md') return jsonResponse({ ok: true, file: { content: docsGuideText, size: docsGuideText.length, modTime: 1 }, overview: docsOverview })
      if (file === 'docs/sub/requirements.txt') return jsonResponse({ ok: true, file: { content: docsRequirementsText, size: docsRequirementsText.length, modTime: 1 }, overview: docsOverview })
      return jsonResponse({ ok: true, file: { content: '', size: 0, modTime: 1 }, overview: docsOverview })
    }
    if (u.includes('/project?')) return jsonResponse({ ok: true, project: docsOverview })
    return jsonResponse({ ok: true, result: {} })
  })
  renderer.mount(renderer.React.createElement(client.HostProjectsView, {
    state: { rooms: [] },
    projects: [{ workspacePath: workspace, name: '演示项目', initialized: true, rooms: [] }],
    notify() {},
  }))
  await tick(); await tick(); await tick()
  let text = renderer.textOf(renderer.root())
  assert.match(text, /用户文档：项目背景与目标。/)
  assert.match(text, /guide\.md/)
  assert.match(text, /requirements\.txt/)
  assert.match(text, /2 个文件/)
  assert.match(text, /docs\/guide\.md/)
  const knowledgeBody = renderer.find(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-project-knowledge-body'))
  assert.ok(knowledgeBody, 'project knowledge body exists')
  const docsBodyText = renderer.textOf(knowledgeBody)
  assert.match(docsBodyText, /guide\.md/)
  assert.match(docsBodyText, /requirements\.txt/)
  assert.doesNotMatch(docsBodyText, /README\.md|SUMMARY\.md|project\.yaml|other-notes\.md|foo\/bar\.md/, 'root files and unrelated dirs are excluded from the docs tab')
  assert.doesNotMatch(text, /规则一：送测之后才能审核/, 'README is not loaded as a docs-tab file')
  assert.ok(!requests.some(r => r.url.includes('file=README.md')), 'the docs tab does not fetch README.md')
  assert.equal(renderer.allHosts(n => n.type === 'button' && /^(编辑|保存)$/.test(renderer.textOf(n).trim())).length, 1, 'docs-folder markdown file remains editable')
  const taskTab = renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).includes('(task)'))[0]
  assert.ok(taskTab, 'task tab exists')
  await renderer.click(taskTab)
  text = renderer.textOf(renderer.root())
  assert.match(text, /任务看板 · 1 个任务/)
  const hintRow = renderer.find(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-view-hint-row'))
  assert.ok(hintRow, 'task board explanation sits in a hint row with trailing action')
  const readmeBtn = renderer.allHosts(n => n.type === 'button' && /README\.md/.test(String(n.props['aria-label'] || '')))[0]
  assert.ok(readmeBtn, 'README button is present on the task board')
  assert.match(renderer.textOf(readmeBtn), /README/)
  await renderer.click(readmeBtn)
  await tick(); await tick()
  text = renderer.textOf(renderer.root())
  assert.match(text, /项目规则 · README\.md/)
  assert.match(text, /只读 · 规则说明/)
  assert.match(text, /规则一：送测之后才能审核/)
  assert.ok(requests.some(r => r.url.includes('/project/file?') && r.url.includes('file=README.md')), 'README content is fetched from the host')
  assert.equal(renderer.allHosts(n => n.type === 'button' && /^(编辑|保存)$/.test(renderer.textOf(n).trim())).length, 0, 'README viewer offers no edit/save action')
  await renderer.click(renderer.button('关闭'))
  await tick()
  assert.doesNotMatch(renderer.textOf(renderer.root()), /规则一：送测之后才能审核/)
})

test('feature blocks render as structured cards, filter by module, hide archived old versions by default, and project list collapses', async () => {
  const featureOverview = {
    ...overview,
    counts: { ...overview.counts, features: 3 },
    files: [
      ...overview.files,
      { path: 'features/F-001-old.md', size: 100, modTime: 1, kind: 'features' },
      { path: 'features/F-002-collapse.md', size: 100, modTime: 1, kind: 'features' },
      { path: 'features/F-003-api.md', size: 100, modTime: 1, kind: 'features' },
      { path: 'features/F-004-dropped.md', size: 100, modTime: 1, kind: 'features' },
    ],
    items: {
      ...overview.items,
      features: [
        {
          id: 'F-001', title: '旧版工作区删除', status: 'done', version: '1.0', modules: ['项目'],
          summary: '旧版摘要', files: ['src/old.js'], related: [], supersedes: [], archived: true,
          supersededBy: ['F-002'], file: 'features/F-001-old.md', body: '# 旧版工作区删除',
          sections: [{ title: '功能描述', content: '旧版功能内容' }], description: '旧版功能内容',
          implementation: '', relatedContent: '', notes: '',
        },
        {
          id: 'F-002', title: '项目工作区列表可收起', status: 'done', version: '2.0', modules: ['项目', '布局'],
          summary: '左侧项目工作区列表支持收起与展开。', files: ['src/client/projects-host.js'], related: ['P-001', 'T-009'],
          supersedes: ['F-001'], archived: false, supersededBy: [], file: 'features/F-002-collapse.md', body: '# 项目工作区列表可收起',
          sections: [
            { title: '功能描述', content: '点击收起按钮后左侧列表变为窄轨道。' },
            { title: '实现方法', content: 'HostProjectsView 保存 listCollapsed，并记入 localStorage。' },
            { title: '处理说明', content: '收起后仍保留展开与添加工作区入口。' },
          ],
          description: '点击收起按钮后左侧列表变为窄轨道。', implementation: 'HostProjectsView 保存 listCollapsed，并记入 localStorage。', relatedContent: '', notes: '收起后仍保留展开与添加工作区入口。',
        },
        {
          id: 'F-003', title: '接口模块筛选', status: 'building', version: '1', modules: ['接口', '布局'],
          summary: '按接口模块筛选功能。', files: ['src/client/api.js'], related: [], supersedes: [], archived: false, supersededBy: [],
          file: 'features/F-003-api.md', body: '# 接口模块筛选', sections: [{ title: '功能描述', content: 'API 模块也参与筛选。' }],
          description: 'API 模块也参与筛选。', implementation: '', relatedContent: '', notes: '',
        },
        {
          id: 'F-004', title: '已放弃实验能力', status: 'dropped', version: '1', modules: ['项目'],
          summary: '不再维护的实验能力。', files: [], related: [], supersedes: [], archived: false, supersededBy: [],
          file: 'features/F-004-dropped.md', body: '# 已放弃实验能力', sections: [{ title: '功能描述', content: '实验结束，不再维护。' }],
          description: '实验结束，不再维护。', implementation: '', relatedContent: '', notes: '',
        },
      ],
    },
  }
  const { renderer, client } = loadClient(async (url, options = {}) => {
    const u = String(url)
    if (u.includes('/project/file?')) return jsonResponse({ ok: true, file: { content: '# README', size: 8, modTime: 1 }, overview: featureOverview })
    if (u.includes('/project?')) return jsonResponse({ ok: true, project: featureOverview })
    return jsonResponse({ ok: true, result: {} })
  })
  renderer.mount(renderer.React.createElement(client.HostProjectsView, {
    state: { rooms: [] },
    projects: [{ workspacePath: workspace, name: '演示项目', initialized: true, rooms: [] }],
    notify() {},
  }))
  await tick(); await tick(); await tick()

  // Left project workspace list can collapse and expand.
  const listHost = () => renderer.find(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-project-list'))
  assert.ok(listHost() && !String(listHost().props.className).includes('collapsed'))
  assert.ok(renderer.find(n => n.type === 'button' && n.props['aria-label'] === '收起项目工作区列表'))
  await renderer.click(renderer.find(n => n.type === 'button' && n.props['aria-label'] === '收起项目工作区列表'))
  await tick()
  assert.match(String(listHost().props.className), /collapsed/, 'project list is collapsed')
  assert.ok(renderer.find(n => n.props && String(n.props.className || '').includes('crew-project-list-rail')))
  assert.equal(renderer.find(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-project-item')), null, 'collapsed list hides project rows')
  const expandBtn = renderer.find(n => n.type === 'button' && n.props['aria-label'] === '展开项目工作区列表')
  assert.ok(expandBtn, 'collapsed rail has an expand control')
  await renderer.click(expandBtn)
  await tick()
  assert.ok(!String(listHost().props.className).includes('collapsed'), 'project list expands again')
  assert.ok(renderer.find(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-project-item')), 'project rows are visible again')

  const stylesSource = readFileSync(join(rootDir, 'src', 'client', 'styles.js'), 'utf8')
  assert.match(stylesSource, /\.crew-feature-list \{[^}]*display: grid;[^}]*grid-template-columns: repeat\(auto-fill, minmax\(min\(100%, 320px\), 350px\)\)/)
  assert.match(stylesSource, /\.crew-feature-card \{[^}]*min-height: 200px/)
  for (const tone of [0, 1, 2, 3, 4]) assert.match(stylesSource, new RegExp(`\\.crew-feature-module-tag\\.tone-${tone} \\{ --crew-module-tone:`))

  // Feature tab: compact cards show only title, summary, status and module tags.
  const featureTab = renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).includes('(feature)'))[0]
  assert.ok(featureTab, 'feature tab exists')
  await renderer.click(featureTab)
  await tick()
  let text = renderer.textOf(renderer.root())
  assert.match(text, /功能块 · 2 个功能 \/ 2 个归档或已放弃/)
  assert.match(text, /项目工作区列表可收起/)
  assert.match(text, /接口模块筛选/)
  assert.doesNotMatch(text, /旧版工作区删除/, 'archived old versions are hidden by default')
  assert.doesNotMatch(text, /已放弃实验能力/, 'dropped features are hidden from the active feature list')
  const cards = renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-feature-card'))
  assert.equal(cards.length, 2, 'only current feature versions render by default')
  assert.match(text, /左侧项目工作区列表支持收起与展开。/)
  assert.match(text, /按接口模块筛选功能。/)
  assert.match(text, /已实现/)
  assert.match(text, /实现中/)
  const layoutTags = (label) => renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-feature-module-tag') && renderer.textOf(n) === label)
  assert.equal(layoutTags('#布局').length, 2, 'shared module tag renders on both matching cards')
  const layoutTagClasses = new Set(layoutTags('#布局').map(n => String(n.props.className)))
  assert.equal(layoutTagClasses.size, 1, 'the same module tag uses one consistent tone/class')
  assert.match([...layoutTagClasses][0], /\btone-[0-4]\b/)
  assert.doesNotMatch(text, /v2\.0/, 'card hides version')
  assert.doesNotMatch(text, /取代旧版本：F-001/, 'card hides supersedes reference')
  assert.doesNotMatch(text, /HostProjectsView 保存 listCollapsed/, 'card hides implementation sections')
  assert.doesNotMatch(text, /收起后仍保留展开与添加工作区入口/, 'card hides notes sections')
  assert.doesNotMatch(text, /src\/client\/projects-host\.js/, 'card hides file paths')

  // Module filter narrows the feature list.
  const filterChip = (label) => renderer.find(n => n.type === 'button' && String(n.props.className || '').includes('crew-feature-filter-chip') && renderer.textOf(n).startsWith(label))
  assert.ok(filterChip('#项目'), 'module filter chip exists for 项目')
  assert.ok(filterChip('#布局'), 'module filter chip exists for 布局')
  await renderer.click(filterChip('#项目'))
  await tick()
  text = renderer.textOf(renderer.root())
  assert.match(text, /项目工作区列表可收起/)
  assert.doesNotMatch(text, /接口模块筛选/, 'features without the selected module are filtered out')
  await renderer.click(filterChip('#布局'))
  await tick()
  text = renderer.textOf(renderer.root())
  assert.match(text, /项目工作区列表可收起/)
  assert.match(text, /接口模块筛选/, 'a feature with multiple module tags matches every tagged module')
  await renderer.click(filterChip('全部'))
  await tick()

  // Archived old versions and dropped features are available behind an explicit toggle.
  const archiveToggle = () => renderer.find(n => n.type === 'button' && String(n.props.className || '').includes('archive-toggle'))
  assert.match(renderer.textOf(archiveToggle()), /显示归档\/已放弃 \(2\)/)
  await renderer.click(archiveToggle())
  await tick()
  text = renderer.textOf(renderer.root())
  assert.match(text, /旧版工作区删除/)
  assert.match(text, /已放弃实验能力/)
  assert.match(text, /已放弃/)
  const allCards = renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-feature-card'))
  assert.equal(allCards.length, 4)
  assert.equal(allCards.filter(n => String(n.props.className).includes('archived')).length, 1, 'old version card keeps the archived style')
  const projectTagClasses = new Set(renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-feature-module-tag') && renderer.textOf(n) === '#项目').map(n => String(n.props.className)))
  assert.equal(projectTagClasses.size, 1, 'the same module tag keeps one color across active, archived and dropped cards')
  await renderer.click(archiveToggle())
  await tick()
  assert.doesNotMatch(renderer.textOf(renderer.root()), /旧版工作区删除/)
  assert.doesNotMatch(renderer.textOf(renderer.root()), /已放弃实验能力/)

  // Clicking an active card opens the prefilled feature modal (archived cards are not editable).
  const activeCard = renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-feature-card') && n.props['data-feature-id'] === 'F-002')[0]
  assert.ok(activeCard, 'active feature card exists')
  await renderer.click(activeCard)
  await tick()
  text = renderer.textOf(renderer.root())
  assert.match(text, /编辑功能块/)
  assert.match(text, /模块 tag（可多个）/)
  assert.match(text, /取代旧版本/)
  assert.ok(renderer.find(n => n.props && n.props.value === '项目工作区列表可收起'), 'edit modal is prefilled with the feature title')
})

test('decision rules render as a long info-block list with level/scope badges; users can edit, add and delete from the UI', async () => {
  const decisionOverview = {
    ...overview,
    counts: { ...overview.counts, features: 1, decisions: 2 },
    files: [
      ...overview.files,
      { path: 'features/F-001-collapse.md', size: 100, modTime: 1, kind: 'features' },
      { path: 'decisions/D-001-tasks.md', size: 100, modTime: 1, kind: 'decisions' },
      { path: 'decisions/D-002-export.md', size: 100, modTime: 1, kind: 'decisions' },
    ],
    items: {
      ...overview.items,
      features: [{
        id: 'F-001', title: '项目工作区列表可收起', status: 'done', version: '1', modules: ['项目'],
        summary: '左侧项目工作区列表支持收起。', files: ['src/client/projects-host.js'], related: [], supersedes: [],
        archived: false, supersededBy: [], file: 'features/F-001-collapse.md', body: '# 项目工作区列表可收起',
        sections: [], description: '左侧项目工作区列表支持收起。', implementation: '', relatedContent: '', notes: '',
      }],
      decisions: [
        {
          id: 'D-001', title: '任务只写开发内容', status: 'accepted', level: 'strict', scope: 'global', feature: '',
          date: '2026-12-25', file: 'decisions/D-001-tasks.md', body: '# 任务只写开发内容',
          content: '任务里不要加真人点击、上传部署等任务项，只写开发内容；测试任务本身不进开发任务。',
        },
        {
          id: 'D-002', title: '导出报表限制', status: 'proposed', level: 'advisory', scope: 'feature', feature: 'F-001',
          date: '2026-12-26', file: 'decisions/D-002-export.md', body: '# 导出报表限制',
          content: '同一账号 1 分钟内最多导出 3 次。',
        },
      ],
    },
  }
  const commands = []
  const { renderer, client } = loadClient(async (url, options = {}) => {
    const u = String(url)
    if (u.includes('/project/file?')) return jsonResponse({ ok: true, file: { content: '# README', size: 8, modTime: 1 }, overview: decisionOverview })
    if (u.includes('/project?')) return jsonResponse({ ok: true, project: decisionOverview })
    if (u.includes('/command')) {
      const body = JSON.parse(options.body || '{}')
      commands.push(body)
      return jsonResponse({
        ok: true, mode: 'host', command: body.command,
        result: { id: body.payload && body.payload.id || 'D-003', file: 'decisions/D-003-new.md', updated: true, deleted: true, level: body.payload && body.payload.level, scope: body.payload && body.payload.scope, feature: body.payload && body.payload.feature },
        project: decisionOverview,
      })
    }
    return jsonResponse({ ok: true, result: {}, project: decisionOverview })
  })
  renderer.mount(renderer.React.createElement(client.HostProjectsView, {
    state: { rooms: [] },
    projects: [{ workspacePath: workspace, name: '演示项目', initialized: true, rooms: [] }],
    notify() {},
  }))
  await tick(); await tick(); await tick()

  const decisionTab = renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).includes('(decision)'))[0]
  assert.ok(decisionTab, 'decision tab exists')
  await renderer.click(decisionTab)
  await tick()
  let text = renderer.textOf(renderer.root())
  assert.match(text, /决策规则 · 2 条/)
  assert.match(text, /任务只写开发内容/)
  assert.match(text, /执行力度：严格执行/)
  assert.match(text, /全局规则/)
  assert.match(text, /生效中/)
  assert.match(text, /导出报表限制/)
  assert.match(text, /执行力度：建议/)
  assert.match(text, /针对功能：F-001 · 项目工作区列表可收起/)
  assert.match(text, /提议中/)
  assert.match(text, /任务里不要加真人点击、上传部署等任务项/)
  assert.match(text, /同一账号 1 分钟内最多导出 3 次。/)
  const cards = renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-decision-card'))
  assert.equal(cards.length, 2, 'decisions render as separate info blocks')

  // Edit the feature-scoped rule (newest date sorts first): level, body and
  // feature binding are prefilled and submitted through project.updateDecision.
  const editButtons = () => renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).trim() === '编辑')
  await renderer.click(editButtons()[0])
  await tick()
  text = renderer.textOf(renderer.root())
  assert.match(text, /编辑决策/)
  assert.match(text, /执行力度/)
  assert.match(text, /适用范围/)
  assert.match(text, /关联功能/)
  let selects = renderer.allHosts(n => n.type === 'select')
  const levelSelect = selects.find(s => renderer.textOf(s).includes('严格执行') && renderer.textOf(s).includes('规范'))
  const scopeSelect = selects.find(s => renderer.textOf(s).includes('全局规则') && renderer.textOf(s).includes('特定功能规则'))
  const featureSelect = selects.find(s => renderer.textOf(s).includes('F-001 · 项目工作区列表可收起'))
  assert.ok(levelSelect && scopeSelect && featureSelect, 'decision editor exposes level, scope and feature selectors')
  assert.equal(levelSelect.props.value, 'advisory')
  assert.equal(scopeSelect.props.value, 'feature')
  assert.equal(featureSelect.props.value, 'F-001')
  const bodyArea = renderer.allHosts(n => n.type === 'textarea').find(t => String(t.props.value || '').includes('每分钟最多导出 3 次') || String(t.props.value || '').includes('1 分钟内最多导出 3 次'))
  assert.ok(bodyArea, 'rule body is prefilled (without the H1)')
  renderer.change(levelSelect, 'strict')
  renderer.change(bodyArea, '同一账号 1 分钟内最多导出 5 次。')
  await renderer.click(renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).trim() === '保存决策')[0])
  await tick(); await tick()
  const updateCall = commands.find(c => c.command === 'project.updateDecision')
  assert.ok(updateCall, 'updateDecision command was sent')
  assert.equal(updateCall.payload.id, 'D-002')
  assert.equal(updateCall.payload.file, 'decisions/D-002-export.md')
  assert.equal(updateCall.payload.level, 'strict')
  assert.equal(updateCall.payload.scope, 'feature')
  assert.equal(updateCall.payload.feature, 'F-001')
  assert.equal(updateCall.payload.body, '同一账号 1 分钟内最多导出 5 次。')
  assert.doesNotMatch(renderer.textOf(renderer.root()), /编辑决策/, 'editor closes after saving')

  // Manual delete is exposed on the block and sends project.deleteDecision.
  const deleteButtons = renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).trim() === '删除')
  assert.equal(deleteButtons.length, 2, 'each decision block has a manual delete button')
  await renderer.click(deleteButtons[1])
  await tick(); await tick()
  const deleteCall = commands.find(c => c.command === 'project.deleteDecision')
  assert.ok(deleteCall, 'deleteDecision command was sent')
  assert.equal(deleteCall.payload.id, 'D-001')
  assert.equal(deleteCall.payload.file, 'decisions/D-001-tasks.md')

  // New decision modal exposes the same structured rule fields.
  await renderer.click(renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).includes('新建决策'))[0])
  await tick()
  text = renderer.textOf(renderer.root())
  assert.match(text, /新建决策/)
  assert.match(text, /规则内容/)
  assert.match(text, /AI 可以新增决策，不能删除，也不能主动修改/)
  assert.match(text, /添加决策/)
  await renderer.click(renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).trim() === '取消').at(-1))
  await tick()
})

test('native conversation project tab embeds the full project knowledge block from HostProjectsView (auto-register, init flow, tabs and feature cards)', async () => {
  const ws = 'C:/work/manual-project'
  const feature = {
    id: 'F-001', title: '功能块页面嵌入', status: 'done', version: '1', modules: ['项目'], summary: '对话项目页签复用完整项目知识块。',
    files: ['src/client/projects-host.js'], related: [], supersedes: [], archived: false, supersededBy: [],
    file: 'features/F-001-embed.md', body: '# 功能块页面嵌入', sections: [], description: '复用完整项目知识块。', implementation: '', relatedContent: '', notes: '',
  }
  const overviewUninitialized = {
    initialized: false, workspacePath: ws, manifest: { name: 'manual-project', description: '', stack: [], modules: {} },
    files: [], counts: { files: 0, features: 0, issues: 0, plans: 0, decisions: 0, tasks: 0, docs: 0 },
    items: { features: [], issues: [], plans: [], decisions: [], tasks: [], docs: [] }, summary: '',
  }
  const overviewInitialized = {
    initialized: true, workspacePath: ws, manifest: { name: 'manual-project', description: '手动测试项目', stack: [], modules: {} },
    files: [
      { path: 'README.md', kind: 'doc', size: 20, modTime: 1 },
      { path: 'SUMMARY.md', kind: 'doc', size: 20, modTime: 1 },
      { path: 'project.yaml', kind: 'doc', size: 20, modTime: 1 },
      { path: 'other-root-note.md', kind: 'doc', size: 20, modTime: 1 },
      { path: 'docs/guide.md', kind: 'docs', size: 20, modTime: 1 },
      { path: 'features/F-001-embed.md', kind: 'features', size: 20, modTime: 1 },
    ],
    counts: { files: 6, features: 1, issues: 0, plans: 0, decisions: 0, tasks: 0, docs: 1 },
    items: { features: [feature], issues: [], plans: [], decisions: [], tasks: [], docs: [] },
    summary: '项目摘要正文',
  }
  let projectGets = 0
  let initialized = false
  const commands = []
  const { renderer, client } = loadClient(async (url, options = {}) => {
    const u = String(url)
    if (u.includes('/project/file?')) {
      const q = new URLSearchParams(u.split('?')[1] || '')
      const file = q.get('file')
      if (file === 'README.md') return jsonResponse({ ok: true, file: { path: file, content: '# 项目规则\n\n必须遵守项目规则。' }, overview: initialized ? overviewInitialized : overviewUninitialized })
      if (file === 'SUMMARY.md') return jsonResponse({ ok: true, file: { path: file, content: '# 项目摘要\n\n当前有 1 个功能。' }, overview: initialized ? overviewInitialized : overviewUninitialized })
      if (file === 'docs/guide.md') return jsonResponse({ ok: true, file: { path: file, content: '# 用户手册\n\n这是人写的项目文档。' }, overview: initialized ? overviewInitialized : overviewUninitialized })
      throw new Error('unexpected project file ' + file)
    }
    if (u.includes('/project?')) {
      projectGets++
      if (projectGets === 1) {
        return {
          ok: false, status: 403, headers: { get: () => 'application/json' },
          json: async () => ({ ok: false, error: { code: 'workspace_not_bound', message: '该工作区没有被任何群聊绑定，也不能通过 Crew API 访问' } }),
        }
      }
      return jsonResponse({ ok: true, mode: 'host', project: initialized ? overviewInitialized : overviewUninitialized })
    }
    if (u.includes('/command')) {
      const body = JSON.parse(options.body || '{}')
      commands.push(body)
      if (body.command === 'project.register') return jsonResponse({ ok: true, mode: 'host', command: body.command, result: { created: true, project: { workspacePath: ws, name: 'manual-project' } } })
      if (body.command === 'project.init') {
        initialized = true
        return jsonResponse({ ok: true, mode: 'host', command: body.command, result: { initialized: true }, project: overviewInitialized })
      }
      return jsonResponse({ ok: true, result: {}, project: initialized ? overviewInitialized : overviewUninitialized })
    }
    return jsonResponse({ ok: true })
  })
  const useSessions = selector => selector({ byId: { 'sess-1': { cwd: ws }, 'sess-2': { cwd: 'C:/work/other' } } })
  renderer.mount(renderer.React.createElement(client.CrewConversationProjectView, { sessionId: 'sess-1', useSessions }))
  for (let i = 0; i < 8; i++) await tick()
  let text = renderer.textOf(renderer.root())
  assert.match(text, /项目文档/)
  assert.match(text, /\.project\/ 尚未初始化/)
  assert.equal(commands[0].command, 'project.register', 'an unregistered native workspace is registered before reading/initializing .project')
  assert.equal(commands[0].payload.path, ws)
  assert.ok(renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-project-knowledge')).length > 0, 'the conversation tab embeds the crew-project-knowledge panel')
  assert.equal(renderer.find(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-project-list')), null, 'it does not render the project workspace sidebar')
  const initButton = renderer.find(n => n.type === 'button' && renderer.textOf(n).includes('初始化 .project'))
  assert.ok(initButton, 'missing .project still shows an initialize button')
  await renderer.click(initButton)
  for (let i = 0; i < 12; i++) await tick()
  text = renderer.textOf(renderer.root())
  const initCall = commands.find(c => c.command === 'project.init')
  assert.ok(initCall, 'clicking initialize sends project.init')
  assert.equal(initCall.payload.path, ws)
  assert.match(text, /项目知识|项目文档/)
  assert.match(text, /\(feature\)/)
  assert.match(text, /\(issue\)/)
  assert.match(text, /\(plan\)/)
  assert.match(text, /\(decision\)/)
  assert.match(text, /\(task\)/)
  assert.match(text, /同步摘要/)
  assert.match(text, /这是人写的项目文档。/)
  assert.match(text, /guide\.md/)
  assert.doesNotMatch(text, /必须遵守项目规则。/, 'root README is not shown in the docs tab')
  assert.doesNotMatch(text, /README\.md|SUMMARY\.md|project\.yaml|other-root-note\.md/, 'root metadata and loose root files are excluded from the embedded docs tree')
  assert.doesNotMatch(text, /项目工作区 ·/, 'only the knowledge block is shown, not the project workspace list')
  assert.doesNotMatch(text, /绑定这个工作区的群聊/, 'project header/related-rooms panels are hidden in the conversation tab')
  const featureTab = renderer.allHosts(n => n.type === 'button' && String(n.props.className || '').includes('crew-project-kind-tab') && renderer.textOf(n).includes('(feature)'))[0]
  assert.ok(featureTab, 'feature category tab exists inside the embedded knowledge block')
  await renderer.click(featureTab)
  await tick()
  text = renderer.textOf(renderer.root())
  assert.match(text, /功能块页面嵌入/)
  assert.ok(renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-feature-card')).length >= 1, 'the embedded block renders the feature cards, not a docs-only reader')
  renderer.mount(renderer.React.createElement('div'))
})

test('decision cards cap height at 250px, show a truncated summary, color-code enforcement levels, and expose a full-text detail modal', async () => {
  const stylesSource = readFileSync(join(rootDir, 'src', 'client', 'styles.js'), 'utf8')
  assert.match(stylesSource, /\.crew-decision-card \{[^}]*max-height: 250px[^}]*overflow: hidden/)
  assert.match(stylesSource, /\.crew-decision-card\.level-strict \{[^}]*--crew-decision-accent: #ef8f9b[^}]*--crew-decision-card-bg: #ffe0e3/)
  assert.match(stylesSource, /\.crew-decision-card\.level-standard \{[^}]*--crew-decision-accent: #e8c25b[^}]*--crew-decision-card-bg: #fff1c5/)
  assert.match(stylesSource, /\.crew-decision-card\.level-advisory \{[^}]*--crew-decision-accent: #80b5e8[^}]*--crew-decision-card-bg: #dcefff/)
  assert.match(stylesSource, /\.crew-decision-card \{ [^}]*background: var\(--crew-decision-card-bg\); color: var\(--crew-decision-ink\);/)

  const longTail = '仅详情可见的尾部规则标记'
  const longBody = '任务里不要加真人点击、上传部署等任务项，只写开发内容；测试任务本身不进开发任务。' + '附加规则：'.repeat(70) + longTail
  const overviewWithDecisions = {
    ...overview,
    counts: { ...overview.counts, decisions: 2 },
    files: [
      ...overview.files,
      { path: 'decisions/D-001-strict.md', kind: 'decisions', size: 10, modTime: 1 },
      { path: 'decisions/D-002-advisory.md', kind: 'decisions', size: 10, modTime: 1 },
    ],
    items: {
      ...overview.items,
      decisions: [
        { id: 'D-001', title: '任务只写开发内容', status: 'accepted', level: 'strict', scope: 'global', feature: '', date: '2026-12-25', file: 'decisions/D-001-strict.md', content: longBody },
        { id: 'D-002', title: '导出报表建议', status: 'accepted', level: 'advisory', scope: 'global', feature: '', date: '2026-12-24', file: 'decisions/D-002-advisory.md', content: '尽量在导出前提示用户范围。' },
      ],
    },
  }
  const { renderer, client } = loadClient(async (url) => {
    const u = String(url)
    if (u.includes('/project/file?')) return jsonResponse({ ok: true, file: { content: '# README', size: 8, modTime: 1 }, overview: overviewWithDecisions })
    if (u.includes('/project?')) return jsonResponse({ ok: true, project: overviewWithDecisions })
    return jsonResponse({ ok: true, result: {}, project: overviewWithDecisions })
  })
  renderer.mount(renderer.React.createElement(client.HostProjectsView, {
    state: { rooms: [] },
    projects: [{ workspacePath: workspace, name: '演示项目', initialized: true, rooms: [] }],
    notify() {},
  }))
  await tick(); await tick(); await tick()
  await renderer.click(renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).includes('(decision)'))[0])
  await tick()
  const cards = renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-decision-card'))
  assert.equal(cards.length, 2)
  assert.ok(cards.some(c => String(c.props.className).includes('level-strict')))
  assert.ok(cards.some(c => String(c.props.className).includes('level-advisory')))
  const levelBadges = renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-decision-level'))
  assert.ok(levelBadges.some(n => renderer.textOf(n).includes('严格执行') && String(n.props.className).includes('tone-danger')), 'strict level badge uses the red tone')
  assert.ok(levelBadges.some(n => renderer.textOf(n).includes('建议') && String(n.props.className).includes('tone-brand')), 'advisory level badge uses the blue tone')
  const bodies = renderer.allHosts(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-decision-body'))
  assert.equal(bodies.length, 2)
  const truncated = bodies.map(b => renderer.textOf(b)).find(t => t.startsWith('任务里不要加真人点击'))
  assert.ok(truncated && truncated.endsWith('…'), 'long rule body is truncated in the list block')
  assert.ok(truncated.length < longBody.length, 'preview is shorter than the full rule')
  assert.ok(!renderer.textOf(renderer.root()).includes(longTail), 'list does not render the full unbounded rule body')
  const viewButtons = renderer.allHosts(n => n.type === 'button' && renderer.textOf(n).trim() === '查看')
  assert.equal(viewButtons.length, 2)
  await renderer.click(viewButtons[0])
  await tick()
  const modalText = renderer.textOf(renderer.root())
  assert.match(modalText, /决策详情 · D-001/)
  assert.match(modalText, /任务里不要加真人点击、上传部署等任务项/)
  assert.ok(modalText.includes(longTail), 'detail modal shows the full rule text')
})

test('v1.1.9 project header can rename, edit notes, and organize docs with a default-model preview before apply', async () => {
  const commands = []
  let currentOverview = JSON.parse(JSON.stringify(overview))
  currentOverview.manifest = { ...currentOverview.manifest, templateVersion: 0, notes: '已有项目笔记' }
  currentOverview.templateVersion = 0
  currentOverview.templateLatest = 1
  currentOverview.templateOutdated = true
  let aiCalls = 0
  const notices = []
  const hostResults = []
  const { renderer, client } = loadClient(async (url, options = {}) => {
    const path = String(url)
    if (path.includes('/ai/persona-draft')) {
      return jsonResponse({ ok: true, available: true, reason: '', model: { label: 'Fake / Default', provider: 'fake', model: 'default' } })
    }
    if (path.includes('/project/organize/apply')) {
      currentOverview = { ...currentOverview, templateOutdated: false, templateVersion: 1, templateLatest: 1 }
      currentOverview.manifest = { ...currentOverview.manifest, templateVersion: 1, notes: '已有项目笔记\n\n旧 README 新增原话' }
      return jsonResponse({ ok: true, project: currentOverview, result: { backupDir: '.project/.backup/organize-test', movedLegacyFiles: [], notes: currentOverview.manifest.notes } })
    }
    if (path.includes('/project/organize')) {
      aiCalls += 1
      return jsonResponse({ ok: true, preview: {
        previewId: 'preview-1', workspacePath: workspace, name: '演示项目', model: { label: 'Fake / Default', provider: 'fake', model: 'default' },
        templateVersion: 0, templateLatest: 1, templateOutdated: true,
        notesCurrent: '已有项目笔记', notesAdded: '旧 README 新增原话', notesNext: '已有项目笔记\n\n旧 README 新增原话',
        readmeNext: '# .project 项目知识规范\n\n新模板正文', guides: {}, legacyUserReadmes: [],
      } })
    }
    if (path.includes('/project/file')) return jsonResponse({ ok: true, file: { content: '# README', size: 8, modTime: 1 }, overview: currentOverview })
    if (path.includes('/project?')) return jsonResponse({ ok: true, project: currentOverview })
    if (path.includes('/command')) {
      const body = JSON.parse(options.body || '{}')
      commands.push(body)
      if (body.command === 'project.rename') {
        const name = body.payload.name
        currentOverview = { ...currentOverview, manifest: { ...currentOverview.manifest, name } }
        return jsonResponse({ ok: true, state: { projects: [{ workspacePath: workspace, name }] }, result: { project: { name } }, project: currentOverview })
      }
      if (body.command === 'project.setNotes') {
        const notes = body.payload.notes
        currentOverview = { ...currentOverview, manifest: { ...currentOverview.manifest, notes } }
        return jsonResponse({ ok: true, result: { notes }, project: currentOverview })
      }
       return jsonResponse({ ok: true, result: {}, project: currentOverview })
    }
    return jsonResponse({ ok: true })
  })
  renderer.mount(renderer.React.createElement(client.HostProjectsView, {
    state: { rooms: [] },
    projects: [{ workspacePath: workspace, name: '演示项目', initialized: true, rooms: [] }],
    notify: (msg, tone) => notices.push({ msg, tone }),
    onHostResult: res => hostResults.push(res),
  }))
  await tick(); await tick(); await tick()
  let text = renderer.textOf(renderer.root())
  assert.match(text, /重命名/)
  assert.match(text, /编辑笔记/)
  assert.match(text, /整理文档/)
  assert.match(text, /模板 v0 → v1/)
  assert.match(text, /已有项目笔记/)
  assert.equal(renderer.button('整理文档').props.disabled, false)

  // Rename: project page action updates state via Host result and reloads overview.
  await renderer.click(renderer.button('重命名'))
  let input = renderer.input('项目名称')
  renderer.change(input, '改名后的项目')
  await renderer.click(renderer.button('保存名称'))
  await tick(); await tick()
  assert.ok(commands.some(c => c.command === 'project.rename' && c.payload.path === workspace && c.payload.name === '改名后的项目'))
  assert.equal(hostResults.length, 1)
  assert.match(renderer.textOf(renderer.root()), /改名后的项目/)

  // Notes: persisted through project.setNotes and reflected in the header.
  await renderer.click(renderer.button('编辑笔记'))
  let textarea = renderer.input('项目笔记')
  renderer.change(textarea, '修改后的项目笔记原文')
  await renderer.click(renderer.button('保存笔记'))
  await tick(); await tick()
  assert.ok(commands.some(c => c.command === 'project.setNotes' && c.payload.notes === '修改后的项目笔记原文'))
  assert.match(renderer.textOf(renderer.root()), /修改后的项目笔记原文/)

  // Organize: preview modal requires confirmation, then apply posts the previewId.
  await renderer.click(renderer.button('整理文档'))
  await tick(); await tick()
  assert.equal(aiCalls, 1)
  text = renderer.textOf(renderer.root())
  assert.match(text, /将移入项目笔记（原话保留）/)
  assert.match(text, /旧 README 新增原话/)
  assert.match(text, /确认整理/)
  const applyBtn = renderer.button('确认整理')
  await renderer.click(applyBtn)
  await tick(); await tick(); await tick()
  assert.ok(notices.some(n => /项目文档已整理/.test(n.msg) && /backup/.test(n.msg)))
  assert.match(renderer.textOf(renderer.root()), /模板 v1/)
  assert.ok(renderer.textOf(renderer.root()).includes('旧 README 新增原话'))
})
