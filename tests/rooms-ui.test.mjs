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
    '\nreturn { applyLiveCatalog, ChatRoom, RoomsView, RoomSettingsPanel, permissionPresetLabel, permissionRiskCopy, mentionTokenAt, buildMentionCandidates };}});',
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
