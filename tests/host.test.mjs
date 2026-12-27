// E1 Host domain + JSON store tests (no DSH process needed).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_ROOM_RULES } from '../src/host/seed.js'
import { createTestSeedState as createSeedState, createReleaseSeedState } from './support/test-seed.mjs'
import { CrewStore, defaultDataDir } from '../src/host/store.js'
import { applyCommand, CrewError, COMMAND_NAMES } from '../src/host/domain.js'
import { modelAvailable, MODEL_CATALOG } from '../src/host/catalog.js'

function fresh() { return structuredClone(createSeedState()) }
function run(state, command, payload) { return applyCommand(state, command, payload) }
function tempStore() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-e1-'))
  const file = join(dir, 'state.json')
  return { dir, file, store: new CrewStore({ file, createSeed: createSeedState }) }
}

test('release seed has 优菈 + 宵宫 only, no prebuilt rooms/tasks/messages/projects, with embedded JPEG avatars', () => {
  const s = createReleaseSeedState()
  assert.equal(s.version, 2)
  assert.deepEqual(s.employees.map(e => e.name), ['优菈', '宵宫'])
  assert.deepEqual(s.employees.map(e => e.id), ['emp-eula', 'emp-yoimiya'])
  assert.equal(s.employees[0].title, '前端工程师 · 需求分析')
  assert.equal(s.employees[1].title, '数据分析师 · 数据口径与报表')
  assert.deepEqual(s.employees[0].skills, [])
  assert.deepEqual(s.employees[1].skills, [])
  assert.deepEqual(s.employees[0].skillTags, ['Vue', '前端', '需求分析', '项目管理'])
  assert.deepEqual(s.employees[1].skillTags, ['数据分析', '指标口径', '数据可视化', '报表'])
  assert.deepEqual(s.customSkills, [])
  for (const e of s.employees) { assert.match(e.avatar, /^data:image\/jpeg;base64,/); assert.equal(e.memory, ''); assert.equal(e.memoryCapacity, 4000) }
  assert.deepEqual(s.rooms, []); assert.deepEqual(s.tasks, []); assert.deepEqual(s.messages, []); assert.deepEqual(s.projects, [])
  assert.equal(s.activeRoomId, null)
  assert.ok(MODEL_CATALOG.length >= 2)
})

test('test-only seed has synthetic employees and generic rooms with no real project names', () => {
  const s = fresh()
  assert.equal(s.employees.length, 5)
  assert.deepEqual(s.employees.map(e => e.name), ['优菈', '宵宫', '阿澈', '小满', '阿岚'])
  assert.equal(s.rooms.length, 2); assert.deepEqual(s.rooms.map(r => r.id), ['room-general', 'room-lab'])
  assert.equal(s.rooms.find(r => r.id === 'room-general').rules, DEFAULT_ROOM_RULES)
  assert.ok(s.rooms.every(r => ['room-general', 'room-lab'].includes(r.id) && r.workspacePath.includes('crew-workspaces')))
  assert.equal(s.employees.filter(e => !modelAvailable(e)).length, 1)
  assert.equal(s.employees.find(e => !modelAvailable(e)).name, '阿岚')
  assert.match(s.rooms.find(r => r.id === 'room-general').workspacePath.replace(/\\/g, '/'), /crew-workspaces\/general-demo$/)
  assert.match(s.rooms.find(r => r.id === 'room-lab').workspacePath.replace(/\\/g, '/'), /crew-workspaces\/lab-demo$/)
})

test('commands: @ name routing, @all, unavailable member skipped, no-mention hint', () => {
  const s = fresh()
  // room-lab has 小满 (available) + 阿岚 (unavailable)
  let out = run(s, 'message.send', { roomId: 'room-lab', text: '@小满 @阿岚 一起看看' })
  assert.deepEqual(out.result.targets.map(t => t.name), ['小满'])
  assert.deepEqual(out.result.skipped.map(t => t.name), ['阿岚'])
  assert.ok(s.messages.at(-1).content.includes('未被唤起'))
  assert.equal(s.messages.at(-2).type, 'user')
  // @all in the generic room reaches the 3 available members
  out = run(s, 'message.send', { roomId: 'room-general', text: '@all 汇报一下' })
  assert.deepEqual(out.result.targets.map(t => t.name).sort(), ['优菈', '小满', '阿澈'].sort())
  // no mention => persisted user message + a hint system message
  out = run(s, 'message.send', { roomId: 'room-general', text: '大家好' })
  assert.equal(out.result.targets.length, 0)
  assert.ok(s.messages.at(-1).content.includes('没有 @ 到可用的员工'))
  assert.throws(() => run(s, 'message.send', { roomId: 'room-missing', text: '@优菈 hi' }), err => err instanceof CrewError && err.code === 'room_not_found' && err.status === 404)
})

test('commands: status lifecycle and reply; room/task system events', () => {
  const s = fresh()
  const added = run(s, 'message.status.add', { roomId: 'room-general', senderId: 'emp-eula' })
  const id = added.result.id
  assert.equal(s.messages.find(m => m.id === id).statusKind, 'thinking')
  run(s, 'message.status.patch', { id, patch: { statusKind: 'tool', toolName: 'read_file', toolDetail: '.project/README.md', minRank: 1 } })
  assert.equal(s.messages.find(m => m.id === id).statusKind, 'tool')
  run(s, 'message.status.patch', { id, patch: { liveLog: [
    { kind: 'reasoning', text: '先检查规则。', extra: 'drop me' },
    { kind: 'tool', name: 'read_file', detail: '.project/README.md', callId: 'c1', done: false },
    { kind: 'unknown-kind', text: '按备注处理' },
    { kind: 'tool', name: 'crew_task_list', detail: '', callId: 'c2', done: true, error: true },
  ] } })
  const live = s.messages.find(m => m.id === id)
  assert.deepEqual(live.liveLog.map(e => e.kind), ['reasoning', 'tool', 'note', 'tool'])
  assert.equal(live.liveLog[0].text, '先检查规则。')
  assert.equal('extra' in live.liveLog[0], false)
  assert.equal(live.liveLog[1].done, false)
  assert.equal(live.liveLog[3].done, true)
  assert.equal(live.liveLog[3].error, true)
  run(s, 'message.status.patch', { id, patch: { liveLog: Array.from({ length: 100 }, (_, i) => ({ kind: 'reasoning', text: `思考 ${i}` })) } })
  assert.equal(s.messages.find(m => m.id === id).liveLog.length, 80, 'live log is capped to the latest 80 entries')
  assert.match(s.messages.find(m => m.id === id).liveLog.at(-1).text, /思考 99/)
  let replied = run(s, 'message.reply', { roomId: 'room-general', statusId: id, senderId: 'emp-eula', content: '脚本回复', demo: true })
  assert.equal(s.messages.some(m => m.id === id), false)
  const reply = s.messages.find(m => m.id === replied.result.id)
  assert.equal(reply.demo, true)
  assert.equal(reply.type, 'assistant')
  // patching the finalized status is a 404, not a silent corruption
  assert.throws(() => run(s, 'message.status.patch', { id, patch: { statusKind: 'approval' } }), err => err.code === 'status_not_found')

  const created = run(s, 'task.save', { roomId: 'room-general', taskId: null, draft: { title: '新任务', description: '验收说明', assignee: 'emp-eula', status: 'todo', priority: 'high' } })
  const taskId = created.result.taskId
  assert.ok(s.messages.at(-1).content.includes('已创建') && s.messages.at(-1).minRank === 1)
  const before = s.messages.length
  run(s, 'task.save', { roomId: 'room-general', taskId, draft: { title: '新任务', description: '验收说明', assignee: 'emp-eula', status: 'doing', priority: 'high' } })
  assert.equal(s.messages.length, before + 1)
  assert.ok(s.messages.at(-1).content.includes('状态：待办 → 进行中'))
  run(s, 'task.delete', { taskId })
  assert.equal(s.tasks.some(t => t.id === taskId), false)
  assert.ok(s.messages.at(-1).content.includes('已删除'))

  run(s, 'room.update', { roomId: 'room-general', patch: { displayMode: 'detailed' } })
  assert.ok(s.messages.at(-1).content.includes('显示档位已切换：标准 → 详细'))
  run(s, 'room.update', { roomId: 'room-general', patch: { members: [{ employeeId: 'emp-eula', role: '只留优菈' }] } })
  assert.equal(s.rooms.find(r => r.id === 'room-general').members.length, 1)
  assert.ok(s.messages.at(-1).content.includes('群成员已更新'))
})

test('commands: employee save/delete, room creation and library import rules', () => {
  const s = fresh()
  const saved = run(s, 'employee.save', { isNew: true, draft: { id: 'testUser01', name: '测试员', title: 'QA', soul: '人设', skills: ['research'], memory: [{ text: '记住这条' }], model: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'low' } } })
  const newId = saved.result.id
  assert.equal(newId, 'testUser01')
  assert.equal(s.employees.length, 6)
  assert.equal(s.employees.find(e => e.id === newId).memory, '记住这条')
  assert.equal(s.employees.find(e => e.id === newId).memoryCapacity, 4000)
  run(s, 'employee.save', { isNew: false, draft: { id: newId, name: '测试员二号', title: 'QA', soul: '新人设', skills: [], memory: '', memoryCapacity: 8000, model: { provider: 'yitian', model: 'glm-5.2-retried', reasoningEffort: '' } } })
  assert.equal(s.employees.find(e => e.id === newId).name, '测试员二号')
  assert.equal(s.employees.find(e => e.id === newId).memory, '')
  assert.equal(s.employees.find(e => e.id === newId).memoryCapacity, 8000)
  assert.equal(s.employees.find(e => e.id === newId).handle, '')
  assert.throws(() => run(s, 'employee.save', { isNew: true, draft: { id: 'bad-id', name: '非法 ID' } }), err => err.code === 'employee_id_invalid')
  assert.throws(() => run(s, 'employee.save', { isNew: true, draft: { id: 'testUser01', name: '重复 ID' } }), err => err.code === 'employee_id_duplicate')

  const room = run(s, 'room.create', { draft: { name: '新群', topic: '主题', rules: '规则', displayMode: 'concise', workspacePath: 'D:\\w', projectId: 'p', members: [{ employeeId: newId, role: '负责测试' }] } })
  assert.equal(s.activeRoomId, room.result.roomId)
  assert.equal(s.rooms.find(r => r.id === room.result.roomId).displayMode, 'concise')
  const created = s.tasks.length
  s.tasks.push({ id: 'task-x', roomId: 'room-general', title: 'x', description: '', assignee: newId, status: 'todo', priority: 'low', createdBy: 'you', createdAt: 1, updatedAt: 1 })
  assert.equal(s.tasks.length, created + 1)
  const del = run(s, 'employee.delete', { id: newId })
  assert.equal(del.result.rooms, 1)
  assert.equal(del.result.tasks, 1)
  assert.equal(s.employees.some(e => e.id === newId), false)
  assert.ok(s.rooms.every(r => r.members.every(m => m.employeeId !== newId)))
  assert.equal(s.tasks.find(t => t.id === 'task-x').assignee, '')
  assert.ok(s.messages.some(m => m.type === 'system' && m.content.includes('已从公司删除')))

  const imp = run(s, 'library.import', { items: [
    { name: '优菈', title: '导入版', soul: 's', skills: ['research'], memory: [{ text: 'm' }], model: { provider: 'yitian', model: 'glm-5.2' } },
    { name: '优菈', title: '再次导入', skills: [] },
    { name: '', title: '无效' },
    null,
  ] })
  assert.equal(imp.result.imported, 2)
  assert.deepEqual(imp.result.names, ['优菈（导入）', '优菈（导入 2）'])
  assert.equal(s.employees.length, 7)
  assert.throws(() => run(s, 'library.import', { items: [{ title: 'no name' }] }), err => err.code === 'empty_import')
  assert.throws(() => run(s, 'nope.command', {}), err => err.code === 'unknown_command')
  assert.ok(COMMAND_NAMES.includes('view.set') && COMMAND_NAMES.includes('message.reply'))
  run(s, 'view.set', { view: 'employees' })
  assert.equal(s.activeView, 'employees')
})

test('store persists atomically, keeps transient status in memory only, and rehydrates after reload', async () => {
  const { file, store } = tempStore()
  let snap = await store.snapshot()
  assert.equal(snap.rev, 1)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).employees.length, 5)
  const sent = await store.command('message.send', { roomId: 'room-general', text: '@优菈 你好' })
  assert.equal(sent.rev, 2)
  const st = await store.command('message.status.add', { roomId: 'room-general', senderId: 'emp-eula' })
  assert.equal(st.state.messages.filter(m => m.type === 'status').length, 1)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).messages.filter(m => m.type === 'status').length, 0)
  await store.command('message.reply', { roomId: 'room-general', statusId: st.result.id, senderId: 'emp-eula', content: '回复', demo: true })
  await store.command('employee.save', { isNew: true, draft: { id: 'persistentUser', name: '持久化员工', model: { provider: 'deepseek-account', model: 'deepseek-flash' }, skills: [], memory: [] } })
  await store.command('task.save', { roomId: 'room-general', taskId: null, draft: { title: '持久化任务', status: 'todo', priority: 'medium', assignee: '' } })

  const reloaded = new CrewStore({ file, createSeed: createSeedState })
  const snap2 = await reloaded.snapshot()
  assert.ok(snap2.state.employees.some(e => e.name === '持久化员工'))
  assert.ok(snap2.state.tasks.some(t => t.title === '持久化任务'))
  assert.ok(snap2.state.messages.some(m => m.content === '回复'))
  assert.equal(snap2.state.messages.filter(m => m.type === 'status').length, 0)
  // R19: revision is durable and monotonic across reloads.
  assert.equal(snap2.rev, 6)
})

test('store serializes concurrent commands without losing writes', async () => {
  const { file, store } = tempStore()
  await store.snapshot()
  await Promise.all(Array.from({ length: 12 }, (_, i) => store.command('task.save', {
    roomId: 'room-general', taskId: null, draft: { title: `并发任务 ${i}`, status: 'todo', priority: 'low', assignee: '' },
  })))
  const disk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(disk.tasks.length, 12)
  for (let i = 0; i < 12; i++) assert.ok(disk.tasks.some(t => t.title === `并发任务 ${i}`))
  const snap = await store.snapshot()
  assert.equal(snap.state.tasks.length, 12)
})

test('store backs up corrupt state and reseeds; state.reset restores the seed', async () => {
  const { file, store } = tempStore()
  await store.snapshot()
  await store.command('employee.save', { isNew: true, draft: { id: 'resetUser', name: '会被重置', model: { provider: 'yitian', model: 'glm-5.2' }, skills: [], memory: [] } })
  await store.command('state.reset', {})
 let disk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(disk.employees.length, 5)
  assert.equal(disk.tasks.length, 0)

  writeFileSync(file, '{ not json', 'utf8')
  const recovered = new CrewStore({ file, createSeed: createSeedState })
  const snap = await recovered.snapshot()
  assert.equal(snap.state.employees.length, 5)
  assert.ok(snap.warning && /备份|恢复|corrupt/.test(snap.warning))
  const backups = readdirSync(join(file, '..')).filter(n => n.includes('.corrupt-') && n.endsWith('.bak'))
  assert.equal(backups.length, 1)
  disk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(disk.version, 2)
})

test('defaultDataDir honors DSH_CREW_DATA_DIR and DSH_HOME', () => {
  assert.equal(defaultDataDir({ DSH_CREW_DATA_DIR: 'D:/crew-test' }, 'C:/home'), 'D:/crew-test')
  assert.match(defaultDataDir({ DSH_HOME: 'E:/dev/home' }, 'C:/home'), /dsh-crew$/)
  assert.throws(() => defaultDataDir({}, ''))
})
