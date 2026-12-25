// Runtime UI regression for room chat controls: mention picking in the input,
// collapsible right panel, and permission labels + risk confirmation.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { createMiniRenderer } from './support/mini-react.mjs'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const bundlePath = join(rootDir, 'lib', 'client.js')

function loadClient() {
  const renderer = createMiniRenderer()
  let definition = null
  renderer.fakeWindow.__ModuleLoader__ = { load(def) { definition = def } }
  renderer.fakeWindow.location = { reload() {} }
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
  const code = readFileSync(bundlePath, 'utf8').replace(
    /\nreturn module\.exports;\}\}\);?\s*$/,
    '\nreturn { applyLiveCatalog, ChatRoom, RoomsView, RoomSettingsPanel, permissionPresetLabel, permissionRiskCopy, mentionTokenAt, buildMentionCandidates, App, crewSidebarBusyRoomIds, __crewHandoff: { get() { return { room: crewPendingRoomOpen, project: crewPendingProjectOpen, newRoom: crewPendingNewRoom }; }, set(room, project, newRoom) { crewPendingRoomOpen = room; crewPendingProjectOpen = project; crewPendingNewRoom = newRoom; } } };}});',
  )
  vm.runInContext(code, sandbox, { filename: 'client.rooms.test.bundle.js' })
  assert.ok(definition, 'bundle did not register')
  const client = definition.factory(name => {
    if (name === 'react') return renderer.React
    if (name === 'react-dom') return {}
    throw new Error(`unexpected client require: ${name}`)
  })
  return { renderer, client }
}

const room = {
  id: 'room-1', name: '测试群', topic: '群聊测试', rules: '', workspacePath: 'C:/demo', projectId: 'p',
  members: [{ employeeId: 'emp-1', role: '前端' }], displayMode: 'standard', autoHandoff: false,
  handoffLimit: 6, hitlTimeoutSec: 120, permissionPreset: '',
}
const employee = {
  id: 'emp-1', name: '甲', title: '前端', avatar: '', color: '#123456',
  model: { provider: 'p', model: 'm' }, memory: '', memoryCapacity: 4000, skills: [], skillTags: [],
}
function seedCatalog(client) {
  client.applyLiveCatalog({
    source: 'dsh', agents: true,
    groups: [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M' }] }],
    permissions: {
      defaultPreset: 'workspace-write',
      options: [
        { value: 'read-only', name: 'Read Only', description: 'Read only' },
        { value: 'workspace-write', name: 'Workspace Write', description: 'Workspace write' },
        { value: 'danger-full-access', name: 'Full access', description: 'Full access' },
      ],
    },
  })
}

test('chat input supports direct @ mention and inserts the employee nickname, not id', async () => {
  const { renderer, client } = loadClient()
  seedCatalog(client)
  const sent = []
  renderer.mount(renderer.React.createElement(client.ChatRoom, {
    room, employees: [employee], messages: [], onSend: async (rid, text) => { sent.push([rid, text]); return true },
    onNewTask() {}, onEditTask() {}, onCancel() {}, onOpenTrace() {}, pendingRequests: [], onAnswerHitl() {},
    executionMode: 'demo', scriptedReplies: true, sideCollapsed: false, onToggleSide() {}, onOpenSettings() {},
  }))
  const textarea = () => renderer.find(n => n.type === 'textarea' && n.props['aria-label'] === '群聊消息输入框')
  assert.equal(client.mentionTokenAt('你好 @甲', 5).query, '甲')
  assert.equal(client.mentionTokenAt('没有点名', 4), null)

  renderer.change(textarea(), '请 @')
  let options = renderer.allHosts(n => n.props && n.props.role === 'option')
  assert.equal(options.length, 2, 'typing @ opens @all and available employee candidates')
  assert.ok(options.some(n => renderer.textOf(n).includes('@甲')))
  await renderer.click(options.find(n => renderer.textOf(n).includes('@甲')))
  await new Promise(resolve => setTimeout(resolve, 0))
  renderer.rerender()
  assert.equal(textarea().props.value, '请 @甲 ')
  assert.equal(textarea().props.value.includes('emp-1'), false, 'input shows nickname, not employee id')
  assert.equal(renderer.allHosts(n => n.props && n.props.role === 'option').length, 0, 'menu closes after picking')

  // Keyboard selection: Enter picks the highlighted candidate instead of sending.
  renderer.change(textarea(), 'hello @')
  options = renderer.allHosts(n => n.props && n.props.role === 'option')
  assert.ok(options.length >= 2)
  renderer.keyDown(textarea(), 'Enter')
  await new Promise(resolve => setTimeout(resolve, 0))
  renderer.rerender()
  assert.equal(sent.length, 0, 'enter on an open mention menu does not send')
  assert.match(textarea().props.value, /@(甲|all) $/)

  // Clicking the quick mention chip also inserts a nickname.
  renderer.change(textarea(), '')
  const chip = renderer.find(n => n.type === 'button' && String(n.props.className || '').includes('crew-mention-chip') && renderer.textOf(n) === '@甲')
  await renderer.click(chip)
  renderer.rerender()
  assert.equal(textarea().props.value, '@甲 ')
})

test('chat right sidebar collapses and reopens from settings; top-right status tag is removed', async () => {
  const source = readFileSync(join(rootDir, 'src', 'client', 'index.js'), 'utf8')
  assert.doesNotMatch(source, /真实员工 · DSH Agent/, 'the old top-right execution tag is removed')
  assert.doesNotMatch(source, /crew-mode-pill/, 'the old top-right pill is removed')
  const { renderer, client } = loadClient()
  seedCatalog(client)
  const state = { rooms: [room], employees: [employee], messages: [], tasks: [], activeRoomId: 'room-1' }
  renderer.mount(renderer.React.createElement(client.RoomsView, {
    state, projects: [], notify() {}, onSelectRoom() {}, onCreateRoom() {}, onSendMessage: async () => true,
    onSaveTask: async () => true, onDeleteTask() {}, onSaveRoom: async () => true, onCancelRoom() {}, canCancel: false,
    onOpenTrace() {}, pendingRequests: [], onAnswerHitl() {}, executionMode: 'demo', scriptedReplies: true,
  }))
  assert.ok(renderer.find(n => n.props && n.props.className === 'crew-infopanel'))
  await renderer.click(renderer.find(n => n.type === 'button' && n.props['aria-label'] === '收起右侧边栏'))
  assert.equal(renderer.find(n => n.props && n.props.className === 'crew-infopanel'), null, 'collapsed panel is not rendered')
  assert.ok(renderer.find(n => n.type === 'button' && n.props['aria-label'] === '展开右侧边栏'))
  await renderer.click(renderer.find(n => n.type === 'button' && n.props['aria-label'] === '展开右侧边栏'))
  assert.ok(renderer.find(n => n.props && n.props.className === 'crew-infopanel'), 'panel reopens')
  await renderer.click(renderer.find(n => n.type === 'button' && n.props['aria-label'] === '群聊设置'))
  const activeTab = renderer.find(n => n.type === 'button' && String(n.props.className || '').includes('crew-infotab') && String(n.props.className).includes('active'))
  assert.ok(activeTab && renderer.textOf(activeTab).includes('设置'))
})

test('room permission settings use native Chinese labels and full-access risk confirmation', async () => {
  const { renderer, client } = loadClient()
  seedCatalog(client)
  assert.equal(client.permissionPresetLabel('read-only', 'Read Only'), '仅可查看')
  assert.equal(client.permissionPresetLabel('workspace-write', 'Workspace Write'), '工作区内修改')
  assert.equal(client.permissionPresetLabel('danger-full-access', 'Full access'), '完全权限')
  assert.equal(client.permissionRiskCopy('danger-full-access').title, '确认启用完全权限？')
  const saved = []
  renderer.mount(renderer.React.createElement(client.RoomSettingsPanel, {
    room, employees: [employee], projects: [], notify() {},
    onSaveRoom: async (id, patch) => { saved.push({ id, patch }); return true },
  }))
  const select = () => renderer.find(n => n.type === 'select' && n.props['aria-label'] === '权限预设（DSH 原生）')
  const optionText = () => select().children.map(child => renderer.textOf(child)).join('\n')
  assert.match(optionText(), /仅可查看/)
  assert.match(optionText(), /工作区内修改/)
  assert.match(optionText(), /完全权限/)
  assert.doesNotMatch(optionText(), /danger-full-access —/)

  renderer.change(select(), 'danger-full-access')
  let text = renderer.textOf(renderer.root())
  assert.match(text, /确认启用完全权限？/)
  assert.match(text, /我已了解风险，并愿意继续/)
  const confirm = () => renderer.button('启用完全权限')
  assert.equal(confirm().props.disabled, true, 'confirmation requires acknowledging the risk first')
  const ack = renderer.find(n => n.type === 'input' && n.props['aria-label'] === '我已了解风险，并愿意继续')
  ack.props.onChange({ target: { checked: true }, currentTarget: ack })
  renderer.rerender()
  assert.equal(confirm().props.disabled, false)
  await renderer.click(confirm())
  assert.equal(select().props.value, 'danger-full-access')
  await renderer.click(renderer.button('保存设置'))
  assert.equal(saved.at(-1).patch.permissionPreset, 'danger-full-access')
})

test('new-room composeRequest is one-shot and does not replay when RoomsView remounts', async () => {
  const { renderer, client } = loadClient()
  seedCatalog(client)
  const R = renderer.React
  const state = { rooms: [room], employees: [employee], messages: [], tasks: [], activeRoomId: 'room-1' }
  let latest = { path: 'C:/demo', seq: 1 }
  let consumed = 0
  function Harness() {
    const [req, setReq] = R.useState(latest)
    latest = req
    return R.createElement(client.RoomsView, {
      state,
      projects: [{ id: 'p', projectId: 'p', name: '演示项目', path: 'C:/demo', workspacePath: 'C:/demo' }],
      notify() {}, onSelectRoom() {}, onCreateRoom() {}, onSendMessage: async () => true,
      onSaveTask: async () => true, onDeleteTask() {}, onSaveRoom: async () => true,
      onCancelRoom() {}, canCancel: false, composeRequest: req,
      onComposeConsumed: () => { consumed += 1; setReq(null) },
    })
  }
  const hasNewRoomDialog = () => renderer.allHosts(n => n.props && String(n.props.className || '').includes('crew-modal-title') && /新建群聊/.test(renderer.textOf(n))).length > 0
  renderer.mount(R.createElement(Harness))
  await new Promise(r => setTimeout(r, 0))
  assert.equal(hasNewRoomDialog(), true, 'new-room request opens the dialog once')
  assert.equal(consumed, 1, 'request is consumed immediately after opening')
  // Simulate leaving the Crew rooms view (e.g. viewing a project) and coming
  // back via a sidebar room click: the old compose request must not pop again.
  renderer.mount(R.createElement(Harness))
  await new Promise(r => setTimeout(r, 0))
  assert.equal(hasNewRoomDialog(), false, 'remounting RoomsView does not replay a stale new-room request')
})

test('sidebar handoff markers are cleared on delivery and compose requests are consumed once', () => {
  const index = readFileSync(join(rootDir, 'src', 'client', 'index.js'), 'utf8')
  assert.match(index, /const clearPendingSidebarRequests = \(\) => \{[\s\S]*crewPendingRoomOpen = null;[\s\S]*crewPendingProjectOpen = null;[\s\S]*crewPendingNewRoom = null;[\s\S]*\}/)
  for (const [pending, marker] of [['pendingRoom', 'crewPendingRoomOpen'], ['pendingProject', 'crewPendingProjectOpen'], ['pendingNewRoom', 'crewPendingNewRoom']]) {
    assert.match(index, new RegExp(`const ${pending} = ${marker};`), `${marker} must be captured before the shared marker set is cleared for mount-time consumption`)
  }
  assert.equal((index.match(/clearPendingSidebarRequests\(\);/g) || []).length >= 4, true, 'all three live handlers and mount consumption clear the shared marker set')
  assert.match(index, /onComposeConsumed: \(\) => setComposeRequest\(null\)/, 'RoomsView receives the one-shot consumer')
  const rooms = readFileSync(join(rootDir, 'src', 'client', 'rooms.js'), 'utf8')
  assert.match(rooms, /if \(typeof onComposeConsumed === 'function'\) onComposeConsumed\(\)/)
})

test('sidebar group-chat rows show a circular loading indicator while any member turn is active', () => {
  const { client } = loadClient()
  const ids = client.crewSidebarBusyRoomIds([
    { roomId: 'room-1', employeeId: 'emp-1', status: 'running' },
    { roomId: 'room-2', employeeId: 'emp-2', status: 'queued' },
    { roomId: 'room-1', employeeId: 'emp-3', status: 'running' },
    { employeeId: 'emp-4' },
  ])
  assert.deepEqual([...ids].sort(), ['room-1', 'room-2'], 'only rooms with active turns are marked busy')
  assert.equal(client.crewSidebarBusyRoomIds([]).size, 0)
  assert.equal(client.crewSidebarBusyRoomIds(null).size, 0)

  const sidebar = readFileSync(join(rootDir, 'src', 'client', 'sidebar.js'), 'utf8')
  const index = readFileSync(join(rootDir, 'src', 'client', 'index.js'), 'utf8')
  assert.match(sidebar, /\.crew-ws-room-loading \{[^}]*border-radius: 50%[^}]*animation: crew-ws-spin/)
  assert.match(sidebar, /@keyframes crew-ws-spin/)
  assert.match(sidebar, /loading\.className = 'crew-ws-room-loading'/)
  assert.match(sidebar, /data-crew-room-loading/)
  assert.match(sidebar, /aria-label', '成员正在思考和执行'/)
  assert.match(sidebar, /activeTurns: Array\.isArray\(stateResult\.data && stateResult\.data\.activeTurns\)/)
  assert.match(sidebar, /window\.addEventListener\('crew-state-changed', onCrewStateChanged\)/)
  assert.match(sidebar, /busy: \[\.\.\.busyRoomIds\]\.sort\(\)/)
  assert.match(index, /window\.dispatchEvent\(new CustomEvent\('crew-state-changed'\)\)/, 'host state updates refresh the sidebar loading indicator')
})

test('a live sidebar event invalidates older pending room/project/new-room markers so a remount cannot replay them', async () => {
  const { renderer, client } = loadClient()
  const R = renderer.React
  assert.ok(client.App && client.__crewHandoff, 'App and handoff state are exposed to this regression test')
  try {
    renderer.mount(R.createElement(client.App, { mode: 'demo' }))
    await new Promise(resolve => setTimeout(resolve, 0))
    // Old unhandled markers of all three request types are pending...
    client.__crewHandoff.set('room-old', 'C:/old-project', 'C:/old-new-room')
    // ...then a new live room-open event is handled by the mounted panel.
    renderer.fakeWindow.dispatchEvent({ type: 'crew-open-room', detail: { roomId: 'room-new' } })
    await new Promise(resolve => setTimeout(resolve, 0))
    // Cross-realm vm objects have a different Object prototype; compare as JSON.
    assert.equal(JSON.stringify(client.__crewHandoff.get()), JSON.stringify({ room: null, project: null, newRoom: null }), 'handling any live event clears every older marker')
    // Remounting must not open the old new-room dialog or replay the old project/room.
    renderer.mount(R.createElement(client.App, { mode: 'demo' }))
    await new Promise(resolve => setTimeout(resolve, 0))
    const text = renderer.textOf(renderer.root())
    assert.doesNotMatch(text, /按任务临时拉起一个小组成员/, 'remount does not replay stale new-room dialog')
    assert.equal(JSON.stringify(client.__crewHandoff.get()), JSON.stringify({ room: null, project: null, newRoom: null }))
  } finally {
    renderer.mount(R.createElement('div'))
  }
})
