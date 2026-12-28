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
    '\nreturn { applyLiveCatalog, ChatRoom, RoomsView, RoomSettingsPanel, permissionPresetLabel, permissionRiskCopy, mentionTokenAt, buildMentionCandidates, App, crewSidebarBusyRoomIds, activeRoomProjectPath, activeRoomProjectFocus, handoffLimitOf, __crewHandoff: { get() { return { room: crewPendingRoomOpen, project: crewPendingProjectOpen, newRoom: crewPendingNewRoom }; }, set(room, project, newRoom) { crewPendingRoomOpen = room; crewPendingProjectOpen = project; crewPendingNewRoom = newRoom; } } };}});',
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

test('room summary model settings preserve and save the selected reasoning effort', async () => {
  const { renderer, client } = loadClient()
  const permissions = {
    defaultPreset: 'workspace-write',
    options: [{ value: 'workspace-write', name: 'Workspace Write', description: 'Workspace write' }],
  }
  client.applyLiveCatalog({
    source: 'dsh', agents: true, permissions,
    groups: [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M', reasoning: { efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }] } }] }],
  })
  const saved = []
  renderer.mount(renderer.React.createElement(client.RoomSettingsPanel, {
    room: { ...room, summaryModel: null }, employees: [employee], projects: [], notify() {},
    onSaveRoom: async (id, patch) => { saved.push({ id, patch }); return true },
  }))
  const modelSelect = () => renderer.find(n => n.type === 'select' && n.props['aria-label'] === '群聊总结模型')
  renderer.change(modelSelect(), 'p\u001fm')
  const effortSelect = () => renderer.find(n => n.type === 'select' && n.props['aria-label'] === '群聊总结推理强度')
  assert.ok(effortSelect(), 'reasoning effort selector appears for a fixed summary model with efforts')
  renderer.change(effortSelect(), 'high')
  await renderer.click(renderer.button('保存设置'))
  assert.equal(saved.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(saved[0].patch.summaryModel)), { provider: 'p', model: 'm', reasoningEffort: 'high' })

  // Switching to another fixed model clears the previous effort instead of
  // carrying an unsupported value into the save payload.
  client.applyLiveCatalog({
    source: 'dsh', agents: true, permissions,
    groups: [{ id: 'p', name: 'P', models: [
      { id: 'm', name: 'M', reasoning: { efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }] } },
      { id: 'n', name: 'N' },
    ] }],
  })
  renderer.mount(renderer.React.createElement(client.RoomSettingsPanel, {
    room: { ...room, summaryModel: { provider: 'p', model: 'm', reasoningEffort: 'high' } }, employees: [employee], projects: [], notify() {},
    onSaveRoom: async (id, patch) => { saved.push({ id, patch }); return true },
  }))
  assert.equal(effortSelect().props.value, 'high')
  renderer.change(modelSelect(), 'p\u001fn')
  assert.equal(effortSelect(), null, 'effort selector is hidden for a model without efforts')
  await renderer.click(renderer.button('保存设置'))
  assert.deepEqual(JSON.parse(JSON.stringify(saved.at(-1).patch.summaryModel)), { provider: 'p', model: 'n' })
})

test('room settings expose the employee session threshold as a percentage, not fixed tokens', async () => {
  const { renderer, client } = loadClient()
  seedCatalog(client)
  const saved = []
  renderer.mount(renderer.React.createElement(client.RoomSettingsPanel, {
    room: { ...room, sessionTokenPercent: 65 }, employees: [employee], projects: [], notify() {},
    onSaveRoom: async (id, patch) => { saved.push({ id, patch }); return true },
  }))
  const input = renderer.input('员工会话换新阈值（百分比）')
  assert.ok(input)
  assert.equal(input.props.value, 65)
  assert.equal(renderer.allHosts(n => n.props && /换新阈值（tokens）/.test(String(n.props['aria-label'] || ''))).length, 0)
  renderer.change(input, '75')
  await renderer.click(renderer.button('保存设置'))
  assert.equal(saved.length, 1)
  assert.equal(saved[0].patch.sessionTokenPercent, 75)
  assert.equal(Object.prototype.hasOwnProperty.call(saved[0].patch, 'sessionTokenLimit'), false)
  const text = renderer.textOf(renderer.root())
  assert.match(text, /阈值 = 模型上下文长度 × 百分比/)
  assert.match(text, /不同模型分别按自己的长度计算/)
})

test('member rail exposes one-click session rescue and wires it to the room handler', async () => {
  const { renderer, client } = loadClient()
  seedCatalog(client)
  const calls = []
  const state = { rooms: [room], employees: [employee], messages: [], tasks: [], activeRoomId: 'room-1' }
  renderer.mount(renderer.React.createElement(client.RoomsView, {
    state, projects: [], notify() {}, onSelectRoom() {}, onCreateRoom() {}, onSendMessage: async () => true,
    onSaveTask: async () => true, onDeleteTask() {}, onSaveRoom: async () => true, onCancelRoom() {}, canCancel: false,
    onOpenTrace() {}, pendingRequests: [], onAnswerHitl() {}, executionMode: 'demo', scriptedReplies: true,
    onRescueEmployee: (roomId, emp) => calls.push([roomId, emp.id]),
  }))
  const button = renderer.find(n => n.type === 'button' && n.props['aria-label'] === '换新「甲」的会话')
  assert.ok(button, 'member rail has a rescue button')
  await renderer.click(button)
  assert.deepEqual(calls, [['room-1', 'emp-1']])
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

test('switching to the Projects view focuses the workspace of the currently selected group chat', () => {
  const { client } = loadClient()
  const state = {
    activeRoomId: 'room-b',
    rooms: [
      { id: 'room-a', workspacePath: 'C:/work/a' },
      { id: 'room-b', workspacePath: ' C:/work/b ' },
      { id: 'room-c', workspacePath: '' },
    ],
  }
  assert.equal(client.activeRoomProjectPath(state), 'C:/work/b')
  const focus = client.activeRoomProjectFocus(state, { path: 'C:/work/a', seq: 4 })
  assert.equal(focus.path, 'C:/work/b')
  assert.equal(focus.seq, 5)
  assert.equal(client.activeRoomProjectFocus({ activeRoomId: 'room-c', rooms: state.rooms }, { path: 'C:/work/a', seq: 4 }), null)
  assert.equal(client.activeRoomProjectFocus({ activeRoomId: 'missing', rooms: state.rooms }, { path: 'C:/work/a', seq: 4 }), null)
  assert.equal(client.activeRoomProjectPath(null), '')

  const index = readFileSync(join(rootDir, 'src', 'client', 'index.js'), 'utf8')
  assert.match(index, /if \(view === 'projects'\) \{[\s\S]{0,260}activeRoomProjectFocus\(state, prev\) \|\| prev/, 'entering Projects updates the focus to the active room workspace')
  assert.match(index, /initialState && initialState\.activeView === 'projects' \? activeRoomProjectFocus\(initialState, null\)/, 'boot on the Projects view also matches the active group chat')
  const host = readFileSync(join(rootDir, 'src', 'client', 'projects-host.js'), 'utf8')
  assert.match(host, /if \(!embedded && focusPath && focusSeq\) \{[\s\S]{0,120}selectProject\(focusPath\)/)
})

test('chat handoff settings expose a default-6 count limit with count-once multiple mentions (no depth/visited caps)', () => {
  const { client } = loadClient()
  assert.equal(client.handoffLimitOf({}), 6, 'default handoff limit is 6')
  assert.equal(client.handoffLimitOf({ handoffLimit: 3 }), 3)
  assert.equal(client.handoffLimitOf({ handoffLimit: 99 }), 6)
  const source = readFileSync(join(rootDir, 'src', 'client', 'rooms.js'), 'utf8')
  assert.match(source, /'自动接棒上限（次）'/)
  assert.match(source, /人工回复一次后，AI 之间最多互相接棒/)
  assert.match(source, /一次回复 @ 多位同事只算 1 次/)
  assert.match(source, /`自动接棒 · \$\{handoffLimitOf\(room\)\} 次`/)
  assert.doesNotMatch(source, /深度上限 4 次|同一同事同一链路只接一次|自动接棒上限（轮）/)
})

test('detailed chat shows a scrollable live thinking/tool log; completed replies collapse reasoning and keep only the result visible', async () => {
  const { renderer, client } = loadClient()
  seedCatalog(client)
  const props = {
    employees: [employee], onSend: async () => true, onNewTask() {}, onEditTask() {}, onCancel() {}, onOpenTrace() {},
    pendingRequests: [], onAnswerHitl() {}, executionMode: 'demo', scriptedReplies: true, sideCollapsed: false,
    onToggleSide() {}, onOpenSettings() {},
  }
  const liveStatus = {
    id: 'st-1', roomId: 'room-1', type: 'status', senderId: 'emp-1', statusKind: 'thinking', minRank: 1, time: Date.now(),
    liveLog: [
      { kind: 'reasoning', text: '先读项目规则，再决定是否调用工具。' },
      { kind: 'text', text: '正在组织回复…' },
      { kind: 'tool', name: 'crew_list_project', detail: 'path=C:/demo', callId: 'c1', done: false },
    ],
  }
  renderer.mount(renderer.React.createElement(client.ChatRoom, {
    ...props, room: { ...room, displayMode: 'detailed' }, messages: [liveStatus],
  }))
  await new Promise(resolve => setTimeout(resolve, 0))
  let text = renderer.textOf(renderer.root())
  const log = renderer.find(n => n.props && n.props.role === 'log')
  assert.ok(log, 'detailed mode renders a live log region')
  assert.match(String(log.props.className), /crew-live-log/)
  const logText = renderer.textOf(log)
  assert.match(logText, /先读项目规则，再决定是否调用工具。/, 'reasoning deltas are visible while thinking')
  assert.match(logText, /正在组织回复…/, 'streaming reply text is visible')
  assert.match(logText, /crew_list_project/, 'tool call is logged in order')
  assert.match(logText, /path=C:\/demo/)
  assert.match(logText, /调用中/)
  assert.match(text, /正在调用工具 crew_list_project…/)
  const styles = readFileSync(join(rootDir, 'src', 'client', 'styles.js'), 'utf8')
  assert.match(styles, /\.crew-live-log \{[^}]*max-height: 210px;[^}]*overflow-y: auto/)
  assert.match(styles, /\.crew-live-log-item\.tool\.done svg[^{]*\{[^}]*state-success-primary/)
  assert.match(styles, /\.crew-msg-thinking > summary \{[^}]*cursor: pointer/)

  const doneStatus = {
    ...liveStatus,
    liveLog: [
      { kind: 'reasoning', text: '思考完成。' },
      { kind: 'tool', name: 'crew_list_project', detail: 'path=C:/demo', callId: 'c1', done: true },
    ],
  }
  renderer.mount(renderer.React.createElement(client.ChatRoom, {
    ...props, room: { ...room, displayMode: 'detailed' }, messages: [doneStatus],
  }))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.match(renderer.textOf(renderer.root()), /已完成/)

  const finalMsg = {
    id: 'msg-1', roomId: 'room-1', type: 'assistant', senderId: 'emp-1', content: '这是最终结果。', time: Date.now(), minRank: 0,
    trace: { reasoning: '完整思考：先核对规则，再执行。', tools: [{ name: 'crew_list_project', argsPreview: 'path=C:/demo' }] },
  }
  renderer.mount(renderer.React.createElement(client.ChatRoom, {
    ...props, room: { ...room, displayMode: 'detailed' }, messages: [finalMsg],
  }))
  await new Promise(resolve => setTimeout(resolve, 0))
  const details = renderer.find(n => n.type === 'details' && String(n.props && n.props.className || '').includes('crew-msg-thinking'))
  assert.ok(details, 'completed reply includes collapsible thinking')
  assert.notEqual(details.props.open, true, 'thinking is collapsed by default')
  const detailsText = renderer.textOf(details)
  assert.match(detailsText, /思考过程/)
  assert.match(detailsText, /完整思考：先核对规则，再执行。/)
  const bubble = renderer.find(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-bubble'))
  assert.equal(renderer.textOf(bubble), '这是最终结果。', 'result content remains visible')

  renderer.mount(renderer.React.createElement(client.ChatRoom, {
    ...props, room: { ...room, displayMode: 'standard' }, messages: [liveStatus],
  }))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(renderer.find(n => n.props && n.props.role === 'log'), null, 'standard mode stays compact')
  assert.ok(renderer.find(n => n.props && String(n.props.className || '').split(/\s+/).includes('crew-status')))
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

test('chat keeps the reader scroll position during live updates and follows again only at the bottom or after sending', async () => {
  const { renderer, client } = loadClient()
  seedCatalog(client)
  const R = renderer.React
  const sent = []
  const status = {
    id: 'st-live', roomId: 'room-1', type: 'status', senderId: 'emp-1', statusKind: 'thinking', minRank: 1, time: Date.now(),
    liveLog: [{ kind: 'reasoning', text: '第一步：读取项目规则。' }],
  }
  let push
  function Harness() {
    const [messages, setMessages] = R.useState([status])
    push = setMessages
    return R.createElement(client.ChatRoom, {
      room: { ...room, displayMode: 'detailed' }, employees: [employee], messages,
      onSend: async (roomId, text) => { sent.push([roomId, text]); return true },
      onNewTask() {}, onEditTask() {}, onCancel() {}, onOpenTrace() {}, pendingRequests: [], onAnswerHitl() {},
      executionMode: 'demo', scriptedReplies: true, sideCollapsed: false, onToggleSide() {}, onOpenSettings() {},
    })
  }
  renderer.mount(R.createElement(Harness))
  const box = () => renderer.find(n => String(n.props.className || '').split(/\s+/).includes('crew-messages'))
  let el = box()
  assert.ok(el && typeof el.props.onScroll === 'function', 'the message list tracks user scrolling')
  el.scrollHeight = 1200
  el.clientHeight = 300
  el.scrollTop = 900
  renderer.rerender()
  assert.equal(el.scrollTop, 900)

  // The user scrolls up to read an older answer; new thinking deltas must not
  // force the message list back to the bottom.
  el.scrollTop = 200
  el.props.onScroll({ currentTarget: el })
  push(prev => [{ ...prev[0], liveLog: [...prev[0].liveLog, { kind: 'reasoning', text: '第二步：正在检查旧回答。' }] }])
  el = box()
  assert.equal(el.scrollTop, 200, 'live updates preserve the scrolled-up position')

  // Returning to the bottom re-enables follow mode.
  el.scrollTop = 900
  el.props.onScroll({ currentTarget: el })
  push(prev => [{ ...prev[0], liveLog: [...prev[0].liveLog, { kind: 'reasoning', text: '第三步：继续处理。' }] }])
  el = box()
  assert.equal(el.scrollTop, 1200, 'at the bottom, live updates follow the latest content')

  // Sending a message explicitly opts back into following; after the new
  // message reaches the list it jumps to the latest content.
  el.scrollTop = 300
  el.props.onScroll({ currentTarget: el })
  const textarea = () => renderer.find(n => n.type === 'textarea' && n.props['aria-label'] === '群聊消息输入框')
  renderer.change(textarea(), '请继续')
  await renderer.click(renderer.find(n => n.type === 'button' && String(n.props.className || '').includes('crew-send')))
  assert.deepEqual(sent, [['room-1', '请继续']])
  push(prev => [...prev, { id: 'msg-user-new', roomId: 'room-1', type: 'user', content: '请继续', minRank: 0, time: Date.now() }])
  el = box()
  assert.equal(el.scrollTop, 1200, 'after sending, new messages scroll to the bottom again')
})

test('chat message rows support quote, like, mark-problem and branch actions wired to Host commands', async () => {
  const { renderer, client } = loadClient()
  seedCatalog(client)
  const R = renderer.React
  const assistantMsg = {
    id: 'msg-answer', roomId: 'room-1', type: 'assistant', senderId: 'emp-1', content: '这是需要引用的旧回答。', minRank: 0, time: 1234567890,
  }
  const userMsg = { id: 'msg-user', roomId: 'room-1', type: 'user', content: '最初的问题', minRank: 0, time: 1234567800 }
  const feedbackCalls = []
  const branchCalls = []
  const sent = []
  let push
  function view(messages, extra = {}) {
    return R.createElement(client.ChatRoom, {
      room, employees: [employee], messages,
      onSend: async (roomId, text) => { sent.push([roomId, text]); return true },
      onNewTask() {}, onEditTask() {}, onCancel() {}, onOpenTrace() {}, pendingRequests: [], onAnswerHitl() {},
      executionMode: 'demo', scriptedReplies: true, sideCollapsed: false, onToggleSide() {}, onOpenSettings() {},
      onFeedback: (roomId, target, feedback) => {
        feedbackCalls.push([roomId, target.id, feedback])
        push(prev => prev.map(m => {
          if (m.id !== target.id) return m
          if (feedback) return { ...m, feedback }
          const { feedback: _discard, ...rest } = m
          return rest
        }))
      },
      onBranch: (roomId, target) => { branchCalls.push([roomId, target.id]) },
      ...extra,
    })
  }
  function Harness() {
    const [messages, setMessages] = R.useState([assistantMsg])
    push = setMessages
    return view(messages)
  }
  renderer.mount(R.createElement(Harness))
  const action = label => renderer.find(n => n.type === 'button'
    && String(n.props.className || '').split(/\s+/).includes('crew-msg-action') && renderer.textOf(n) === label)
  await renderer.click(action('点赞'))
  assert.deepEqual(feedbackCalls.at(-1), ['room-1', 'msg-answer', 'up'])
  assert.ok(action('已赞'), 'liked state is reflected on the button')
  await renderer.click(action('已赞'))
  assert.deepEqual(feedbackCalls.at(-1), ['room-1', 'msg-answer', null])
  assert.equal((await action('点赞').props['aria-pressed']), false)
  await renderer.click(action('有问题'))
  assert.deepEqual(feedbackCalls.at(-1), ['room-1', 'msg-answer', 'down'])
  assert.ok(action('已标记问题'))
  await renderer.click(action('已标记问题'))
  assert.deepEqual(feedbackCalls.at(-1), ['room-1', 'msg-answer', null])
  await renderer.click(action('分支'))
  assert.deepEqual(branchCalls, [['room-1', 'msg-answer']])

  await renderer.click(action('引用'))
  let preview = renderer.find(n => String(n.props.className || '').includes('crew-quote-reply'))
  assert.ok(preview, 'quoting shows a preview above the composer')
  assert.match(renderer.textOf(preview), /引用 甲/)
  assert.match(renderer.textOf(preview), /这是需要引用的旧回答/)
  const textarea = () => renderer.find(n => n.type === 'textarea' && n.props['aria-label'] === '群聊消息输入框')
  renderer.change(textarea(), '隔了几条后继续问这个')
  await renderer.click(renderer.find(n => n.type === 'button' && String(n.props.className || '').includes('crew-send')))
  assert.equal(sent.length, 1)
  assert.match(sent[0][1], /^> 引用 甲（[^）]+）：这是需要引用的旧回答。\n\n隔了几条后继续问这个$/)
  assert.equal(renderer.find(n => String(n.props.className || '').includes('crew-quote-reply')), null, 'quote preview clears after sending')

  // Both user and assistant rows expose the same action strip.
  renderer.rerender()
  push([userMsg, assistantMsg])
  assert.equal(renderer.allHosts(n => String(n.props.className || '').split(/\s+/).includes('crew-msg-actions')).length, 2)
  const index = readFileSync(join(rootDir, 'src', 'client', 'index.js'), 'utf8')
  assert.match(index, /runHostAction\('message\.feedback', \{ roomId, messageId: msg\.id, feedback \}\)/)
  assert.match(index, /runHostAction\('room\.branch', \{ roomId, messageId: msg\.id \}/)
  assert.match(index, /onFeedback: setMessageFeedback, onBranchRoom: branchRoomFromMessage/)
  const rooms = readFileSync(join(rootDir, 'src', 'client', 'rooms.js'), 'utf8')
  assert.match(rooms, /onQuote: target => setReplyTarget\(/)
  assert.match(rooms, /onFeedback: \(target, feedback\) => onFeedback && onFeedback\(room\.id, target, feedback\)/)
  assert.match(rooms, /onBranch: target => onBranch && onBranch\(room\.id, target\)/)
})
