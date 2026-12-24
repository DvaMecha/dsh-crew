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
  const hook = '\nreturn { HostProjectsView, buildPlanTopology, projectIssueStatusLabel };}});'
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
