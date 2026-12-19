// Pure-ish domain commands for the E1 Host store. The store passes a deep clone
// of the current state; applyCommand mutates that clone and returns { state, result }.
// Keeping transitions here makes them independently testable without HTTP or DSH.
import { modelAvailable } from './catalog.js'

export class CrewError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'CrewError'
    this.code = code
    this.status = status
  }
}

export const EMP_COLORS = ['#3b82f6', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b', '#06b6d4', '#ef4444']
export const TASK_STATUSES = { todo: '待办', doing: '进行中', blocked: '阻塞', done: '已完成' }
export const PRIORITIES = { high: '高', medium: '中', low: '低' }
export const DISPLAY_MODES = { concise: '简洁', standard: '标准', detailed: '详细' }

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function personLabel(id, employees) {
  if (id === 'you') return '你'
  if (!id) return '未分配'
  const emp = (employees || []).find(e => e.id === id)
  return emp ? emp.name : '未知成员'
}

function requireRoom(state, roomId) {
  const room = state.rooms.find(r => r.id === roomId)
  if (!room) throw new CrewError('room_not_found', `群聊不存在：${roomId}`, 404)
  return room
}

function requireEmployee(state, employeeId) {
  const emp = state.employees.find(e => e.id === employeeId)
  if (!emp) throw new CrewError('employee_not_found', `员工不存在：${employeeId}`, 404)
  return emp
}

function touchRoom(room, time) {
  room.lastActivityAt = time
}

function nextId(state, prefix) {
  // IDs are random; guard against the (rare) collision with existing records.
  for (let i = 0; i < 5; i++) {
    const id = newId(prefix)
    const exists = state.messages.some(m => m.id === id) || state.tasks.some(t => t.id === id)
      || state.rooms.some(r => r.id === id) || state.employees.some(e => e.id === id)
    if (!exists) return id
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

function cleanAvatar(v) {
  return typeof v === 'string' && v.startsWith('data:image/') ? v : ''
}

function cleanModel(v) {
  const m = v && typeof v === 'object' ? v : {}
  return { provider: String(m.provider || ''), model: String(m.model || ''), reasoningEffort: String(m.reasoningEffort || '') }
}

function cleanMemory(v, now) {
  if (!Array.isArray(v)) return []
  return v
    .filter(m => m && typeof m === 'object' && typeof m.text === 'string' && m.text.trim())
    .map(m => ({ id: typeof m.id === 'string' && m.id ? m.id : newId('mem'), text: m.text.trim(), updatedAt: Number(m.updatedAt) || now }))
}

function cleanSkills(v) {
  return Array.isArray(v) ? [...new Set(v.filter(s => typeof s === 'string' && s))] : []
}

function validateMembers(state, members) {
  if (!Array.isArray(members) || members.length === 0) throw new CrewError('room_members_required', '群聊至少需要一位成员')
  const seen = new Set()
  return members.map(m => {
    const employeeId = m && typeof m.employeeId === 'string' ? m.employeeId : ''
    if (!employeeId || !state.employees.some(e => e.id === employeeId)) throw new CrewError('employee_not_found', `成员不存在：${employeeId}`)
    if (seen.has(employeeId)) throw new CrewError('duplicate_member', `成员重复：${employeeId}`)
    seen.add(employeeId)
    return { employeeId, role: String(m.role || '').trim() }
  })
}

// ── commands ────────────────────────────────────────────────────────────────
function viewSet(state, payload) {
  const view = payload && payload.view
  if (!['rooms', 'employees', 'projects'].includes(view)) throw new CrewError('invalid_view', '未知的视图')
  state.activeView = view
  return {}
}

function roomSelect(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  state.activeRoomId = room.id
  state.activeView = 'rooms'
  return { roomId: room.id }
}

function roomCreate(state, payload) {
  const draft = (payload && payload.draft) || {}
  const name = String(draft.name || '').trim()
  if (!name) throw new CrewError('room_name_required', '群聊名称不能为空')
  const mode = DISPLAY_MODES[draft.displayMode] ? draft.displayMode : 'standard'
  const members = validateMembers(state, draft.members)
  const now = Date.now()
  const room = {
    id: nextId(state, 'room'), name,
    topic: String(draft.topic || '').trim() || '（未填写主题）',
    rules: String(draft.rules || ''),
    workspacePath: String(draft.workspacePath || ''),
    projectId: String(draft.projectId || ''),
    displayMode: mode,
    members,
    createdAt: now, lastActivityAt: now,
  }
  state.rooms.push(room)
  state.messages.push({
    id: nextId(state, 'msg'), roomId: room.id, type: 'system', minRank: 0, time: now,
    content: `群聊已创建 · 工作区 ${room.workspacePath} · 显示档位：${DISPLAY_MODES[mode]}`,
  })
  state.activeRoomId = room.id
  state.activeView = 'rooms'
  return { roomId: room.id }
}

function roomUpdate(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  const patch = (payload && payload.patch) || {}
  const now = Date.now()
  const oldMode = room.displayMode
  const oldIds = room.members.map(m => m.employeeId).join(',')
  const events = []
  if ('name' in patch) {
    const name = String(patch.name || '').trim()
    if (!name) throw new CrewError('room_name_required', '群聊名称不能为空')
    room.name = name
  }
  if ('topic' in patch) room.topic = String(patch.topic || '').trim() || '（未填写主题）'
  if ('rules' in patch) room.rules = String(patch.rules || '')
  if ('displayMode' in patch) {
    if (!DISPLAY_MODES[patch.displayMode]) throw new CrewError('invalid_display_mode', '未知的显示档位')
    room.displayMode = patch.displayMode
  }
  if ('projectId' in patch) room.projectId = String(patch.projectId || '')
  if ('workspacePath' in patch) room.workspacePath = String(patch.workspacePath || '')
  if ('members' in patch) room.members = validateMembers(state, patch.members)
  if (oldMode !== room.displayMode) {
    events.push({
      id: nextId(state, 'sys'), roomId: room.id, type: 'system', minRank: 0, time: now,
      content: `显示档位已切换：${DISPLAY_MODES[oldMode] || oldMode} → ${DISPLAY_MODES[room.displayMode]}`,
    })
  }
  if (oldIds !== room.members.map(m => m.employeeId).join(',')) {
    events.push({
      id: nextId(state, 'sys'), roomId: room.id, type: 'system', minRank: 1, time: now + 1,
      content: `群成员已更新 · 当前 ${room.members.length} 人：${room.members.map(m => personLabel(m.employeeId, state.employees)).join('、')}`,
    })
  }
  if (events.length) state.messages.push(...events)
  return { events: events.length }
}

function messageSend(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  const text = typeof payload.text === 'string' ? payload.text.trim() : ''
  if (!text) throw new CrewError('empty_message', '消息内容不能为空')
  const now = Date.now()
  const entries = room.members
    .map(m => ({ member: m, emp: state.employees.find(e => e.id === m.employeeId) }))
    .filter(x => x.emp)
  const available = entries.filter(x => modelAvailable(x.emp))
  const unavailable = entries.filter(x => !modelAvailable(x.emp))
  const wantsAll = /@(all|所有人)(?=\s|$|[，。,.!?！？:：;；])/i.test(text)
  let targets = wantsAll
    ? available.map(x => x.emp)
    : available.filter(x => text.includes('@' + x.emp.name)).map(x => x.emp)
  const seen = new Set()
  targets = targets.filter(e => { if (seen.has(e.id)) return false; seen.add(e.id); return true })
  const skipped = unavailable
    .filter(x => wantsAll || text.includes('@' + x.emp.name))
    .map(x => x.emp)

  const userMsg = { id: nextId(state, 'msg'), roomId: room.id, type: 'user', senderId: 'you', content: text, time: now, minRank: 0 }
  state.messages.push(userMsg)
  if (skipped.length) {
    state.messages.push({
      id: nextId(state, 'sys'), roomId: room.id, type: 'system', tone: 'danger', time: now + 1, minRank: 0,
      content: `${skipped.map(e => '@' + e.name).join('、')} 当前模型不可用（头像已置灰），本次未被唤起。`,
    })
  }
  if (targets.length === 0 && skipped.length === 0) {
    state.messages.push({
      id: nextId(state, 'sys'), roomId: room.id, type: 'system', time: now + 1, minRank: 0,
      content: '没有 @ 到可用的员工。第一版由人点名唤起员工：试试 @员工姓名 或 @all。',
    })
  }
  touchRoom(room, now)
  return {
    messageId: userMsg.id,
    targets: targets.map(e => ({ id: e.id, name: e.name })),
    skipped: skipped.map(e => ({ id: e.id, name: e.name })),
  }
}

function statusAdd(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  const emp = requireEmployee(state, payload && payload.senderId)
  if (!room.members.some(m => m.employeeId === emp.id)) throw new CrewError('not_a_member', `${emp.name} 不在当前群聊中`)
  const now = Date.now()
  const id = nextId(state, 'st')
  state.messages.push({ id, roomId: room.id, type: 'status', senderId: emp.id, statusKind: 'thinking', minRank: 1, time: now })
  touchRoom(room, now)
  return { id }
}

function statusPatch(state, payload) {
  const id = payload && payload.id
  const msg = state.messages.find(m => m.id === id && m.type === 'status')
  if (!msg) throw new CrewError('status_not_found', '状态消息不存在（可能已完成）', 404)
  const patch = (payload && payload.patch) || {}
  if ('statusKind' in patch) {
    if (!['thinking', 'tool', 'approval'].includes(patch.statusKind)) throw new CrewError('invalid_status_kind', '未知的状态类型')
    msg.statusKind = patch.statusKind
  }
  for (const key of ['toolName', 'toolDetail', 'approvalText']) {
    if (key in patch) msg[key] = String(patch[key] ?? '')
  }
  if ('minRank' in patch) {
    const n = Number(patch.minRank)
    if (!Number.isInteger(n) || n < 0 || n > 2) throw new CrewError('invalid_min_rank', 'minRank 必须是 0–2 的整数')
    msg.minRank = n
  }
  return {}
}

function messageReply(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  const emp = requireEmployee(state, payload && payload.senderId)
  if (!room.members.some(m => m.employeeId === emp.id)) throw new CrewError('not_a_member', `${emp.name} 不在当前群聊中`)
  const content = typeof payload.content === 'string' ? payload.content.trim() : ''
  if (!content) throw new CrewError('empty_reply', '回复内容不能为空')
  const now = Date.now()
  const statusId = payload.statusId
  if (statusId) state.messages = state.messages.filter(m => !(m.id === statusId && m.type === 'status'))
  const id = nextId(state, 'msg')
  state.messages.push({
    id, roomId: room.id, type: 'assistant', senderId: emp.id, content, demo: Boolean(payload.demo),
    time: now, minRank: 0,
  })
  touchRoom(room, now)
  return { id }
}

function taskSave(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  const draft = (payload && payload.draft) || {}
  const now = Date.now()
  const title = String(draft.title || '').trim()
  if (!title) throw new CrewError('task_title_required', '请填写任务标题')
  const status = TASK_STATUSES[draft.status] ? draft.status : 'todo'
  const priority = PRIORITIES[draft.priority] ? draft.priority : 'medium'
  const assignee = typeof draft.assignee === 'string' ? draft.assignee : ''
  if (assignee && assignee !== 'you' && !state.employees.some(e => e.id === assignee)) {
    throw new CrewError('assignee_not_found', '任务负责人不存在')
  }
  const description = String(draft.description || '').trim()
  const events = []
  let taskId
  if (payload.taskId) {
    const old = state.tasks.find(t => t.id === payload.taskId)
    if (!old) throw new CrewError('task_not_found', '任务卡不存在', 404)
    const next = { ...old, title, description, assignee, status, priority, updatedAt: now }
    const changes = []
    if (old.title !== next.title) changes.push(`标题改为「${next.title}」`)
    if ((old.assignee || '') !== (next.assignee || '')) changes.push(`负责人：${personLabel(old.assignee, state.employees)} → ${personLabel(next.assignee, state.employees)}`)
    if (old.status !== next.status) changes.push(`状态：${TASK_STATUSES[old.status] || old.status} → ${TASK_STATUSES[next.status] || next.status}`)
    if (old.priority !== next.priority) changes.push(`优先级：${PRIORITIES[old.priority] || old.priority} → ${PRIORITIES[next.priority] || next.priority}`)
    if ((old.description || '') !== (next.description || '')) changes.push('说明已更新')
    state.tasks = state.tasks.map(t => t.id === next.id ? next : t)
    taskId = next.id
    if (changes.length) {
      events.push({
        id: nextId(state, 'sys'), roomId: room.id, type: 'system', minRank: 1, time: now,
        content: `任务卡「${next.title}」已更新：${changes.join('；')} · 操作人：你`,
      })
    }
  } else {
    const task = {
      id: nextId(state, 'task'), roomId: room.id, title, description, assignee, status, priority,
      createdBy: 'you', createdAt: now, updatedAt: now,
    }
    state.tasks.push(task)
    taskId = task.id
    events.push({
      id: nextId(state, 'sys'), roomId: room.id, type: 'system', minRank: 1, time: now,
      content: `任务卡「${task.title}」已创建 · 负责人：${personLabel(task.assignee, state.employees)} · 状态：${TASK_STATUSES[task.status]} · 操作人：你`,
    })
  }
  if (events.length) state.messages.push(...events)
  touchRoom(room, now)
  return { taskId }
}

function taskDelete(state, payload) {
  const task = state.tasks.find(t => t.id === (payload && payload.taskId))
  if (!task) throw new CrewError('task_not_found', '任务卡不存在', 404)
  const now = Date.now()
  state.tasks = state.tasks.filter(t => t.id !== task.id)
  state.messages.push({
    id: nextId(state, 'sys'), roomId: task.roomId, type: 'system', minRank: 1, time: now,
    content: `任务卡「${task.title}」已删除 · 操作人：你`,
  })
  const room = state.rooms.find(r => r.id === task.roomId)
  if (room) touchRoom(room, now)
  return {}
}

function employeeFields(draft, now) {
  const name = String(draft.name || '').trim()
  if (!name) throw new CrewError('employee_name_required', '请填写员工姓名')
  return {
    name,
    title: String(draft.title || '').trim() || '团队成员',
    color: String(draft.color || '#3b82f6'),
    avatar: cleanAvatar(draft.avatar),
    soul: String(draft.soul || '').trim(),
    model: cleanModel(draft.model),
    skills: cleanSkills(draft.skills),
    memory: cleanMemory(draft.memory, now),
  }
}

function employeeSave(state, payload) {
  const draft = (payload && payload.draft) || {}
  const now = Date.now()
  const fields = employeeFields(draft, now)
  if (payload.isNew) {
    const emp = { ...fields, id: nextId(state, 'emp'), handle: '', createdAt: now, updatedAt: now }
    state.employees.push(emp)
    return { id: emp.id, isNew: true }
  }
  const id = draft.id
  const idx = state.employees.findIndex(e => e.id === id)
  if (idx < 0) throw new CrewError('employee_not_found', '员工不存在', 404)
  const old = state.employees[idx]
  state.employees[idx] = {
    ...old, ...fields, id: old.id, handle: old.handle || '', createdAt: old.createdAt || now, updatedAt: now,
  }
  return { id: old.id, isNew: false }
}

function employeeDelete(state, payload) {
  const emp = requireEmployee(state, payload && payload.id)
  const now = Date.now()
  const affected = state.rooms.filter(r => r.members.some(m => m.employeeId === emp.id))
  const notes = affected.map((r, i) => ({
    id: nextId(state, 'sys'), roomId: r.id, type: 'system', minRank: 0, time: now + i,
    content: `员工「${emp.name}」已从公司删除，并从本群移出；其负责的任务卡改为未分配。`,
  }))
  state.employees = state.employees.filter(e => e.id !== emp.id)
  state.rooms = state.rooms.map(r => r.members.some(m => m.employeeId === emp.id)
    ? { ...r, members: r.members.filter(m => m.employeeId !== emp.id) }
    : r)
  let reassigned = 0
  state.tasks = state.tasks.map(t => {
    if (t.assignee !== emp.id) return t
    reassigned += 1
    return { ...t, assignee: '', updatedAt: now }
  })
  if (notes.length) state.messages.push(...notes)
  return { name: emp.name, rooms: affected.length, tasks: reassigned }
}

function libraryImport(state, payload) {
  const items = Array.isArray(payload && payload.items) ? payload.items : []
  const now = Date.now()
  const names = new Set(state.employees.map(e => e.name))
  const added = []
  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name.trim()) continue
    let name = raw.name.trim()
    if (names.has(name)) {
      let n = 1
      let candidate = `${name}（导入）`
      while (names.has(candidate)) { n += 1; candidate = `${name}（导入 ${n}）` }
      name = candidate
    }
    names.add(name)
    added.push({
      id: nextId(state, 'emp'),
      handle: typeof raw.handle === 'string' ? raw.handle : '',
      name,
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '团队成员',
      color: typeof raw.color === 'string' && raw.color ? raw.color : EMP_COLORS[(state.employees.length + added.length) % EMP_COLORS.length],
      avatar: cleanAvatar(raw.avatar),
      soul: typeof raw.soul === 'string' ? raw.soul : '',
      model: cleanModel(raw.model),
      skills: cleanSkills(raw.skills),
      memory: cleanMemory(raw.memory, now),
      createdAt: now, updatedAt: now,
    })
  }
  if (!added.length) throw new CrewError('empty_import', '没有可导入的有效员工数据')
  state.employees.push(...added)
  return { imported: added.length, names: added.map(e => e.name) }
}

const COMMANDS = {
  'view.set': viewSet,
  'room.select': roomSelect,
  'room.create': roomCreate,
  'room.update': roomUpdate,
  'message.send': messageSend,
  'message.status.add': statusAdd,
  'message.status.patch': statusPatch,
  'message.reply': messageReply,
  'task.save': taskSave,
  'task.delete': taskDelete,
  'employee.save': employeeSave,
  'employee.delete': employeeDelete,
  'library.import': libraryImport,
}

export const COMMAND_NAMES = Object.keys(COMMANDS)

export function applyCommand(state, command, payload = {}) {
  const handler = COMMANDS[command]
  if (!handler) throw new CrewError('unknown_command', `未知命令：${String(command)}`)
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new CrewError('invalid_payload', 'payload 必须是对象')
  const result = handler(state, payload)
  return { state, result: result || {} }
}
