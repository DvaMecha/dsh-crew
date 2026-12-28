// Pure-ish domain commands for the E1 Host store. The store passes a deep clone
// of the current state; applyCommand mutates that clone and returns { state, result }.
// Keeping transitions here makes them independently testable without HTTP or DSH.
import { modelAvailable } from './catalog.js'
import { DEFAULT_MEMORY_CAPACITY, MAX_MEMORY_CAPACITY, MIN_MEMORY_CAPACITY, memoryCharCount, normalizeMemoryText } from './memory.js'
import { DEFAULT_HANDOFF_LIMIT, MAX_HANDOFF_LIMIT, MIN_HANDOFF_LIMIT, normalizeHandoffLimit, parseHumanMentions, roomAutoHandoff } from './handoff.js'
import { DEFAULT_HITL_TIMEOUT_SEC, MAX_HITL_TIMEOUT_SEC, cleanPermissionPreset, normalizeHitlTimeoutSec } from './hitl.js'
import { safeAvatarDataUrl } from './employee-format.js'
import { CUSTOM_SKILL_NAME_RE, SKILL_LIBRARY, cleanSkillTags } from './skills.js'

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
const EMPLOYEE_ID_RE = /^[A-Za-z][A-Za-z0-9]*$/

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
  return safeAvatarDataUrl(v)
}

function cleanModel(v) {
  const m = v && typeof v === 'object' ? v : {}
  return { provider: String(m.provider || ''), model: String(m.model || ''), reasoningEffort: String(m.reasoningEffort || '') }
}

function cleanMemoryCapacity(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_MEMORY_CAPACITY
  const n = Number(value)
  if (!Number.isInteger(n) || n < MIN_MEMORY_CAPACITY || n > MAX_MEMORY_CAPACITY) {
    throw new CrewError('memory_capacity_invalid', `记忆容量需为 ${MIN_MEMORY_CAPACITY}–${MAX_MEMORY_CAPACITY} 之间的整数（字符数）`)
  }
  return n
}

function validateMemoryFits(text, capacity) {
  const used = memoryCharCount(text)
  if (used > capacity) {
    throw new CrewError('memory_capacity_exceeded', `记忆内容超出容量：已用 ${used} 字符 / 容量 ${capacity} 字符，超出 ${used - capacity} 字符。请精简内容或提高容量后再保存。`, 409)
  }
  return used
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

function cleanAutoHandoff(value, fallback = true) {
  if (value === undefined) return fallback
  return Boolean(value)
}

export const DEFAULT_SUMMARY_INTERVAL = 20
export const DEFAULT_SESSION_TOKEN_PERCENT = 50
export const MIN_SESSION_TOKEN_PERCENT = 10
export const MAX_SESSION_TOKEN_PERCENT = 95
export function cleanSummaryInterval(value, fallback = DEFAULT_SUMMARY_INTERVAL) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new CrewError('invalid_summary_interval', '自动总结间隔需为 1–1000 之间的整数（轮）')
  return n
}
export function cleanSummaryModel(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const provider = String(value.provider || '').trim().slice(0, 200)
  const model = String(value.model || '').trim().slice(0, 300)
  if (!provider || !model) return null
  const rawEffort = String(value.reasoningEffort || '').trim()
  const effort = /^[A-Za-z0-9._-]{1,40}$/.test(rawEffort) ? rawEffort : ''
  return { provider, model, ...(effort ? { reasoningEffort: effort } : {}) }
}
export function cleanSessionTokenPercent(value, fallback = DEFAULT_SESSION_TOKEN_PERCENT) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < MIN_SESSION_TOKEN_PERCENT || n > MAX_SESSION_TOKEN_PERCENT) {
    throw new CrewError('invalid_session_token_percent', `员工会话换新阈值需为 ${MIN_SESSION_TOKEN_PERCENT}–${MAX_SESSION_TOKEN_PERCENT} 之间的整数百分比`)
  }
  return n
}

function cleanHandoffLimit(value, fallback = DEFAULT_HANDOFF_LIMIT) {
  if (value === undefined) return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < MIN_HANDOFF_LIMIT || n > MAX_HANDOFF_LIMIT) {
    throw new CrewError('invalid_handoff_limit', `自动接棒上限需为 ${MIN_HANDOFF_LIMIT}–${MAX_HANDOFF_LIMIT} 之间的整数（次）`)
  }
  return n
}

function cleanHitlTimeoutSec(value, fallback = DEFAULT_HITL_TIMEOUT_SEC) {
  if (value === undefined) return fallback
  const n = Number(value)
  if (n === 0) return 0
  if (!Number.isInteger(n) || n < 1 || n > MAX_HITL_TIMEOUT_SEC) {
    throw new CrewError('invalid_hitl_timeout', `人工响应超时需为 0–${MAX_HITL_TIMEOUT_SEC} 之间的整数秒（0 表示一直等待）`)
  }
  return n
}

// ── commands ────────────────────────────────────────────────────────────────
function viewSet(state, payload) {
  const view = payload && payload.view
  if (!['rooms', 'employees', 'projects', 'usage'].includes(view)) throw new CrewError('invalid_view', '未知的视图')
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
    autoHandoff: cleanAutoHandoff(draft.autoHandoff, true),
    handoffLimit: cleanHandoffLimit(draft.handoffLimit),
    hitlTimeoutSec: cleanHitlTimeoutSec(draft.hitlTimeoutSec),
    permissionPreset: cleanPermissionPreset(draft.permissionPreset),
    summaryEnabled: draft.summaryEnabled !== false,
    summaryIntervalRounds: cleanSummaryInterval(draft.summaryIntervalRounds),
    summaryModel: cleanSummaryModel(draft.summaryModel),
    sessionTokenPercent: cleanSessionTokenPercent(draft.sessionTokenPercent),
    humanRounds: 0, summaryAfterRound: 0, summaryLastMessageId: '', summaryLastPath: '', summaryLastTitle: '', summaryLastAt: 0,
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
  const oldAutoHandoff = roomAutoHandoff(room)
  const oldHandoffLimit = normalizeHandoffLimit(room.handoffLimit, DEFAULT_HANDOFF_LIMIT)
  const oldHitlTimeout = normalizeHitlTimeoutSec(room.hitlTimeoutSec, DEFAULT_HITL_TIMEOUT_SEC)
  const oldPermissionPreset = cleanPermissionPreset(room.permissionPreset)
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
  if ('autoHandoff' in patch) room.autoHandoff = Boolean(patch.autoHandoff)
  if ('handoffLimit' in patch) room.handoffLimit = cleanHandoffLimit(patch.handoffLimit)
  if ('hitlTimeoutSec' in patch) room.hitlTimeoutSec = cleanHitlTimeoutSec(patch.hitlTimeoutSec)
  if ('permissionPreset' in patch) room.permissionPreset = cleanPermissionPreset(patch.permissionPreset)
  if ('summaryEnabled' in patch) room.summaryEnabled = Boolean(patch.summaryEnabled)
  if ('summaryIntervalRounds' in patch) room.summaryIntervalRounds = cleanSummaryInterval(patch.summaryIntervalRounds)
  if ('summaryModel' in patch) room.summaryModel = cleanSummaryModel(patch.summaryModel)
  if ('sessionTokenPercent' in patch) room.sessionTokenPercent = cleanSessionTokenPercent(patch.sessionTokenPercent)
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
  if (oldAutoHandoff !== roomAutoHandoff(room)) {
    events.push({
      id: nextId(state, 'sys'), roomId: room.id, type: 'system', minRank: 1, time: now + 2,
      content: `AI 自动接棒已${roomAutoHandoff(room) ? '开启' : '关闭'}`,
    })
  }
  if (oldHandoffLimit !== normalizeHandoffLimit(room.handoffLimit, DEFAULT_HANDOFF_LIMIT)) {
    events.push({
      id: nextId(state, 'sys'), roomId: room.id, type: 'system', minRank: 1, time: now + 3,
      content: `自动接棒上限已改为 ${normalizeHandoffLimit(room.handoffLimit, DEFAULT_HANDOFF_LIMIT)} 次`,
    })
  }
  if (oldHitlTimeout !== normalizeHitlTimeoutSec(room.hitlTimeoutSec, DEFAULT_HITL_TIMEOUT_SEC)) {
    const t = normalizeHitlTimeoutSec(room.hitlTimeoutSec, DEFAULT_HITL_TIMEOUT_SEC)
    events.push({
      id: nextId(state, 'sys'), roomId: room.id, type: 'system', minRank: 1, time: now + 4,
      content: t === 0 ? '人工响应等待已设为一直等待（不超时）' : `人工响应超时已改为 ${t} 秒`,
    })
  }
  if (oldPermissionPreset !== cleanPermissionPreset(room.permissionPreset)) {
    events.push({
      id: nextId(state, 'sys'), roomId: room.id, type: 'system', minRank: 1, time: now + 5,
      content: `DSH 权限预设已改为：${cleanPermissionPreset(room.permissionPreset) || '不覆盖（沿用各员工会话的 DSH 预设）'}`,
    })
  }
  if (events.length) state.messages.push(...events)
  return { events: events.length }
}

function roomRoundDone(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  room.humanRounds = Math.max(0, Math.floor(Number(room.humanRounds) || 0)) + 1
  return { humanRounds: room.humanRounds }
}

function roomSummaryDone(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  const humanRounds = Math.max(0, Math.floor(Number(room.humanRounds) || 0))
  const round = Number(payload && payload.round)
  const currentRound = Math.max(0, Math.floor(Number(room.summaryAfterRound) || 0))
  if (!Number.isInteger(round) || round < 1 || round > humanRounds || round < currentRound) {
    throw new CrewError('invalid_summary_round', '群聊总结轮次必须是不超过当前人工轮数的整数，且不能回退', 400)
  }
  const messageId = String(payload && payload.messageId || '')
  const message = state.messages.find(m => m && m.id === messageId && m.roomId === room.id)
  if (!message || message.type === 'status') throw new CrewError('message_not_found', '群聊总结游标对应的消息不存在于当前群聊', 400)
  const path = String(payload && payload.path || '')
  if (!/^summaries\/[A-Za-z0-9._-]+\.md$/.test(path)) throw new CrewError('invalid_summary_path', '群聊总结路径必须位于项目 summaries 目录且为 .md 文件', 400)
  const title = String(payload && payload.title || '').trim()
  if (!title) throw new CrewError('invalid_summary_title', '群聊总结标题不能为空', 400)
  const storedTitle = title.slice(0, 200)
  if (round === currentRound && currentRound > 0) {
    const same = room.summaryLastMessageId === messageId && room.summaryLastPath === path && room.summaryLastTitle === storedTitle
    if (!same) throw new CrewError('summary_already_recorded', '本轮群聊总结已经登记为其他内容，拒绝覆盖', 409)
    return { summaryAfterRound: room.summaryAfterRound, summaryLastPath: room.summaryLastPath, summaryLastTitle: room.summaryLastTitle, summaryLastAt: room.summaryLastAt || 0 }
  }
  room.summaryAfterRound = round
  room.summaryLastMessageId = messageId
  room.summaryLastPath = path
  room.summaryLastTitle = storedTitle
  room.summaryLastAt = Date.now()
  return { summaryAfterRound: room.summaryAfterRound, summaryLastPath: room.summaryLastPath, summaryLastTitle: room.summaryLastTitle, summaryLastAt: room.summaryLastAt }
}

function messageSend(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  const text = typeof payload.text === 'string' ? payload.text.trim() : ''
  if (!text) throw new CrewError('empty_message', '消息内容不能为空')
  const now = Date.now()
  const entries = room.members
    .map(m => ({ member: m, emp: state.employees.find(e => e.id === m.employeeId) }))
    .filter(x => x.emp)
  // E3: the orchestrator may pass the live DSH catalog availability so routing
  // matches the real model directory rather than the static demo catalog.
  const hasLiveAvailability = Array.isArray(payload.availabilityIds)
  const available = hasLiveAvailability
    ? entries.filter(x => payload.availabilityIds.includes(x.emp.id))
    : entries.filter(x => modelAvailable(x.emp))
  const unavailable = entries.filter(x => !available.includes(x))
// E4/R13 mention routing shares the longest-token resolver in handoff.js:
// quoted blocks (> ...) are context and never wake an employee; tokens match
// either the stable member id or the display name, preferring the longer
// token so "@甲（导入）" does not also wake a different member named "甲".
const { wantsAll, mentioned } = parseHumanMentions(text, room, state.employees)
const mentionedIds = new Set(mentioned.map(e => e.id))
let targets = wantsAll
? available.map(x => x.emp)
: available.filter(x => mentionedIds.has(x.emp.id)).map(x => x.emp)
  const seen = new Set()
  targets = targets.filter(e => { if (seen.has(e.id)) return false; seen.add(e.id); return true })
const skipped = unavailable
.filter(x => wantsAll || mentionedIds.has(x.emp.id))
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

function messageFeedback(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  const msg = state.messages.find(m => m && m.id === payload.messageId && m.roomId === room.id)
  if (!msg || !['user', 'assistant'].includes(msg.type)) throw new CrewError('message_not_found', '找不到要反馈的群聊消息', 404)
  const feedback = payload.feedback === 'up' ? 'up' : payload.feedback === 'down' ? 'down' : null
  if (feedback) msg.feedback = feedback
  else delete msg.feedback
  return { messageId: msg.id, feedback }
}

function roomBranch(state, payload) {
  const source = requireRoom(state, payload && payload.roomId)
  const targetId = String(payload && payload.messageId || '')
  const sourceMessages = state.messages.filter(m => m && m.roomId === source.id)
  const idx = sourceMessages.findIndex(m => m.id === targetId)
  if (idx < 0) throw new CrewError('message_not_found', '找不到要分支的群聊消息', 404)
  if (!['user', 'assistant'].includes(sourceMessages[idx].type)) throw new CrewError('message_not_branchable', '只能从用户或 AI 回复消息新建分支', 400)
  const now = Date.now()
  const id = nextId(state, 'room')
  const name = (String(payload && payload.name || '').trim() || `${source.name} · 分支`).slice(0, 120)
  const clone = {
    ...source, id, name, createdAt: now, lastActivityAt: now,
    humanRounds: 0, summaryAfterRound: 0, summaryLastMessageId: '', summaryLastPath: '', summaryLastTitle: '', summaryLastAt: 0,
  }
  state.rooms.push(clone)
  const copied = []
  for (const m of sourceMessages.slice(0, idx + 1)) {
    if (m.type === 'status') continue
    const copy = JSON.parse(JSON.stringify(m))
    copy.id = nextId(state, 'msg')
    copy.roomId = id
    copied.push(copy)
  }
  const note = {
    id: nextId(state, 'sys'), roomId: id, type: 'system', minRank: 0, time: now,
    content: `已从群聊「${source.name}」的这条消息创建分支；分支包含该消息及之前的记录，后续讨论与主群聊互不影响。`,
  }
  state.messages.push(...copied, note)
  state.activeRoomId = id
  state.activeView = 'rooms'
  return { roomId: id, sourceRoomId: source.id, messageId: targetId, name, copiedMessages: copied.length }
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

function sanitizeLiveLog(value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const raw of value.slice(-80)) {
    if (!raw || typeof raw !== 'object') continue
    const kind = ['reasoning', 'text', 'tool', 'note'].includes(raw.kind) ? raw.kind : 'note'
    const entry = { kind }
    if (kind === 'reasoning' || kind === 'text') {
      entry.text = String(raw.text == null ? '' : raw.text).slice(0, 14000)
    } else if (kind === 'tool') {
      entry.name = String(raw.name || 'tool').slice(0, 120)
      if (raw.detail !== undefined) entry.detail = String(raw.detail == null ? '' : raw.detail).slice(0, 500)
      if (raw.callId !== undefined) entry.callId = String(raw.callId || '').slice(0, 160)
      entry.done = raw.done === true
      if (raw.error === true) entry.error = true
    } else {
      entry.text = String(raw.text == null ? '' : raw.text).slice(0, 2000)
    }
    out.push(entry)
  }
  return out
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
  if ('liveLog' in patch) msg.liveLog = sanitizeLiveLog(patch.liveLog)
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
    ...(typeof payload.sessionId === 'string' && payload.sessionId ? { sessionId: payload.sessionId } : {}),
    ...(payload.trace && typeof payload.trace === 'object' ? { trace: payload.trace } : {}),
  })
  touchRoom(room, now)
  return { id }
}

function statusRemove(state, payload) {
  const before = state.messages.length
  const id = payload && payload.id
  state.messages = state.messages.filter(m => !(m.id === id && m.type === 'status'))
  return { removed: state.messages.length !== before }
}

function systemAdd(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  const content = typeof payload.content === 'string' ? payload.content.trim() : ''
  if (!content) throw new CrewError('empty_system_message', '系统消息内容不能为空')
  const now = Date.now()
  const id = nextId(state, 'sys')
  const tone = payload.tone === 'danger' ? 'danger' : undefined
  const minRank = Number.isInteger(payload.minRank) && payload.minRank >= 0 && payload.minRank <= 2 ? payload.minRank : 0
  state.messages.push({ id, roomId: room.id, type: 'system', content, time: now, minRank, ...(tone ? { tone } : {}) })
  touchRoom(room, now)
  return { id }
}

function faultSet(state, payload) {
  const emp = requireEmployee(state, payload && payload.employeeId)
  if (!state.runtimeFaults || typeof state.runtimeFaults !== 'object') state.runtimeFaults = {}
  state.runtimeFaults[emp.id] = { reason: String((payload && payload.reason) || '模型调用失败'), at: Date.now() }
  return {}
}

function faultClear(state, payload) {
  if (state.runtimeFaults && typeof state.runtimeFaults === 'object' && payload && payload.employeeId) delete state.runtimeFaults[payload.employeeId]
  return {}
}

function zeroUsageBucket() {
  return { runs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, durationMs: 0 }
}

function usageInt(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

function usageRecord(state, payload) {
  const emp = requireEmployee(state, payload && payload.employeeId)
  const room = requireRoom(state, payload && payload.roomId)
  const raw = (payload && payload.usage) || {}
  const inputTokens = usageInt(raw.inputTokens)
  const outputTokens = usageInt(raw.outputTokens)
  const delta = {
    inputTokens,
    outputTokens,
    totalTokens: usageInt(raw.totalTokens) || (inputTokens + outputTokens),
    cacheReadTokens: usageInt(raw.cacheReadTokens),
    cacheWriteTokens: usageInt(raw.cacheWriteTokens),
    reasoningTokens: usageInt(raw.reasoningTokens),
    durationMs: usageInt(payload && payload.durationMs),
  }
  if (!state.usage || typeof state.usage !== 'object') state.usage = {}
  const usage = state.usage
  if (!usage.totals || typeof usage.totals !== 'object') usage.totals = zeroUsageBucket()
  if (!usage.byEmployee || typeof usage.byEmployee !== 'object') usage.byEmployee = {}
  if (!usage.byRoom || typeof usage.byRoom !== 'object') usage.byRoom = {}
  const buckets = [
    usage.totals,
    usage.byEmployee[emp.id] || (usage.byEmployee[emp.id] = zeroUsageBucket()),
    usage.byRoom[room.id] || (usage.byRoom[room.id] = zeroUsageBucket()),
  ]
  for (const bucket of buckets) {
    for (const key of Object.keys(zeroUsageBucket())) bucket[key] = usageInt(bucket[key])
    bucket.runs += 1
    for (const key of Object.keys(delta)) bucket[key] += delta[key]
  }
  return { employeeId: emp.id, roomId: room.id, delta }
}

function taskSave(state, payload) {
  const room = requireRoom(state, payload && payload.roomId)
  const draft = (payload && payload.draft) || {}
  const now = Date.now()
  const operator = typeof payload.operator === 'string' && payload.operator.trim() ? payload.operator.trim() : '你'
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
        content: `任务卡「${next.title}」已更新：${changes.join('；')} · 操作人：${operator}`,
      })
    }
  } else {
    const task = {
      id: nextId(state, 'task'), roomId: room.id, title, description, assignee, status, priority,
      createdBy: payload.operator ? operator : 'you', createdAt: now, updatedAt: now,
    }
    state.tasks.push(task)
    taskId = task.id
    events.push({
      id: nextId(state, 'sys'), roomId: room.id, type: 'system', minRank: 1, time: now,
      content: `任务卡「${task.title}」已创建 · 负责人：${personLabel(task.assignee, state.employees)} · 状态：${TASK_STATUSES[task.status]} · 操作人：${operator}`,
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
    content: `任务卡「${task.title}」已删除 · 操作人：${typeof payload.operator === 'string' && payload.operator.trim() ? payload.operator.trim() : '你'}`,
  })
  const room = state.rooms.find(r => r.id === task.roomId)
  if (room) touchRoom(room, now)
  return {}
}

function employeeFields(draft, now) {
  const id = String(draft.id || '').trim()
  if (!EMPLOYEE_ID_RE.test(id)) throw new CrewError('employee_id_invalid', '员工 ID 必须以英文字母开头，且只能包含英文字母或数字')
  const name = String(draft.name || '').trim()
  if (!name) throw new CrewError('employee_name_required', '请填写员工姓名')
  const memory = normalizeMemoryText(draft.memory)
  const memoryCapacity = cleanMemoryCapacity(draft.memoryCapacity)
  validateMemoryFits(memory, memoryCapacity)
  return {
    id,
    name,
    title: String(draft.title || '').trim() || '团队成员',
    color: String(draft.color || '#3b82f6'),
    avatar: cleanAvatar(draft.avatar),
    soul: String(draft.soul || '').trim(),
    model: cleanModel(draft.model),
    skills: cleanSkills(draft.skills),
    skillTags: cleanSkillTags(draft.skillTags),
    memory,
    memoryCapacity,
    memoryUpdatedAt: now,
    memoryVersion: 0,
  }
}

function memoryVersionOf(emp) {
  const n = Number(emp && emp.memoryVersion)
  return Number.isInteger(n) && n >= 0 ? n : 0
}

// R05 re-review: a logical monotonic timestamp, independent of clock resolution.
// Even when Date.now() is frozen (or moves backwards), every successful memory
// content change advances this token so stale expected tokens cannot match.
function nextMemoryStamp(old, now) {
  const previous = Number(old && old.memoryUpdatedAt)
  const wall = Number(now)
  return Math.max(Number.isFinite(wall) ? wall : 0, (Number.isFinite(previous) && previous > 0 ? previous : 0) + 1)
}

function assertMemoryExpected(emp, payload, message) {
  if (!payload) return
  const hasVersion = Object.prototype.hasOwnProperty.call(payload, 'expectedMemoryVersion') && payload.expectedMemoryVersion !== undefined && payload.expectedMemoryVersion !== null
  if (hasVersion) {
    const expectedVersion = Number(payload.expectedMemoryVersion)
    if (!Number.isInteger(expectedVersion) || expectedVersion !== memoryVersionOf(emp)) {
      throw new CrewError('memory_conflict', message, 409)
    }
  }
  const hasTimestamp = payload.expectedMemoryUpdatedAt !== undefined && payload.expectedMemoryUpdatedAt !== null
  if (hasTimestamp) {
    const expectedTs = Number(payload.expectedMemoryUpdatedAt)
    if (!Number.isFinite(expectedTs) || expectedTs !== Number(emp.memoryUpdatedAt || 0)) {
      throw new CrewError('memory_conflict', message, 409)
    }
  }
}

// R05/R26: existing employees are patched field-by-field. Memory fields are
// touched only when the caller actually submits them; a full memory replacement
// can carry expectedMemoryUpdatedAt for optimistic concurrency. Ordinary profile
// edits never overwrite memory or its timestamp.
function employeePatchFields(old, draft, now) {
  const patch = {}
  if (Object.prototype.hasOwnProperty.call(draft, 'name')) {
    const name = String(draft.name || '').trim()
    if (!name) throw new CrewError('employee_name_required', '请填写员工姓名')
    patch.name = name
  }
  if (Object.prototype.hasOwnProperty.call(draft, 'title')) patch.title = String(draft.title || '').trim() || '团队成员'
  if (Object.prototype.hasOwnProperty.call(draft, 'color')) patch.color = String(draft.color || '#3b82f6')
  if (Object.prototype.hasOwnProperty.call(draft, 'avatar')) patch.avatar = cleanAvatar(draft.avatar)
  if (Object.prototype.hasOwnProperty.call(draft, 'soul')) patch.soul = String(draft.soul || '').trim()
  if (Object.prototype.hasOwnProperty.call(draft, 'model')) patch.model = cleanModel(draft.model)
  if (Object.prototype.hasOwnProperty.call(draft, 'skills')) patch.skills = cleanSkills(draft.skills)
  if (Object.prototype.hasOwnProperty.call(draft, 'skillTags')) patch.skillTags = cleanSkillTags(draft.skillTags)
  const hasMemory = Object.prototype.hasOwnProperty.call(draft, 'memory')
  const hasCapacity = Object.prototype.hasOwnProperty.call(draft, 'memoryCapacity')
  const oldMemory = normalizeMemoryText(old.memory)
  const oldCapacity = cleanMemoryCapacity(old.memoryCapacity)
  const capacity = hasCapacity ? cleanMemoryCapacity(draft.memoryCapacity) : oldCapacity
  if (hasMemory) {
    assertMemoryExpected(old, draft, '记忆已被其他操作更新，请刷新员工资料后重试；本次未保存，避免覆盖新的记忆')
    const memory = normalizeMemoryText(draft.memory)
    validateMemoryFits(memory, capacity)
    if (memory !== oldMemory) {
      patch.memory = memory
      patch.memoryUpdatedAt = nextMemoryStamp(old, now)
      patch.memoryVersion = memoryVersionOf(old) + 1
    }
    if (capacity !== oldCapacity || memory !== oldMemory) patch.memoryCapacity = capacity
  } else if (hasCapacity) {
    validateMemoryFits(oldMemory, capacity)
    if (capacity !== oldCapacity) patch.memoryCapacity = capacity
  }
  return patch
}

function employeeMemorySet(state, payload) {
  const emp = requireEmployee(state, payload && payload.employeeId)
  const isAppend = Object.prototype.hasOwnProperty.call(payload || {}, 'append') && payload.append !== undefined
  const current = normalizeMemoryText(emp.memory)
  const memoryCapacity = payload && payload.capacity !== undefined
    ? cleanMemoryCapacity(payload.capacity)
    : cleanMemoryCapacity(emp.memoryCapacity)
  let memory
  if (isAppend) {
    const incoming = normalizeMemoryText(payload.append)
    memory = [current, incoming].filter(Boolean).join('\n')
  } else {
    assertMemoryExpected(emp, payload, '记忆已被其他操作更新，请重新读取后再写入（本次未改动）')
    memory = normalizeMemoryText(payload && payload.text)
  }
  const used = validateMemoryFits(memory, memoryCapacity)
  const now = Date.now()
  const changed = memory !== current
  if (changed) {
    emp.memory = memory
    emp.memoryUpdatedAt = nextMemoryStamp(emp, now)
    emp.memoryVersion = memoryVersionOf(emp) + 1
  }
  emp.memoryCapacity = memoryCapacity
  emp.updatedAt = now
  return { employeeId: emp.id, used, capacity: memoryCapacity, memoryUpdatedAt: emp.memoryUpdatedAt, memoryVersion: memoryVersionOf(emp), mode: isAppend ? 'append' : 'replace' }
}

function employeeSave(state, payload) {
  const draft = (payload && payload.draft) || {}
  const now = Date.now()
  if (payload.isNew) {
    const fields = employeeFields(draft, now)
    if (state.employees.some(e => e.id === fields.id)) throw new CrewError('employee_id_duplicate', '员工 ID 已存在，请换一个 ID')
    const emp = { ...fields, handle: '', createdAt: now, updatedAt: now }
    state.employees.push(emp)
    return { id: emp.id, isNew: true }
  }
  const id = draft.id
  const idx = state.employees.findIndex(e => e.id === id)
  if (idx < 0) throw new CrewError('employee_not_found', '员工不存在', 404)
  const old = state.employees[idx]
  const patch = employeePatchFields(old, draft, now)
  state.employees[idx] = {
    ...old, ...patch, id: old.id, handle: old.handle || '', createdAt: old.createdAt || now, updatedAt: now,
  }
  if (state.runtimeFaults && typeof state.runtimeFaults === 'object') delete state.runtimeFaults[old.id]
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
  if (state.runtimeFaults && typeof state.runtimeFaults === 'object') delete state.runtimeFaults[emp.id]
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
    const memory = normalizeMemoryText(raw.memory)
    const memoryCapacity = cleanMemoryCapacity(raw.memoryCapacity)
    validateMemoryFits(memory, memoryCapacity)
    const importedFrom = raw.importedFrom && typeof raw.importedFrom === 'object' && typeof raw.importedFrom.kind === 'string' && raw.importedFrom.kind.trim()
      ? {
          kind: raw.importedFrom.kind.trim().slice(0, 40),
          ...(typeof raw.importedFrom.profile === 'string' && raw.importedFrom.profile.trim() ? { profile: raw.importedFrom.profile.trim().slice(0, 80) } : {}),
          importedAt: Number.isFinite(Number(raw.importedFrom.importedAt)) ? Number(raw.importedFrom.importedAt) : now,
        }
      : undefined
    added.push({
      id: nextId(state, 'emp'),
      handle: typeof raw.handle === 'string' ? raw.handle.trim().slice(0, 64) : '',
      name,
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '团队成员',
      color: typeof raw.color === 'string' && raw.color ? raw.color : EMP_COLORS[(state.employees.length + added.length) % EMP_COLORS.length],
      avatar: cleanAvatar(raw.avatar),
      soul: typeof raw.soul === 'string' ? raw.soul : '',
      model: cleanModel(raw.model),
      skills: cleanSkills(raw.skills),
      skillTags: cleanSkillTags(raw.skillTags),
      memory,
      memoryCapacity,
      // R26: preserve a valid historical memory timestamp on round-trip/import;
      // only missing/invalid timestamps fall back to the import time.
      memoryUpdatedAt: Number.isFinite(Number(raw.memoryUpdatedAt)) ? Number(raw.memoryUpdatedAt) : now,
      memoryVersion: Number.isInteger(Number(raw.memoryVersion)) && Number(raw.memoryVersion) >= 0 ? Number(raw.memoryVersion) : 0,
      ...(importedFrom ? { importedFrom } : {}),
      createdAt: now, updatedAt: now,
    })
  }
  if (!added.length) throw new CrewError('empty_import', '没有可导入的有效员工数据')
  state.employees.push(...added)
  return { imported: added.length, names: added.map(e => e.name) }
}

function cleanProjectWorkspacePath(p) {
  return String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '')
}

// E8: explicitly adopt an existing local project directory as a Crew project.
// Host validates that the path exists and resolves symlinks before calling this
// pure command. A project can be registered before any room is bound; later
// room.create/update can bind to it through the authoritative project list.
function projectRegister(state, payload) {
  const workspacePath = String(payload && payload.path || '').trim()
  if (!workspacePath) throw new CrewError('workspace_required', '请选择本机项目工作区目录')
  if (workspacePath.length > 1024) throw new CrewError('workspace_path_too_long', '项目工作区路径过长')
  if (!Array.isArray(state.projects)) state.projects = []
  const keyOf = p => cleanProjectWorkspacePath(p).toLowerCase()
  const key = keyOf(workspacePath)
  const existing = state.projects.find(p => keyOf(p.workspacePath) === key)
  if (existing) {
    if (payload && typeof payload.name === 'string' && payload.name.trim() && payload.name.trim().slice(0, 120) !== existing.name) {
      existing.name = payload.name.trim().slice(0, 120)
    }
    return { project: { id: existing.id, workspacePath: existing.workspacePath, name: existing.name || '' }, created: false }
  }
  const matchingRoom = state.rooms.find(r => keyOf(r.workspacePath) === key)
  // Dogfood finding: Host realpath on Windows uses backslashes; split on both
  // separators so the project id is proj-crew-sample, not a truncated path.
  const baseName = workspacePath.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || '项目工作区'
  let id = matchingRoom && matchingRoom.projectId ? matchingRoom.projectId : ''
  if (!id) {
    const slug = baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'project'
    let candidate = `proj-${slug}`
    let n = 1
    const taken = new Set([...state.projects.map(p => p.id), ...state.rooms.map(r => r.projectId).filter(Boolean)])
    while (taken.has(candidate)) candidate = `proj-${slug}-${++n}`
    id = candidate
  }
  const name = String(payload && payload.name || '').trim().slice(0, 120) || ''
  const now = Date.now()
  const project = { id, workspacePath, name, createdAt: now }
  state.projects.push(project)
  return { project: { id: project.id, workspacePath: project.workspacePath, name: project.name }, created: true }
}

function projectRename(state, payload) {
  const rawPath = String(payload && payload.path || '').trim()
  if (!rawPath) throw new CrewError('workspace_required', '缺少项目工作区路径')
  const name = String(payload && payload.name || '').trim().slice(0, 120)
  if (!name) throw new CrewError('project_name_required', '请填写项目名称')
  if (!Array.isArray(state.projects)) state.projects = []
  const keyOf = p => cleanProjectWorkspacePath(p).toLowerCase()
  const key = keyOf(rawPath)
  let entry = state.projects.find(p => keyOf(p.workspacePath) === key)
  const room = state.rooms.find(r => keyOf(r.workspacePath) === key)
  if (!entry && !room) throw new CrewError('project_not_found', '找不到要重命名的项目工作区', 404)
  if (!entry) {
    const baseName = rawPath.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || '项目工作区'
    let id = room.projectId || ''
    if (!id) {
      const slug = baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'project'
      let candidate = `proj-${slug}`
      let n = 1
      const taken = new Set([...state.projects.map(p => p.id), ...state.rooms.map(r => r.projectId).filter(Boolean)])
      while (taken.has(candidate)) candidate = `proj-${slug}-${++n}`
      id = candidate
    }
    entry = { id, workspacePath: room.workspacePath || rawPath, name, createdAt: Date.now() }
    state.projects.push(entry)
  } else {
    entry.name = name
  }
  return { project: { id: entry.id, workspacePath: entry.workspacePath, name: entry.name } }
}

// Remove a Crew project-workspace registration. This never deletes or writes
// the user's directory on disk. A workspace still bound to a room must be
// rebound first so rooms never end up pointing at an unregistered workspace.
function projectRemove(state, payload) {
  const rawPath = String(payload && payload.path || '').trim()
  if (!rawPath) throw new CrewError('workspace_required', '缺少项目工作区路径')
  if (!Array.isArray(state.projects)) state.projects = []
  const keyOf = p => cleanProjectWorkspacePath(p).toLowerCase()
  const key = keyOf(rawPath)
  const rooms = (Array.isArray(state.rooms) ? state.rooms : [])
    .filter(r => keyOf(r.workspacePath) === key)
  if (rooms.length) {
    const names = rooms.slice(0, 3).map(r => r.name || r.id).join('、')
    throw new CrewError(
      'project_in_use',
      `该项目工作区仍被 ${rooms.length} 个群聊绑定（${names}${rooms.length > 3 ? ' 等' : ''}），请先在群聊设置中改绑其他工作区，再删除项目工作区`,
      409,
    )
  }
  const index = state.projects.findIndex(p => keyOf(p.workspacePath) === key)
  if (index < 0) throw new CrewError('project_not_found', '找不到要删除的项目工作区', 404)
  const [removed] = state.projects.splice(index, 1)
  return {
    project: { id: removed.id, workspacePath: removed.workspacePath, name: removed.name || '' },
    removed: true,
  }
}

function skillSave(state, payload) {
  const draft = payload && payload.draft
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) throw new CrewError('skill_payload_invalid', '技能包内容必须是对象')
  const name = String(draft.name || '').trim().toLowerCase()
  if (!CUSTOM_SKILL_NAME_RE.test(name) || name.length > 64) {
    throw new CrewError('skill_name_invalid', '技能包名称必须由小写英文字母、数字或连字符组成（例如 vue-review）')
  }
  if (SKILL_LIBRARY.some(s => s.id === name || s.name === name)) {
    throw new CrewError('skill_name_reserved', `「${name}」是内置技能包名称，请换一个名称`)
  }
  const description = String(draft.description || '').trim().slice(0, 500)
  if (!description) throw new CrewError('skill_description_required', '请填写技能包简介')
  const body = String(draft.body ?? draft.content ?? '').trim().slice(0, 200000)
  if (!body) throw new CrewError('skill_body_required', '请填写技能包正文')
  const whenToUse = String(draft.whenToUse || '').trim().slice(0, 1000)
  const tags = cleanSkillTags(draft.tags)
  const version = String(draft.version || '1.0.0').trim().slice(0, 20) || '1.0.0'
  if (!Array.isArray(state.customSkills)) state.customSkills = []
  const index = state.customSkills.findIndex(s => s && s.name === name)
  const isNew = payload && payload.isNew === true
  if (isNew && index >= 0) throw new CrewError('skill_duplicate', `自定义技能包「${name}」已存在`)
  if (!isNew && index < 0) throw new CrewError('skill_not_found', `找不到自定义技能包：${name}`, 404)
  const now = Date.now()
  const existing = index >= 0 ? state.customSkills[index] : null
  const skill = {
    name, description, whenToUse, tags, version, body,
    createdAt: existing && Number.isFinite(Number(existing.createdAt)) ? Number(existing.createdAt) : now,
    updatedAt: now,
  }
  if (index >= 0) state.customSkills[index] = skill
  else state.customSkills.push(skill)
  return { name, created: !existing, skill }
}

function skillDelete(state, payload) {
  const name = String(payload && payload.name || '').trim().toLowerCase()
  if (!name) throw new CrewError('skill_name_required', '缺少要删除的技能包名称')
  if (!Array.isArray(state.customSkills)) state.customSkills = []
  const index = state.customSkills.findIndex(s => s && s.name === name)
  if (index < 0) throw new CrewError('skill_not_found', `找不到自定义技能包：${name}`, 404)
  state.customSkills.splice(index, 1)
  return { name, deleted: true }
}

const COMMANDS = {
  'view.set': viewSet,
  'room.select': roomSelect,
  'room.create': roomCreate,
  'room.update': roomUpdate,
  'room.roundDone': roomRoundDone,
  'room.summaryDone': roomSummaryDone,
  'room.branch': roomBranch,
  'message.send': messageSend,
  'message.status.add': statusAdd,
  'message.status.patch': statusPatch,
  'message.status.remove': statusRemove,
  'message.system.add': systemAdd,
  'message.reply': messageReply,
  'message.feedback': messageFeedback,
  'agent.fault.set': faultSet,
  'agent.fault.clear': faultClear,
  'usage.record': usageRecord,
  'task.save': taskSave,
  'task.delete': taskDelete,
  'employee.save': employeeSave,
  'employee.memory.set': employeeMemorySet,
  'employee.delete': employeeDelete,
  'library.import': libraryImport,
  'project.register': projectRegister,
  'project.rename': projectRename,
  'project.remove': projectRemove,
  'skill.save': skillSave,
  'skill.delete': skillDelete,
}

export const COMMAND_NAMES = Object.keys(COMMANDS)

export function applyCommand(state, command, payload = {}) {
  const handler = COMMANDS[command]
  if (!handler) throw new CrewError('unknown_command', `未知命令：${String(command)}`)
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new CrewError('invalid_payload', 'payload 必须是对象')
  const result = handler(state, payload)
  return { state, result: result || {} }
}
