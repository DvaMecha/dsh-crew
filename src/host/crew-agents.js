// E3/E4 orchestration: real DSH Agents for each employee × room.
// - one persistent DSH Session per (room, employee), persisted in agent-bindings.json
// - model/persona/skill scope applied per agent through Agent setup (agent.ctx)
// - room context delta injected on every turn so every member knows what others did
// - crew tools maintain .project/ knowledge and room task cards
// - transient status/tool messages are persisted only as room progress (not agent
//   memory); final replies carry the DSH session id + tool trace for the UI
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { MODEL_CATALOG } from './catalog.js'
import { CrewError, cleanSessionTokenPercent } from './domain.js'
import { SKILL_LIBRARY, cleanSkillTags, searchSkillEntries } from './skills.js'
import { DEFAULT_MEMORY_CAPACITY, memoryCharCount, normalizeMemoryText } from './memory.js'
import { DEFAULT_HANDOFF_LIMIT, normalizeHandoffLimit, parseHandoffMentions, roomAutoHandoff } from './handoff.js'
import { buildRoomDeltaContext } from './context.js'
import { generateRoomSummary, isNewTaskMessage, renderRoomSummary, summaryMessageStart } from './room-summary-ai.js'
import { DEFAULT_HITL_TIMEOUT_SEC, normalizeHitlTimeoutSec, normalizeQuestionAnswers, sanitizeHitlQuestions } from './hitl.js'
import { DECISION_LEVEL_LABELS, normalizeDecisionStatus } from './project-format.js'

const SUMMARY_CLEANUP_RETRY_MS = 1000

function truncate(s, n) {
  const str = String(s == null ? '' : s)
  return str.length > n ? `${str.slice(0, n - 1)}…` : str
}

function formatError(err) {
  if (!err) return '未知错误'
  if (typeof err === 'string') return err
  if (typeof err.message === 'string' && err.message) return err.message
  if (typeof err.reason === 'string' && err.reason) return err.reason
  try { return JSON.stringify(err).slice(0, 400) } catch { return String(err) }
}

function isContextOverflowError(err) {
  const seen = new Set()
  const parts = []
  let cur = err
  for (let i = 0; cur && i < 6; i++) {
    if (typeof cur === 'string') { parts.push(cur); break }
    if (typeof cur !== 'object' || seen.has(cur)) break
    seen.add(cur)
    parts.push(String(cur.message || ''))
    if (cur.code) parts.push(String(cur.code))
    if (cur.type) parts.push(String(cur.type))
    cur = cur.cause || cur.error || null
  }
  parts.push(String(err || ''))
  const text = parts.join(' ')
  return /context_length_exceeded|context length exceeded|prompt is too long|exceeds (?:the )?model'?s context window|maximum context length|too many tokens/i.test(text)
}

function workspaceKeyOf(p) {
  const raw = String(p || '').trim()
  if (!raw) return ''
  try {
    let s = resolve(raw).replace(/\\/g, '/')
    if (process.platform === 'win32') s = s.toLowerCase()
    return s
  } catch { return raw.replace(/\\/g, '/').replace(/\/+$/, '') }
}

function labelForEndReason(reason) {
  const kind = reason && reason.kind ? String(reason.kind) : ''
  switch (kind) {
    case 'completed': return '完成'
    case 'blocked': return '被阻止（blocked）'
    case 'max-tokens': return '达到输出上限（max-tokens）'
    case 'interrupted': return '被中断（interrupted）'
    case 'aborted': return '已中止'
    case 'error': return '模型错误'
    case '': return '缺少结束事件'
    default: return kind
  }
}

function messageText(message) {
  const blocks = message && Array.isArray(message.content) ? message.content : []
  return blocks.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('').trim()
}

function messageReasoning(message) {
  const blocks = message && Array.isArray(message.content) ? message.content : []
  return blocks.filter(b => b && b.type === 'reasoning' && typeof b.text === 'string').map(b => b.text).join('\n\n').trim()
}

function summarizeArgs(raw) {
  if (!raw) return ''
  try {
    const obj = JSON.parse(String(raw))
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const entries = Object.entries(obj).slice(0, 2)
      return entries.map(([k, v]) => `${k}=${truncate(typeof v === 'string' ? v : JSON.stringify(v), 48)}`).join(' ')
    }
  } catch { /* not JSON */ }
  return truncate(raw, 80)
}

function clock(ts) {
  try {
    return new Date(ts || Date.now()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  } catch { return '' }
}

function emptyUsage() {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }
}

function collectUsage(events) {
  const total = emptyUsage()
  for (const ev of events || []) {
    if (ev.type !== 'assistant/message') continue
    const usage = ev.data && ev.data.usage
    if (!usage || typeof usage !== 'object') continue
    const input = Number(usage.inputTokens) || 0
    const output = Number(usage.outputTokens) || 0
    total.inputTokens += input
    total.outputTokens += output
    total.totalTokens += Number(usage.totalTokens) >= 0 && Number.isFinite(Number(usage.totalTokens)) ? Number(usage.totalTokens) : (input + output)
    total.cacheReadTokens += Number(usage.cacheReadTokens) || 0
    total.cacheWriteTokens += Number(usage.cacheWriteTokens) || 0
    total.reasoningTokens += Number(usage.reasoningTokens) || 0
  }
  return total
}

// Best available estimate of the context size after this turn: the last
// assistant message's request usage (input + generated output). It is only a
// rotation heuristic; the model remains authoritative.
function latestContextTokens(events, fallbackUsage) {
  let latest = 0
  for (const ev of events || []) {
    if (ev.type !== 'assistant/message') continue
    const usage = ev.data && ev.data.usage
    if (!usage || typeof usage !== 'object') continue
    const input = Number(usage.inputTokens) || 0
    const output = Number(usage.outputTokens) || 0
    if (input > 0) latest = input + output
  }
  if (latest > 0) return latest
  return Math.max(0, Number(fallbackUsage && fallbackUsage.inputTokens) || 0) + Math.max(0, Number(fallbackUsage && fallbackUsage.outputTokens) || 0)
}

function stringTool({ name, description, properties = {}, required = [], execute }) {
  return {
    name,
    description,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties,
      ...(required.length ? { required } : {}),
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value == null ? '' : value) }],
    },
    async execute(args, exec) {
      return await execute(args && typeof args === 'object' ? args : {}, exec)
    },
  }
}

export class CrewOrchestrator {
  constructor({ ctx, store, pk, memory = null, dataDir, logger }) {
    this.ctx = ctx
    this.store = store
    this.pk = pk
    this.memory = memory
    this.logger = logger
    this.dataDir = dataDir
    this.bindingsFile = join(dataDir, 'agent-bindings.json')
    this.bindings = { version: 1, bindings: {}, archives: [], summaryCleanup: [], statusCleanup: [] }
    this.roomMaintenance = new Map()
    this.summaryFailureNotified = new Set()
    this.summaryCleanupTimer = null
    this.statusRemoveRetries = new Map()
    this.maintenanceEpoch = 0
    this.handles = new Map() // key -> { handle, fingerprint, sessionId }
    this.queues = new Map() // key -> pending tasks
    this.loops = new Map() // key -> drain promise
    this.active = new Map() // key -> current run
    this.runsBySession = new Map() // sessionId -> run
    this.chains = new Map() // E6/R12: chainId -> { id, roomId, limit, handoffs, active, human, ... }
    this.pendingHitl = new Map() // E6.5: requestId -> pending approval/question entry (process-local)
    this.disposed = false
    // R07: reset/unload advances the epoch; queued/running turns from an older
    // epoch are cancelled and may not write replies, faults, status or usage.
    this.epoch = 0
    this.#loadBindings()
    if (Array.isArray(this.bindings.summaryCleanup) && this.bindings.summaryCleanup.length) this.#scheduleSummaryCleanupRetry()
    this.#restoreStatusCleanupRetries()
  }

  #warn(text) {
    try { this.logger?.warn?.(`[dsh-crew] ${text}`) } catch { /* ignore */ }
  }

  #loadBindings() {
    try {
      if (!existsSync(this.bindingsFile)) return
      const parsed = JSON.parse(readFileSync(this.bindingsFile, 'utf8'))
      if (parsed && parsed.bindings && typeof parsed.bindings === 'object') {
        this.bindings = {
          version: 1, bindings: parsed.bindings,
          archives: Array.isArray(parsed.archives) ? parsed.archives : [],
          summaryCleanup: Array.isArray(parsed.summaryCleanup) ? parsed.summaryCleanup : [],
          statusCleanup: Array.isArray(parsed.statusCleanup) ? parsed.statusCleanup : [],
        }
      }
    } catch (err) { this.#warn(`bindings load failed: ${formatError(err)}`) }
  }

  #saveBindings() {
    try {
      mkdirSync(dirname(this.bindingsFile), { recursive: true })
      const tmp = `${this.bindingsFile}.tmp-${process.pid}`
      writeFileSync(tmp, `${JSON.stringify(this.bindings, null, 2)}\n`, 'utf8')
      renameSync(tmp, this.bindingsFile)
    } catch (err) { this.#warn(`bindings save failed: ${formatError(err)}`) }
  }

  #key(roomId, employeeId) { return `${roomId}:${employeeId}` }
  #getBinding(key) { return this.bindings.bindings[key] || null }
  #setBinding(key, value) {
    this.bindings.bindings[key] = { ...(this.bindings.bindings[key] || {}), ...value }
    this.#saveBindings()
  }

  #queueSummaryCleanup({ workspacePath, path, roomId = '', verify = false }) {
    if (!workspacePath || !path) return
    const list = Array.isArray(this.bindings.summaryCleanup) ? this.bindings.summaryCleanup : []
    const workspaceKey = workspaceKeyOf(workspacePath)
    const existing = list.find(e => e && e.path === path && workspaceKeyOf(e.workspacePath) === workspaceKey)
    if (existing) {
      if (verify) existing.verify = true
      existing.updatedAt = Date.now()
    } else {
      list.push({ workspacePath, path, roomId, verify: Boolean(verify), attempts: 0, createdAt: Date.now() })
    }
    this.bindings.summaryCleanup = list
    this.#saveBindings()
  }

  #dropSummaryCleanup(workspacePath, path) {
    const list = Array.isArray(this.bindings.summaryCleanup) ? this.bindings.summaryCleanup : []
    const workspaceKey = workspaceKeyOf(workspacePath)
    const next = list.filter(e => !(e && e.path === path && workspaceKeyOf(e.workspacePath) === workspaceKey))
    if (next.length !== list.length) {
      this.bindings.summaryCleanup = next
      this.#saveBindings()
    }
  }

  #scheduleSummaryCleanupRetry(ms = SUMMARY_CLEANUP_RETRY_MS) {
    if (this.disposed || this.summaryCleanupTimer) return
    this.summaryCleanupTimer = setTimeout(() => {
      this.summaryCleanupTimer = null
      this.#retryPendingSummaryCleanup().catch(err => this.#warn(`pending summary cleanup retry failed: ${formatError(err)}`))
    }, Math.max(50, Number(ms) || SUMMARY_CLEANUP_RETRY_MS))
    if (typeof this.summaryCleanupTimer.unref === 'function') this.summaryCleanupTimer.unref()
  }

  async #compensateOrphanSummary({ workspacePath, path, roomId, verify = false }) {
    try {
      await this.pk.removeGroupSummary(workspacePath, path)
      this.#dropSummaryCleanup(workspacePath, path)
      return true
    } catch (err) {
      this.#warn(`remove orphan summary failed, queued for retry: ${formatError(err)}`)
      this.#queueSummaryCleanup({ workspacePath, path, roomId, verify })
      this.#scheduleSummaryCleanupRetry()
      return false
    }
  }

  async #summaryRegistrationStatus(roomId, path, workspacePath) {
    const targetWorkspaceKey = workspaceKeyOf(workspacePath)
    let lastError = null
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const latest = await this.store.snapshot()
        const latestRoom = latest.state.rooms.find(r => r.id === roomId)
        return {
          known: true,
          registered: Boolean(latestRoom && latestRoom.summaryLastPath === path
            && workspaceKeyOf(latestRoom.workspacePath) === targetWorkspaceKey),
        }
      } catch (err) {
        lastError = err
        if (attempt < 2) await new Promise(resolveWait => setTimeout(resolveWait, 25 * (attempt + 1)))
      }
    }
    this.#warn(`verify summary registration failed after retries: ${formatError(lastError)}`)
    return { known: false, registered: false }
  }

  // Delayed, persistent compensation for summary archives whose registration
  // state could not be confirmed or whose safe deletion failed. Unknown state
  // is never deleted blindly: entries with verify=true re-read state first.
  async #retryPendingSummaryCleanup() {
    if (this.disposed) return
    const list = Array.isArray(this.bindings.summaryCleanup) ? [...this.bindings.summaryCleanup] : []
    if (!list.length) return
    const keep = []
    let changed = false
    for (const entry of list) {
      if (!entry || !entry.workspacePath || !entry.path) { changed = true; continue }
      if (entry.verify) {
        let snap = null
        try { snap = await this.store.snapshot() } catch (err) {
          this.#warn(`verify pending summary cleanup failed: ${formatError(err)}`)
          keep.push({ ...entry, attempts: (Number(entry.attempts) || 0) + 1, updatedAt: Date.now() })
          changed = true
          continue
        }
        const entryWorkspaceKey = workspaceKeyOf(entry.workspacePath)
        const registered = (snap.state.rooms || []).some(r => r && r.summaryLastPath === entry.path
          && workspaceKeyOf(r.workspacePath) === entryWorkspaceKey)
        if (registered) { changed = true; continue }
      }
      try {
        await this.pk.removeGroupSummary(entry.workspacePath, entry.path)
        changed = true
      } catch (err) {
        this.#warn(`pending summary cleanup failed: ${formatError(err)}`)
        keep.push({ ...entry, verify: false, attempts: (Number(entry.attempts) || 0) + 1, lastError: formatError(err), updatedAt: Date.now() })
        changed = true
      }
    }
    if (changed) {
      this.bindings.summaryCleanup = keep
      this.#saveBindings()
    }
    if (keep.length && keep.some(e => (Number(e.attempts) || 0) < 5)) {
      const minAttempts = Math.min(...keep.map(e => Number(e.attempts) || 0))
      this.#scheduleSummaryCleanupRetry(SUMMARY_CLEANUP_RETRY_MS * Math.max(1, Math.min(5, minAttempts + 1)))
    }
  }

  async #saveMemory(employeeId, payload) {
    const out = await this.store.command('employee.memory.set', { employeeId, ...payload })
    if (this.memory) {
      try { this.memory.syncFromState(out.state) } catch (err) { this.#warn(`memory file sync failed: ${formatError(err)}`) }
    }
    return out.result
  }

  // ── model catalog / availability ──────────────────────────────────────────
  async getCatalog() {
    try {
      const mc = this.ctx.get('modelController')
      if (mc && typeof mc.catalog === 'function') {
        const cat = await mc.catalog()
        const groups = (cat.groups || []).map(g => ({
          id: g.id,
          name: g.name || g.id,
          models: (g.models || []).map(m => ({
            id: m.id,
            name: m.name || m.id,
            ...(m.reasoning ? {
              reasoning: {
                efforts: (m.reasoning.efforts || []).map(e => ({ id: e.id, name: e.name || e.id })),
                defaultEffort: m.reasoning.defaultEffort,
              },
            } : {}),
          })),
        }))
        return { source: 'dsh', groups, default: cat.default || null, failures: cat.failures || [] }
      }
    } catch (err) {
      this.#warn(`model catalog unavailable: ${formatError(err)}`)
    }
    return {
      source: 'fallback',
      groups: MODEL_CATALOG.map(g => ({ id: g.id, name: g.name, models: g.models.map(m => ({ id: m.id, name: m.name })) })),
      default: null, failures: [],
    }
  }

  #modelEntry(catalog, binding) {
    if (!binding || !binding.provider || !binding.model) return null
    const group = (catalog.groups || []).find(g => g.id === binding.provider)
    const model = group && (group.models || []).find(m => m.id === binding.model)
    return group && model ? { group, model } : null
  }

  availabilityFor(emp, state, catalog) {
    const entry = this.#modelEntry(catalog, emp.model)
    if (!entry) {
      const b = emp.model || {}
      return { ok: false, reason: `模型 ${b.provider || '?'} / ${b.model || '?'} 不在当前 DSH 模型目录中` }
    }
    const fault = state.runtimeFaults && state.runtimeFaults[emp.id]
    if (fault) return { ok: false, fault: true, reason: `调用故障：${fault.reason}` }
    return { ok: true, providerName: entry.group.name, modelName: entry.model.name, reason: '' }
  }

  async #availabilitySnapshot() {
    const snap = await this.store.snapshot()
    const catalog = await this.getCatalog()
    const availability = {}
    for (const emp of snap.state.employees) availability[emp.id] = this.availabilityFor(emp, snap.state, catalog)
    return { state: snap.state, catalog, availability }
  }

  async getModelsPayload() {
    const { catalog, availability } = await this.#availabilitySnapshot()
    try { await this.cleanupNativeSidebar() } catch { /* best effort */ }
    return { catalog, availability, agents: true, permissions: await this.getPermissionCatalog() }
  }

  async getPermissionCatalog() {
    try {
      const pp = this.ctx.get('permissionPresets')
      if (pp && typeof pp.catalog === 'function') {
        const cat = pp.catalog()
        return {
          available: true,
          defaultPreset: String(cat.defaultPreset || ''),
          options: (cat.options || []).map(o => ({
            value: String(o.value), name: String(o.name || o.value), description: o.description ? String(o.description) : '',
          })),
        }
      }
    } catch (err) { this.#warn(`permission catalog unavailable: ${formatError(err)}`) }
    return { available: false, defaultPreset: '', options: [] }
  }

  async availableEmployeeIds() {
    // A runtime fault grays the avatar in the UI, but the model route is still
    // listed, so the user may retry. A successful retry clears the fault.
    const snap = await this.store.snapshot()
    const catalog = await this.getCatalog()
    return snap.state.employees.filter(emp => Boolean(this.#modelEntry(catalog, emp.model))).map(emp => emp.id)
  }

  // ── queueing / cancellation ───────────────────────────────────────────────
  activeTurns() {
    const out = []
    for (const run of this.active.values()) {
      out.push({ roomId: run.roomId, employeeId: run.employeeId, status: 'running' })
    }
    for (const list of this.queues.values()) {
      for (const task of list) out.push({ roomId: task.roomId, employeeId: task.employeeId, status: 'queued' })
    }
    return out
  }

  async handleUserMessage(roomId, text, result) {
    const targets = result && Array.isArray(result.targets) ? result.targets : []
    const snap = await this.store.snapshot()
    const room = snap.state.rooms.find(r => r.id === roomId)
    if (!targets.length) {
      // A plain "开始新任务/新阶段" message may @ nobody (or only unavailable
      // employees). The stage command must still summarize and rotate all.
      if (room && isNewTaskMessage(text)) {
        this.#scheduleRoomMaintenance({ roomId, human: true, newTask: true })
      }
      return []
    }
    const configured = normalizeHandoffLimit(room && room.handoffLimit, DEFAULT_HANDOFF_LIMIT)
    // Human-explicit mentions always run and do not consume the handoff budget.
    // `handoffs` counts AI-to-AI transfer events after this human message; one
    // reply that mentions several colleagues counts once for that reply.
    const chain = {
      id: randomUUID(), roomId, limit: configured, handoffs: 0, active: 0, createdAt: Date.now(),
      human: true, newTask: isNewTaskMessage(text),
    }
    this.chains.set(chain.id, chain)
    const started = []
    for (const target of targets) {
      this.enqueueTurn({
        roomId, employeeId: target.id, employeeName: target.name,
        userText: text, userMessageId: result.messageId || null, depth: 0, via: 'human',
      }, chain)
      started.push(target.id)
    }
    return started
  }

  enqueueTurn(task, chainArg = null) {
    if (this.disposed) return
    if (chainArg && this.chains.get(chainArg.id) !== chainArg) return
    task.epoch = this.epoch
    let chain = chainArg
    if (!chain) {
      // Direct enqueue (tests / single-turn callers): one ad-hoc chain that
      // still allows bounded auto handoff from this employee's reply.
      chain = {
        id: randomUUID(), roomId: task.roomId, limit: DEFAULT_HANDOFF_LIMIT, handoffs: 0,
        active: 0, createdAt: Date.now(),
      }
      this.chains.set(chain.id, chain)
    }
    if (!Number.isInteger(task.depth)) task.depth = 0
    if (!task.chainId) task.chainId = chain.id
    chain.active = (chain.active || 0) + 1
    const key = this.#key(task.roomId, task.employeeId)
    if (!this.queues.has(key)) this.queues.set(key, [])
    this.queues.get(key).push(task)
    if (this.loops.has(key)) return
    const loop = (async () => {
      try {
        while (true) {
          if (this.disposed) break
          const queue = this.queues.get(key)
          if (!queue || queue.length === 0) break
          const next = queue.shift()
          if (next.epoch !== this.epoch) { this.#releaseChain(next); continue }
          await this.#runTurn(next)
        }
      } finally {
        this.loops.delete(key)
        const queue = this.queues.get(key)
        if (queue && queue.length === 0) this.queues.delete(key)
      }
    })()
    this.loops.set(key, loop)
  }

  cancel(roomId, employeeId) {
    let cancelled = 0
    for (const [key, queue] of [...this.queues.entries()]) {
      const [r, e] = key.split(':')
      if (r !== roomId || (employeeId && e !== employeeId)) continue
      const keep = []
      for (const task of queue) {
        if (employeeId && task.employeeId !== employeeId) keep.push(task)
        else { cancelled += 1; this.#releaseChain(task) }
      }
      if (keep.length) this.queues.set(key, keep)
      else this.queues.delete(key)
    }
    for (const run of [...this.active.values()]) {
      if (run.roomId !== roomId || (employeeId && run.employeeId !== employeeId)) continue
      try {
        run.cancelled = true
        if (run.agent && typeof run.agent.cancel === 'function') run.agent.cancel({ kind: 'user' })
        cancelled += 1
      } catch (err) { this.#warn(`cancel failed: ${formatError(err)}`) }
    }
    for (const entry of [...this.pendingHitl.values()]) {
      if (entry.roomId !== roomId || (employeeId && entry.employeeId !== employeeId)) continue
      try { entry.cancelByStop() } catch { /* ignore */ }
    }
    return { cancelled }
  }

  disposeAll() {
    this.disposed = true
    this.epoch += 1
    this.maintenanceEpoch += 1
    this.#clearStatusRemoveRetries()
    if (this.summaryCleanupTimer) { try { clearTimeout(this.summaryCleanupTimer) } catch { /* ignore */ } this.summaryCleanupTimer = null }
    this.roomMaintenance.clear()
    this.summaryFailureNotified.clear()
    // Stop accepting/starting queued turns and drop pending work first.
    for (const list of this.queues.values()) for (const task of list) this.#releaseChain(task)
    this.queues.clear()
    this.chains.clear()
    for (const run of this.active.values()) {
      run.abandoned = true
      try { run.cancelled = true; run.agent?.cancel?.({ kind: 'user' }) } catch { /* ignore */ }
    }
    for (const rec of this.handles.values()) {
      try { rec.handle?.dispose?.() } catch { /* ignore */ }
    }
    for (const entry of [...this.pendingHitl.values()]) {
      try { entry.cancelByStop() } catch { /* ignore */ }
    }
    this.pendingHitl.clear()
    this.runsBySession.clear()
    this.handles.clear()
    this.chains.clear()
  }

  // R07: state.reset stop protocol. Advance the epoch, cancel queued/running
  // turns and pending HITL, dispose live handles, and cut Crew's persisted
  // session bindings so the next turn uses a fresh DSH Session. DSH's own
  // session history is never deleted here.
  resetForNewState() {
    this.epoch += 1
    this.maintenanceEpoch += 1
    this.#clearStatusRemoveRetries()
    this.roomMaintenance.clear()
    this.summaryFailureNotified.clear()
    for (const list of this.queues.values()) for (const task of list) this.#releaseChain(task)
    this.queues.clear()
    this.chains.clear()
    for (const run of this.active.values()) {
      run.abandoned = true
      try { run.cancelled = true; run.agent?.cancel?.({ kind: 'user' }) } catch { /* ignore */ }
    }
    for (const [id, entry] of [...this.pendingHitl.entries()]) {
      this.pendingHitl.delete(id)
      try { entry.cancelByStop() } catch { /* ignore */ }
    }
    for (const rec of this.handles.values()) {
      try { rec.handle?.dispose?.() } catch { /* ignore */ }
    }
    this.handles.clear()
    this.runsBySession.clear()
    const pendingSummaryCleanup = Array.isArray(this.bindings.summaryCleanup) ? this.bindings.summaryCleanup : []
    const pendingStatusCleanup = Array.isArray(this.bindings.statusCleanup) ? this.bindings.statusCleanup : []
    this.bindings = { version: 1, bindings: {}, archives: [], summaryCleanup: pendingSummaryCleanup, statusCleanup: pendingStatusCleanup }
    this.#saveBindings()
    this.#restoreStatusCleanupRetries()
    return { epoch: this.epoch }
  }

  #isObsolete(run) {
    return Boolean(this.disposed || !run || run.abandoned || run.epoch !== this.epoch)
  }

  #releaseChain(task) {
    if (!task || !task.chainId) return null
    const chain = this.chains.get(task.chainId)
    if (!chain) return null
    chain.active = Math.max(0, (chain.active || 0) - 1)
    if (chain.active === 0) {
      this.chains.delete(task.chainId)
      return chain
    }
    return null
  }

  async waitForRoomMaintenance(roomId = null) {
    for (let i = 0; i < 100; i++) {
      const jobs = roomId ? [this.roomMaintenance.get(roomId)].filter(Boolean) : [...this.roomMaintenance.values()]
      if (!jobs.length) return
      await Promise.allSettled(jobs)
      await new Promise(resolveWait => setTimeout(resolveWait, 0))
    }
  }

  // ── E6.5 human-in-the-loop: AI questions + DSH approval requests ──────────
  #isCrewAgent(agent) {
    const sid = agent && agent.session && agent.session.id
    if (!sid) return false
    if (this.runsBySession.has(sid)) return true
    for (const rec of this.handles.values()) if (rec.sessionId === sid) return true
    return Object.values(this.bindings.bindings).some(b => b && b.sessionId === sid)
  }

  async #hitlContextForAgent(agent) {
    const sid = agent && agent.session && agent.session.id
    if (!sid) return null
    let roomId = null
    let employeeId = null
    const run = this.runsBySession.get(sid)
    if (run) { roomId = run.roomId; employeeId = run.employeeId }
    if (!roomId) {
      for (const rec of this.handles.values()) {
        if (rec.sessionId === sid) { roomId = rec.roomId || null; employeeId = rec.employeeId || null; break }
      }
    }
    if (!roomId) {
      const entry = Object.entries(this.bindings.bindings).find(([, b]) => b && b.sessionId === sid)
      if (entry) { const [r, e] = entry[0].split(':'); roomId = r; employeeId = e }
    }
    if (!roomId || !employeeId) return null
    const snap = await this.store.snapshot()
    const room = snap.state.rooms.find(r => r.id === roomId)
    const emp = snap.state.employees.find(e => e.id === employeeId)
    if (!room || !emp) return null
    return { roomId, employeeId, employeeName: emp.name, room, sessionId: sid }
  }

  pendingRequests() {
    return [...this.pendingHitl.values()].map(e => {
      const base = {
        id: e.id, kind: e.kind, roomId: e.roomId, employeeId: e.employeeId, employeeName: e.employeeName,
        sessionId: e.sessionId, createdAt: e.createdAt, expiresAt: e.expiresAt, timeoutSec: e.timeoutSec,
      }
      if (e.kind === 'approval') return { ...base, toolName: e.toolName, reason: e.reason, callId: e.callId }
      return { ...base, questions: e.questions }
    })
  }

  // Waterfall listeners registered at the Host root in index.js. Requests from
  // non-Crew DSH sessions delegate to the built-in/native answerers unchanged.
  async approvalAnswerer(req, next) {
    if (!this.#isCrewAgent(req && req.agent)) return next()
    try {
      return await this.#requestHitlApproval(req)
    } catch (err) {
      this.#warn(`approval answerer failed: ${formatError(err)}`)
      return 'unavailable'
    }
  }

  async questionAnswerer(req, next) {
    if (!this.#isCrewAgent(req && req.agent)) return next()
    return await this.#requestHitlQuestion(req)
  }

  async #requestHitlApproval(req) {
    const info = await this.#hitlContextForAgent(req.agent)
    if (!info) return 'unavailable'
    if (req.signal && req.signal.aborted) return 'cancelled'
    const { roomId, employeeId, employeeName, room, sessionId } = info
    const timeoutSec = normalizeHitlTimeoutSec(room.hitlTimeoutSec, DEFAULT_HITL_TIMEOUT_SEC)
    const createdAt = Date.now()
    const expiresAt = timeoutSec > 0 ? createdAt + timeoutSec * 1000 : null
    const toolName = String(req.toolName || 'tool')
    const reason = String(req.reason || (req.displayReason && (req.displayReason.zh || req.displayReason.en)) || '')
    const id = randomUUID()
    let settled = false
    let timer = null
    let resolveFn = null
    const promise = new Promise(resolve => { resolveFn = resolve })
    const cleanup = () => {
      if (timer) { clearTimeout(timer); timer = null }
      if (req.signal && typeof req.signal.removeEventListener === 'function') req.signal.removeEventListener('abort', onAbort)
      this.pendingHitl.delete(id)
    }
    const finish = (outcome, notice) => {
      if (settled) return false
      settled = true
      cleanup()
      resolveFn(outcome)
      if (notice) this.#addSystem(roomId, notice, 'info', 1).catch(() => {})
      return true
    }
    const onAbort = () => { finish('cancelled', null) }
    if (req.signal && typeof req.signal.addEventListener === 'function') req.signal.addEventListener('abort', onAbort, { once: true })
    if (expiresAt) {
      timer = setTimeout(() => {
        finish('rejected', `⏱ ${employeeName} 的权限请求等待超时（${timeoutSec} 秒），按拒绝处理：${toolName}`)
      }, timeoutSec * 1000)
    }
    const entry = {
      id, kind: 'approval', roomId, employeeId, employeeName, sessionId, createdAt, expiresAt, timeoutSec,
      toolName, reason, callId: req.callId || null,
      settle: decision => {
        const allow = decision === 'allow' || decision === 'allowed-once'
        return finish(allow ? 'allowed-once' : 'rejected', `${allow ? '✅ 已允许一次' : '⛔ 已拒绝'}：${employeeName} 的权限请求（${toolName}${reason ? ' · ' + reason : ''}）`)
      },
      cancelByStop: () => { finish('cancelled', null) },
    }
    this.pendingHitl.set(id, entry)
    await this.#addSystem(roomId, `⏳ ${employeeName} 请求权限：${toolName}${reason ? ' · ' + reason : ''}（等待 ${timeoutSec > 0 ? timeoutSec + ' 秒' : '回答'}）`, 'info', 1)
    return promise
  }

  async #requestHitlQuestion(req) {
    const info = await this.#hitlContextForAgent(req.agent)
    if (!info) throw new Error('无法定位这条询问所属的 Crew 房间/员工')
    const { roomId, employeeId, employeeName, room, sessionId } = info
    if (req.signal && req.signal.aborted) throw new Error('等待你的回答已取消')
    const timeoutSec = normalizeHitlTimeoutSec(room.hitlTimeoutSec, DEFAULT_HITL_TIMEOUT_SEC)
    const createdAt = Date.now()
    const expiresAt = timeoutSec > 0 ? createdAt + timeoutSec * 1000 : null
    const questions = sanitizeHitlQuestions(req.questions)
    const id = randomUUID()
    let settled = false
    let timer = null
    let resolveFn = null
    let rejectFn = null
    const promise = new Promise((resolve, reject) => { resolveFn = resolve; rejectFn = reject })
    // R15: cancellation/timeout can settle this promise while the initial
    // system notice is still being written (before the async function returns
    // the promise to its caller). Attach a no-op rejection handler immediately
    // so such an early rejection is never reported as unhandled; the caller
    // still receives the original promise and its rejection.
    promise.catch(() => {})
    const cleanup = () => {
      if (timer) { clearTimeout(timer); timer = null }
      if (req.signal && typeof req.signal.removeEventListener === 'function') req.signal.removeEventListener('abort', onAbort)
      this.pendingHitl.delete(id)
    }
    const fail = (message, notice) => {
      if (settled) return false
      settled = true
      cleanup()
      rejectFn(new Error(message))
      if (notice) this.#addSystem(roomId, notice, 'info', 1).catch(() => {})
      return true
    }
    const onAbort = () => { fail('等待你的回答已取消', null) }
    if (req.signal && typeof req.signal.addEventListener === 'function') req.signal.addEventListener('abort', onAbort, { once: true })
    if (expiresAt) {
      timer = setTimeout(() => {
        fail(
          `等待你的回答超时（${timeoutSec} 秒），未收到回答。不要假设用户已回答或同意；请说明当前假设并继续，或把需要用户决定的问题写在最终回复里。`,
          `⏱ ${employeeName} 的询问等待超时（${timeoutSec} 秒），未收到回答`,
        )
      }, timeoutSec * 1000)
    }
    const entry = {
      id, kind: 'question', roomId, employeeId, employeeName, sessionId, createdAt, expiresAt, timeoutSec, questions,
      settle: answers => {
        if (settled) return false
        settled = true
        cleanup()
        resolveFn({ answers })
        this.#addSystem(roomId, `✅ 已回复 ${employeeName} 的询问`, 'info', 1).catch(() => {})
        return true
      },
      cancelByStop: () => { fail('员工本轮工作已停止，询问已取消', null) },
    }
    this.pendingHitl.set(id, entry)
    await this.#addSystem(roomId, `❓ ${employeeName} 向你提问，等待回答（${timeoutSec > 0 ? '最多 ' + timeoutSec + ' 秒' : '一直等待'}）`, 'info', 1)
    return promise
  }

  answerHitl(id, payload) {
    const entry = this.pendingHitl.get(String(id || ''))
    if (!entry) throw new CrewError('hitl_not_found', '该询问或权限请求已结束或不存在', 404)
    if (entry.kind === 'approval') {
      const p = payload || {}
      const decision = p.decision === 'allow' || p.allow === true || p.outcome === 'allowed-once' ? 'allow' : 'reject'
      if (!entry.settle(decision)) throw new CrewError('hitl_already_resolved', '该权限请求已结束', 409)
      return { resolved: true, kind: 'approval', outcome: decision === 'allow' ? 'allowed-once' : 'rejected' }
    }
    const answers = normalizeQuestionAnswers(entry.questions, payload && payload.answers)
    if (!entry.settle(answers)) throw new CrewError('hitl_already_resolved', '该询问已结束', 409)
    return { resolved: true, kind: 'question' }
  }

  // Crew's own write tools participate in DSH's approval policy/seam: under
  // ask they pause for the same human decision path; under never the DSH
  // service rejects before prompting. There is no Crew-specific allow-always.
  #roomHasFullAccess(room, agent) {
    let preset = typeof (room && room.permissionPreset) === 'string' ? room.permissionPreset.trim() : ''
    const pp = this.ctx.get('permissionPresets')
    if (!preset && pp && typeof pp.current === 'function' && agent && agent.session) {
      try { preset = String(pp.current(agent.session) || '').trim() } catch { /* fall through */ }
    }
    if (!preset) return false
    // Full access is exactly sandbox=danger-full-access + approval=never.
    // A custom preset may use the danger sandbox but still require approval
    // (ask/required); skipping HITL there would bypass DSH policy. Unknown or
    // unresolvable presets are fail-closed (keep approval required).
    if (!pp || typeof pp.resolve !== 'function') return false
    try {
      const spec = pp.resolve(preset)
      return Boolean(spec && spec.sandbox === 'danger-full-access' && spec.approval === 'never')
    } catch { return false }
  }

  async #requireCrewApproval(exec, toolName, reason, room) {
    const agent = exec && exec.agent
    let liveRoom = room
    try {
      if (room && room.id) {
        const snap = await this.store.snapshot()
        liveRoom = (snap.state.rooms || []).find(r => r.id === room.id) || room
      }
    } catch { /* fall back to the room snapshot captured by the tool closure */ }
    // DSH 的完全权限预设是 sandbox=danger-full-access + approval=never。
    // 原生工具在完全权限下不需要再问；Crew 写入工具若仍调用 approval.request，
    // 会命中 never 策略被确定性拒绝，表现为“已设置危险权限但写入授权被拒绝”。
    if (this.#roomHasFullAccess(liveRoom, agent)) return
    const approval = this.ctx.get('approval')
    if (!approval || typeof approval.request !== 'function') {
      throw new Error(`DSH 审批服务不可用，无法执行写入工具 ${toolName}（fail-closed）`)
    }
    if (!agent) throw new Error(`工具 ${toolName} 缺少 Agent 上下文，无法请求 DSH 权限`)
    let outcome
    try {
      outcome = await approval.request({
        agent, toolName, ...(exec && (exec.callId || exec.toolCallId) ? { callId: exec.callId || exec.toolCallId } : {}),
        reason: `${reason}（Crew 工具权限，遵循当前 DSH 审批策略）`,
      })
    } catch (err) {
      throw new Error(`DSH 权限校验失败：${formatError(err)}`)
    }
    if (outcome !== 'allowed-once') {
      throw new Error(`权限请求未通过（${outcome}），未执行 ${toolName}。请勿绕过权限；请向用户说明需要授权或调整 DSH 权限预设。`)
    }
  }

  #applyRoomPermission(room, agent) {
    const preset = typeof room.permissionPreset === 'string' ? room.permissionPreset.trim() : ''
    if (!preset) return { applied: false, preset: '' }
    const fail = reason => {
      const err = new Error(`应用房间权限预设失败（${preset}）：${reason}；本轮未启动，请检查 DSH 权限服务或房间权限预设后重试`)
      err.code = 'agent_permission_failed'
      return err
    }
    if (!agent || !agent.session) throw fail('Agent 会话不可用')
    const pp = this.ctx.get('permissionPresets')
    if (!pp || typeof pp.set !== 'function') throw fail('DSH 权限预设服务不可用')
    try {
      pp.set(agent.session, preset)
    } catch (err) {
      throw fail(formatError(err))
    }
    return { applied: true, preset }
  }

  // E4: read-only trace of one DSH employee session, used by the "DSH 会话"
  // link in the Crew chat. Reads the actual DSH session log (not a Crew copy).
  async getSessionTrace(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) throw new CrewError('session_id_required', '缺少 sessionId', 400)
    // R16: trace viewing is read-only with respect to Crew state. Use a live
    // handle or temporarily resume the bound session; never create a session,
    // never mutate bindings/cursors/handles, and dispose a temporary handle.
    let events = null
    const live = [...this.handles.values()].find(x => x.sessionId === sessionId)
    if (live) {
      const actual = live.handle && live.handle.agent && live.handle.agent.session && live.handle.agent.session.id
      if (actual && actual !== sessionId) throw new CrewError('session_id_mismatch', `会话 ID 不一致（期望 ${sessionId}，实际 ${actual}）`, 409)
      events = await live.handle.agent.session.readEvents()
    } else {
      const entry = Object.entries(this.bindings.bindings).find(([, b]) => b && b.sessionId === sessionId)
      const archived = entry ? null : (this.bindings.archives || []).find(a => a && a.sessionId === sessionId)
      if (!entry && !archived) throw new CrewError('session_not_found', '找不到该 DSH 会话（没有 Crew 绑定或归档记录，也未在运行）', 404)
      const roomId = entry ? entry[0].split(':')[0] : archived.roomId
      const employeeId = entry ? entry[0].split(':').slice(1).join(':') : archived.employeeId
      const snap = await this.store.snapshot()
      const room = snap.state.rooms.find(r => r.id === roomId)
      const emp = snap.state.employees.find(e => e.id === employeeId)
      if (!room || !emp) throw new CrewError('session_not_found', '该会话绑定的员工或群聊已不存在，无法只读查看', 404)
      const agents = this.ctx.get('agents')
      if (!agents || typeof agents.resume !== 'function') throw new CrewError('agents_unavailable', 'DSH Agent 服务不可用，无法恢复会话读取轨迹', 503)
      const catalog = await this.getCatalog()
      const agentOptions = this.#agentOptions(emp, catalog)
      const setup = (agentCtx, agent) => {
        this.#setupScope(agentCtx, { room, emp, agent })
        if (agent && agent.model && typeof agent.model.select === 'function') agent.model.select(agentOptions)
      }
      let handle = null
      try {
        handle = await agents.resume({ resumeSessionId: sessionId, agentOptions, setup })
        const actual = handle && handle.agent && handle.agent.session && handle.agent.session.id
        if (actual !== sessionId) throw new Error(`恢复的会话 ID 不一致（期望 ${sessionId}，实际 ${actual || '未知'}）`)
        events = await handle.agent.session.readEvents()
      } catch (err) {
        throw new CrewError('session_resume_failed', `无法只读恢复该 DSH 会话：${formatError(err)}；未新建会话，Crew 绑定与游标保持不变`, 409)
      } finally {
        if (handle) { try { await handle.dispose?.() } catch { /* ignore */ } }
      }
    }
    const items = []
    const toolNames = new Map()
    for (const ev of events) {
      if (ev.type === 'user/message') {
        const text = messageText(ev.data)
        if (text) items.push({ type: 'user', text: truncate(text, 6000) })
      } else if (ev.type === 'assistant/message') {
        const text = messageText(ev.data && ev.data.message)
        if (text) items.push({ type: 'assistant', text: truncate(text, 6000) })
      } else if (ev.type === 'tool/call') {
        toolNames.set(ev.data.callId, ev.data.name)
        items.push({ type: 'tool_call', name: ev.data.name, text: truncate(String(ev.data.arguments || ''), 2000) })
      } else if (ev.type === 'tool/result') {
        const msg = ev.data && ev.data.message
        const name = (msg && toolNames.get(msg.toolCallId)) || 'tool'
        items.push({ type: 'tool_result', name, text: truncate(messageText(msg), 2000), isError: Boolean(msg && msg.isError) })
      }
    }
    return { sessionId, items }
  }

  // ── live progress via session/event + agent/assistant-stream ──────────────
  onAssistantStream(agent, frame) {
    try {
      const sessionId = agent && agent.session && agent.session.id
      if (!sessionId) return
      const run = this.runsBySession.get(sessionId)
      if (!run || run.finished || this.#isObsolete(run)) return
      if (!frame || frame.type !== 'chunk') return
      this.#appendLiveChunk(run, frame.chunk)
    } catch (err) { this.#warn(`assistant stream handling failed: ${formatError(err)}`) }
  }

  #trimLiveLog(run) {
    if (run.liveLog.length > 80) run.liveLog.splice(0, run.liveLog.length - 80)
  }

  #liveLogSnapshot(run) {
    return run.liveLog.map(entry => {
      const copy = { kind: entry.kind }
      if (entry.text !== undefined) copy.text = entry.text
      if (entry.name !== undefined) copy.name = entry.name
      if (entry.detail !== undefined) copy.detail = entry.detail
      if (entry.callId !== undefined) copy.callId = entry.callId
      if (entry.kind === 'tool') copy.done = entry.done === true
      if (entry.error) copy.error = true
      return copy
    })
  }

  #appendLiveChunk(run, chunk) {
    if (!chunk || typeof chunk !== 'object') return
    if (chunk.type === 'reasoning-delta') {
      const text = typeof chunk.text === 'string' ? chunk.text : ''
      if (!text) return
      const last = run.liveLog[run.liveLog.length - 1]
      if (last && last.kind === 'reasoning') last.text = truncate((last.text || '') + text, 14000)
      else {
        run.liveLog.push({ kind: 'reasoning', text: truncate(text, 14000) })
        this.#trimLiveLog(run)
      }
      run.reasoningText = truncate((run.reasoningText || '') + text, 32000)
      this.#scheduleStatusPatch(run, { statusKind: 'thinking', liveLog: this.#liveLogSnapshot(run) }, 80)
    } else if (chunk.type === 'text-delta') {
      const text = typeof chunk.text === 'string' ? chunk.text : ''
      if (!text) return
      const last = run.liveLog[run.liveLog.length - 1]
      if (last && last.kind === 'text') last.text = truncate((last.text || '') + text, 14000)
      else {
        run.liveLog.push({ kind: 'text', text: truncate(text, 14000) })
        this.#trimLiveLog(run)
      }
      this.#scheduleStatusPatch(run, { statusKind: 'thinking', liveLog: this.#liveLogSnapshot(run) }, 80)
    }
  }

  #scheduleStatusPatch(run, patch, delayMs = 80) {
    if (!run || !run.statusId || run.finished || this.#isObsolete(run)) return
    run.pendingPatch = Object.assign({}, run.pendingPatch || {}, patch)
    if (delayMs > 0) {
      if (run.patchTimer) return
      run.patchTimer = setTimeout(() => {
        run.patchTimer = null
        this.#flushStatusPatch(run)
      }, delayMs)
      if (typeof run.patchTimer.unref === 'function') run.patchTimer.unref()
      return
    }
    if (run.patchTimer) { clearTimeout(run.patchTimer); run.patchTimer = null }
    this.#flushStatusPatch(run)
  }

  #flushStatusPatch(run) {
    const patch = run.pendingPatch
    run.pendingPatch = null
    if (!patch || !run.statusId || run.finished || this.#isObsolete(run)) return
    this.#patchStatus(run, patch)
  }

  onSessionEvent(session, event) {
    try {
      const run = this.runsBySession.get(session.id)
      if (!run || run.finished || this.#isObsolete(run)) return
      if (event.type === 'turn/end') return
      if (event.type === 'assistant/chunk' || event.type === 'assistant/live-chunk') {
        this.#appendLiveChunk(run, event.data && event.data.chunk)
      } else if (event.type === 'tool/call') {
        const name = event.data && event.data.name ? String(event.data.name) : 'tool'
        const detail = summarizeArgs(event.data && event.data.arguments)
        const callId = event.data && event.data.callId ? String(event.data.callId) : ''
        run.toolEvents.push({ name, argsPreview: truncate(detail, 140) })
        const entry = { kind: 'tool', name, detail, callId, done: false }
        run.liveLog.push(entry)
        this.#trimLiveLog(run)
        if (callId) run.liveTools.set(callId, entry)
        this.#scheduleStatusPatch(run, { statusKind: 'tool', toolName: name, toolDetail: detail, minRank: 1, liveLog: this.#liveLogSnapshot(run) }, 0)
      } else if (event.type === 'tool/result') {
        const message = event.data && event.data.message
        const callId = message && message.toolCallId ? String(message.toolCallId) : ''
        let entry = callId ? run.liveTools.get(callId) : null
        if (!entry) {
          for (let i = run.liveLog.length - 1; i >= 0; i--) {
            if (run.liveLog[i].kind === 'tool' && !run.liveLog[i].done) { entry = run.liveLog[i]; break }
          }
        }
        if (entry) {
          entry.done = true
          if (message && message.isError) entry.error = true
          if (callId) run.liveTools.delete(callId)
          this.#scheduleStatusPatch(run, { statusKind: 'thinking', liveLog: this.#liveLogSnapshot(run) }, 0)
        }
      } else if (event.type === 'assistant/message') {
        const message = event.data && event.data.message
        const text = messageText(message)
        if (text) run.lastText = text
        if (!run.reasoningText) {
          const reasoning = messageReasoning(message)
          if (reasoning) run.reasoningText = truncate(reasoning, 32000)
        }
      }
    } catch (err) { this.#warn(`session event handling failed: ${formatError(err)}`) }
  }

  #patchStatus(run, patch) {
    if (!run.statusId || run.finished || this.#isObsolete(run)) return
    this.store.command('message.status.patch', { id: run.statusId, patch }).catch(() => {})
  }

  #noteWaitingForChildren(run) {
    const text = '已委派子代理/后台任务，保持值守等待完成；收到结果后会继续汇总回复。'
    if (!run || run.finished || run.liveLog.some(entry => entry && entry.kind === 'note' && entry.text === text)) return
    run.liveLog.push({ kind: 'note', text })
    this.#trimLiveLog(run)
    this.#scheduleStatusPatch(run, { statusKind: 'thinking', liveLog: this.#liveLogSnapshot(run) }, 0)
  }

  #activeOwnedJobs(sessionId) {
    try {
      const jobs = this.ctx.get('jobs')
      if (!jobs || typeof jobs.list !== 'function') return []
      const list = jobs.list(sessionId)
      return Array.isArray(list)
        ? list.filter(job => job && job.owner === sessionId && (job.status === 'running' || job.status === 'stopping'))
        : []
    } catch (err) {
      this.#warn(`list owned jobs failed: ${formatError(err)}`)
      return []
    }
  }

  async #addSystem(roomId, content, tone = 'danger', minRank = 0, options = undefined) {
    await this.store.command('message.system.add', { roomId, content, tone, minRank }, options).catch(err => this.#warn(`system message failed: ${formatError(err)}`))
  }

  async #removeStatus(run) {
    if (!run.statusId) return
    const id = run.statusId
    try {
      await this.store.command('message.status.remove', { id })
      if (run.statusId === id) run.statusId = null
      this.#dropStatusCleanup(id)
      const pending = this.statusRemoveRetries.get(id)
      if (pending && pending.timer) { try { clearTimeout(pending.timer) } catch { /* ignore */ } }
      this.statusRemoveRetries.delete(id)
    } catch (err) {
      // Keep statusId so the UI row can still be removed later; a transient
      // persistence failure must not strand a permanent "thinking" status.
      this.#warn(`status remove failed, will retry: ${formatError(err)}`)
      let pending = this.statusRemoveRetries.get(id)
      if (!pending) {
        pending = { id, attempts: 0, timer: null, run }
        this.statusRemoveRetries.set(id, pending)
      }
      pending.run = run
      this.#queueStatusCleanup(id)
      this.#scheduleStatusRemoveRetry(pending)
    }
  }

  #queueStatusCleanup(id) {
    const list = Array.isArray(this.bindings.statusCleanup) ? this.bindings.statusCleanup : []
    if (!list.includes(id)) {
      list.push(id)
      this.bindings.statusCleanup = list
      this.#saveBindings()
    }
  }

  #dropStatusCleanup(id) {
    const list = Array.isArray(this.bindings.statusCleanup) ? this.bindings.statusCleanup : []
    const next = list.filter(value => value !== id)
    if (next.length !== list.length) {
      this.bindings.statusCleanup = next
      this.#saveBindings()
    }
  }

  // Durable compensation for status rows whose remove command failed. IDs are
  // persisted even after the per-process attempt budget is exhausted; startup,
  // state reset and the next room maintenance re-arm them (status rows are
  // transient, so a missing row in a fresh process is an idempotent no-op).
  #restoreStatusCleanupRetries(resetExhausted = false) {
    const ids = Array.isArray(this.bindings.statusCleanup) ? this.bindings.statusCleanup : []
    for (const id of ids) {
      if (typeof id !== 'string' || !id) continue
      let pending = this.statusRemoveRetries.get(id)
      if (!pending) {
        pending = { id, attempts: 0, timer: null, run: null }
        this.statusRemoveRetries.set(id, pending)
      } else if (resetExhausted && !pending.timer && pending.attempts >= 5) {
        pending.attempts = 0
      }
      if (!pending.timer) this.#scheduleStatusRemoveRetry(pending)
    }
  }

  #scheduleStatusRemoveRetry(pending) {
    if (this.disposed || !pending || pending.timer) return
    if (pending.attempts >= 5) {
      this.#warn(`status remove retries paused for ${pending.id}; retained for maintenance/startup cleanup`)
      return
    }
    pending.attempts += 1
    const delay = Math.min(1000, 50 * (2 ** (pending.attempts - 1)))
    pending.timer = setTimeout(async () => {
      pending.timer = null
      if (this.disposed) return
      try {
        await this.store.command('message.status.remove', { id: pending.id })
        if (pending.run && pending.run.statusId === pending.id) pending.run.statusId = null
        this.#dropStatusCleanup(pending.id)
        if (this.statusRemoveRetries.get(pending.id) === pending) this.statusRemoveRetries.delete(pending.id)
      } catch (err) {
        this.#warn(`status remove retry failed: ${formatError(err)}`)
        this.#queueStatusCleanup(pending.id)
        if (this.statusRemoveRetries.get(pending.id) === pending) this.#scheduleStatusRemoveRetry(pending)
      }
    }, delay)
    if (typeof pending.timer.unref === 'function') pending.timer.unref()
  }

  #clearStatusRemoveRetries() {
    for (const pending of this.statusRemoveRetries.values()) {
      if (pending && pending.timer) { try { clearTimeout(pending.timer) } catch { /* ignore */ } pending.timer = null }
    }
    this.statusRemoveRetries.clear()
  }

  // ── one agent turn ────────────────────────────────────────────────────────
  async #runTurn(task) {
    if (this.disposed || (task.epoch !== undefined && task.epoch !== this.epoch)) return
    const key = this.#key(task.roomId, task.employeeId)
    const run = {
      ...task, key, statusId: null, finished: false, cancelled: false, agent: null, sessionId: null,
      toolEvents: [], liveLog: [], liveTools: new Map(), pendingPatch: null, patchTimer: null, reasoningText: '',
      startedAt: Date.now(), lastText: '', epoch: this.epoch, abandoned: false,
      turnEnded: false,
    }
    this.active.set(key, run)
    let usageRecorded = false
    let runReachedModel = false
    const recordUsage = async usage => {
      if (usageRecorded) return
      if (this.#isObsolete(run)) { usageRecorded = true; return }
      usageRecorded = true
      try {
        await this.store.command('usage.record', {
          roomId: task.roomId, employeeId: task.employeeId, usage: usage || emptyUsage(),
          durationMs: Date.now() - run.startedAt,
        })
      } catch (err) { this.#warn(`usage record failed: ${formatError(err)}`) }
    }
    try {
      const snap = await this.store.snapshot()
      if (this.#isObsolete(run)) return
      const state = snap.state
      const room = state.rooms.find(r => r.id === task.roomId)
      const emp = state.employees.find(e => e.id === task.employeeId)
      if (!room || !emp) return
      const catalog = await this.getCatalog()
      if (this.#isObsolete(run)) return
      const entry = this.#modelEntry(catalog, emp.model)
      if (!entry) {
        const b = emp.model || {}
        await this.#addSystem(room.id, `⚠ ${emp.name} 当前不可用：模型 ${b.provider || '?'} / ${b.model || '?'} 不在当前 DSH 模型目录中`, 'danger')
        return
      }
      let projectOverview = null
      try { projectOverview = await this.pk.overview(room.workspacePath) } catch { projectOverview = null }
      if (this.#isObsolete(run)) return

      const st = await this.store.command('message.status.add', { roomId: room.id, senderId: emp.id })
      run.statusId = st.result.id
      if (this.#isObsolete(run)) return
      if (run.cancelled) { await this.#removeStatus(run); await this.#addSystem(room.id, `已停止 ${emp.name} 的本轮工作。`); return }

    // Room delta since this employee's last seen public message.
    const all = st.state.messages.filter(m => m.roomId === room.id && m.type !== 'status')
    const workspaceKey = workspaceKeyOf(room.workspacePath)
    const binding = this.#getBinding(key)
    // R08: when the room's workspace changed, do not inject the old project's
    // public room history into the fresh Session's first prompt.
    // R08 re-review: bindings without a valid workspaceKey cannot be verified as
    // belonging to the current workspace; treat them as unverified/rebound too.
    const workspaceRebound = Boolean(binding && binding.sessionId && binding.workspaceKey !== workspaceKey)
    let start = 0
    if (workspaceRebound) {
      start = all.length
    } else if (binding && binding.cursorMessageId) {
      const idx = all.findIndex(m => m.id === binding.cursorMessageId)
      if (idx >= 0) start = idx + 1
    }
    let delta = workspaceRebound ? [] : all.slice(start)
      const lastMessageId = all.length ? all[all.length - 1].id : null
      // R17: commit the incremental cursor only after the prompt is actually
      // handed to a live agent, so failed creation/resume can be retried.
    let relevant = delta.filter(m => !(m.type === 'assistant' && m.senderId === emp.id))
    let prompt = this.#buildPrompt({ room, emp, state, delta: relevant, projectOverview, userText: task.userText })

    const ensured = await this.#ensureAgent({ room, emp, catalog, projectOverview })
    if (this.#isObsolete(run)) return
    if (ensured.freshSession && !workspaceRebound && binding && binding.cursorMessageId && !binding.handoffSummaryPath) {
      // R17: a fresh Session created after a failed resume must not inherit the
      // old Session's cursor; rebuild with the complete public room delta.
      relevant = all.filter(m => !(m.type === 'assistant' && m.senderId === emp.id))
      prompt = this.#buildPrompt({ room, emp, state, delta: relevant, projectOverview, userText: task.userText })
    }
      if (ensured.freshSession && binding && (binding.handoffSummaryPath || binding.handoffInline)) {
        let handoffSummary = ''
        if (binding.handoffSummaryPath) {
          try { handoffSummary = (await this.pk.readFile(room.workspacePath, binding.handoffSummaryPath)).content } catch (err) {
            this.#warn(`read handoff summary failed: ${formatError(err)}`)
          }
        }
        if (!handoffSummary && typeof binding.handoffInline === 'string') handoffSummary = binding.handoffInline
        if (handoffSummary) prompt = this.#buildPrompt({ room, emp, state, delta: relevant, projectOverview, userText: task.userText, handoffSummary })
      }
      const handle = ensured.handle
      run.agent = handle.agent
      run.sessionId = ensured.sessionId
      this.runsBySession.set(ensured.sessionId, run)
      if (run.cancelled) { await this.#removeStatus(run); await this.#addSystem(room.id, `已停止 ${emp.name} 的本轮工作。`); return }

      const fromSeq = handle.agent.session.seq
      const userMessage = { id: randomUUID(), role: 'user', content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }
      runReachedModel = true
      handle.agent.followup(userMessage)
      if (lastMessageId) this.#setBinding(key, { ...(this.#getBinding(key) || {}), cursorMessageId: lastMessageId, updatedAt: Date.now(), handoffSummaryPath: null, handoffInline: null })
      // DSH subagents and background jobs are asynchronous: the employee's
      // first turn ends after starting them, and the runtime later wakes the
      // idle agent with a follow-up turn carrying their completion notice.
      // Keep the Crew run active while any subagent tree work / owned job is
      // still pending, and collect all those turns as one employee reply.
      const subagents = this.ctx.get('subagents')
      let multiTurn = false
      let sawActiveJobs = false
      let waitFailures = 0
      let lastWaitError = null
      for (;;) {
        await handle.agent.whenIdle()
        if (this.#isObsolete(run)) return
        const idleSeq = handle.agent.session.seq
        let beforeChildren = 0
        try {
          if (subagents && typeof subagents.capacityOf === 'function') beforeChildren = Number(subagents.capacityOf(handle.agent)?.running) || 0
        } catch { /* capacity is advisory */ }
        if ((beforeChildren > 0 || this.#activeOwnedJobs(handle.agent.session.id).length > 0) && !multiTurn) {
          this.#noteWaitingForChildren(run)
          multiTurn = true
        }
        let treeWork = false
        if (subagents && typeof subagents.waitForTreeWork === 'function') {
          try {
            treeWork = await subagents.waitForTreeWork(handle.agent)
            waitFailures = 0
            lastWaitError = null
          } catch (err) {
            // A failed probe is unknown state, never "settled". Retry with a
            // delay; after repeated failures fail the run explicitly instead
            // of finalizing a half-delegated reply.
            waitFailures += 1
            lastWaitError = err
            this.#warn(`waitForTreeWork failed (${waitFailures}/5): ${formatError(err)}`)
          }
        }
        if (this.#isObsolete(run)) return
        if (waitFailures >= 5) throw new CrewError('delegation_wait_failed', `等待子代理/后台任务完成失败：${formatError(lastWaitError)}`, 503)
        const activeJobs = this.#activeOwnedJobs(handle.agent.session.id)
        if (activeJobs.length) sawActiveJobs = true
        const changed = Boolean(treeWork) || waitFailures > 0 || activeJobs.length > 0 || handle.agent.status !== 'idle' || handle.agent.session.seq !== idleSeq
        if (!changed) {
          if (sawActiveJobs) {
            // Give a settled background job a brief chance to wake the agent
            // via its completion notice before concluding the turn.
            sawActiveJobs = false
            await new Promise(resolveWait => setTimeout(resolveWait, 250))
            if (this.#isObsolete(run)) return
            if (handle.agent.status !== 'idle' || handle.agent.session.seq !== idleSeq) continue
          }
          break
        }
        if (!multiTurn) this.#noteWaitingForChildren(run)
        multiTurn = true
        if (!treeWork) await new Promise(resolveWait => setTimeout(resolveWait, (activeJobs.length || waitFailures > 0) ? 250 : 0))
      }
      if (this.#isObsolete(run)) return
      run.finished = true

      let events = []
      let readError = ''
      try { events = await handle.agent.session.readEvents(fromSeq) } catch (err) {
        readError = formatError(err)
        this.#warn(`readEvents failed: ${readError}`)
      }
      if (this.#isObsolete(run)) return
      // If no child work was joined, keep the historical boundary: only the
      // Crew-started turn belongs to this reply. If we actually waited on
      // subagents/jobs, the follow-up turns they triggered are part of it; the
      // last assistant message becomes the employee's final room reply.
      if (!multiTurn) {
        const firstEnd = events.findIndex(ev => ev && ev.type === 'turn/end')
        if (firstEnd >= 0) events = events.slice(0, firstEnd + 1)
      }
      let lastText = ''
      let reason = null
      let errorText = ''
      const tools = []
      const reasoningParts = []
      for (const ev of events) {
        if (ev.type === 'tool/call') tools.push({ name: ev.data.name, argsPreview: summarizeArgs(ev.data.arguments) })
        else if (ev.type === 'assistant/message') {
          const message = ev.data && ev.data.message
          const reasoning = messageReasoning(message)
          if (reasoning) reasoningParts.push(reasoning)
          const text = messageText(message)
          if (text) lastText = text
        } else if (ev.type === 'turn/end') {
          reason = ev.data && ev.data.reason
          if (reason && reason.kind === 'error') errorText = formatError(reason.error)
        }
      }
      const reasoning = truncate(reasoningParts.join('\n\n').trim() || run.reasoningText || '', 32000)
      const usage = collectUsage(events)
      run.contextTokens = latestContextTokens(events, usage)
      await recordUsage(usage)
      if (this.#isObsolete(run)) return
      if (run.cancelled || (reason && reason.kind === 'aborted')) {
        await this.#removeStatus(run)
        await this.#addSystem(room.id, `已停止 ${emp.name} 的本轮工作。`)
        return
      }
      if (reason && reason.kind === 'error') throw new Error(errorText || '模型调用失败')
      if (readError) throw new Error(`读取本轮会话事件失败：${readError}；本轮未完成，未清除故障，也未自动接棒`)
      const endLabel = labelForEndReason(reason)
      const completed = Boolean(reason && reason.kind === 'completed')
      // The room reply must come only from the event slice accepted for this
      // run. run.lastText is a live mirror and can include a later native turn
      // (especially when the Crew turn itself produced no text), so never use
      // it as a fallback here.
      const observedText = lastText
      if (!completed) {
        // R14: non-completed turns (blocked/max-tokens/interrupted/missing end/
        // read failure) never clear faults and never trigger auto handoff.
        // Partial text may be shown, but is explicitly labelled incomplete.
        if (!observedText) {
          await this.#removeStatus(run)
          await this.#addSystem(room.id, `⚠ ${emp.name} 的本轮工作未完成（${endLabel}），没有生成最终回复；未清除故障，也未自动接棒。`, 'info', 1)
          return
        }
        const partialTrace = {
          sessionId: ensured.sessionId, tools: tools.slice(0, 40), durationMs: Date.now() - run.startedAt,
          usage, incomplete: true, endReason: reason && reason.kind ? String(reason.kind) : 'missing',
          ...(reasoning ? { reasoning } : {}),
        }
        await this.store.command('message.reply', {
          roomId: room.id, statusId: run.statusId, senderId: emp.id,
          content: `${observedText}\n\n（未完成：本轮在「${endLabel}」结束，以上内容可能不完整；未清除故障，也未自动派发后续同事。）`,
          demo: false, sessionId: ensured.sessionId, trace: partialTrace,
        })
        if (this.#isObsolete(run)) return
        run.statusId = null
        await this.#addSystem(room.id, `⚠ ${emp.name} 的本轮工作未完成（${endLabel}）；已保留可显示的部分内容，未自动接棒。`, 'info', 1)
        return
      }
      const canFinalize = Boolean(observedText) && completed
      if (!observedText) lastText = '（本轮没有生成可显示的文字回复）'
      else lastText = observedText
      const trace = {
        sessionId: ensured.sessionId,
        tools: tools.slice(0, 40),
        durationMs: Date.now() - run.startedAt,
        usage,
        ...(reasoning ? { reasoning } : {}),
        ...(canFinalize ? {} : { incomplete: true, endReason: reason && reason.kind ? String(reason.kind) : 'missing' }),
      }
      await this.store.command('message.reply', {
        roomId: room.id, statusId: run.statusId, senderId: emp.id, content: lastText,
        demo: false, sessionId: ensured.sessionId, trace,
      })
      if (this.#isObsolete(run)) return
      run.statusId = null
      if (canFinalize) {
        await this.store.command('agent.fault.clear', { employeeId: emp.id }).catch(() => {})
        try { await this.#scheduleHandoff({ run, room, emp, text: lastText }) } catch (err) { this.#warn(`auto handoff failed: ${formatError(err)}`) }
        try { await this.#maybeScheduleDelegationReturn(run) } catch (err) { this.#warn(`delegation return failed: ${formatError(err)}`) }
      } else {
        await this.#addSystem(room.id, `⚠ ${emp.name} 的本轮工作未产生可确认的最终正文；未清除故障，也未自动接棒。`, 'info', 1)
      }
    } catch (err) {
      run.finished = true
      if (this.#isObsolete(run)) return
      if (!usageRecorded && runReachedModel) await recordUsage(emptyUsage())
      try {
        const snap = await this.store.snapshot()
        const emp = snap.state.employees.find(e => e.id === task.employeeId)
        const name = emp ? emp.name : '员工'
        await this.#removeStatus(run)
        if (isContextOverflowError(err) && !task.rescueRetried) {
          const chain = this.chains.get(task.chainId) || null
          const canRetry = Boolean(chain) && !(Array.isArray(run.toolEvents) && run.toolEvents.length) && !run.lastText
          try {
            const rescued = await this.#rescueEmployeeSession({
              roomId: task.roomId, employeeId: task.employeeId, reason: 'context_overflow',
              noticeSuffix: canRetry ? '本轮尚未执行工具，将自动在新会话重试当前任务。' : '请重新发送或继续当前任务。',
            })
            if (rescued && rescued.ok) {
              if (canRetry && chain) this.enqueueTurn({ ...task, rescueRetried: true }, chain)
              return
            }
          } catch (rescueErr) {
            this.#warn(`context overflow rescue failed: ${formatError(rescueErr)}`)
          }
        }
        const reason = formatError(err)
        await this.store.command('agent.fault.set', { employeeId: task.employeeId, reason }).catch(() => {})
        await this.#addSystem(task.roomId, `⚠ ${name} 调用失败：${reason}`, 'danger')
      } catch (err2) { this.#warn(`turn failure cleanup failed: ${formatError(err2)}`) }
    } finally {
      run.finished = true
      if (run.patchTimer) { try { clearTimeout(run.patchTimer) } catch { /* ignore */ } run.patchTimer = null }
      run.pendingPatch = null
      run.liveTools.clear()
      if (this.active.get(key) === run) this.active.delete(key)
      if (run.sessionId && this.runsBySession.get(run.sessionId) === run) this.runsBySession.delete(run.sessionId)
      if (run.contextTokens !== undefined) {
        const currentBinding = this.#getBinding(key) || {}
        if (currentBinding.sessionId === run.sessionId) {
          // Conservative upper-bound estimate: each turn's last request usage
          // (input + output) is accumulated since the last rotation. Whether the
          // adapter reports incremental or cumulative usage, rotation happens
          // early rather than risking an overflow; the threshold is a heuristic.
          const estimate = Math.min(100000000, Math.max(0, Number(currentBinding.contextTokens) || 0) + Math.max(0, Number(run.contextTokens) || 0))
          this.#setBinding(key, { ...currentBinding, contextTokens: estimate, updatedAt: Date.now(), handoffSummaryPath: null, handoffInline: null })
        }
      }
      const finishedChain = this.#releaseChain(run)
      if (finishedChain && finishedChain.human) this.#scheduleRoomMaintenance(finishedChain)
    }
  }

  // E6: AI-to-AI auto handoff. A successful employee reply may mention other
  // room members in its final text. Each human message owns one chain; the
  // chain enforces total turns, max depth and once-per-employee anti-loop.
  async #scheduleHandoff({ run, room: roomSnapshot, emp, text }) {
    if (!run.chainId || this.#isObsolete(run)) return
    const chain = this.chains.get(run.chainId)
    if (!chain) return
    const snap = await this.store.snapshot()
    if (this.#isObsolete(run) || this.chains.get(run.chainId) !== chain) return
    const state = snap.state
    const room = state.rooms.find(r => r.id === run.roomId)
    const mentioned = parseHandoffMentions(text, room, state.employees).filter(x => x.id !== emp.id)
    if (mentioned.length === 0) return
    if (!room || !roomAutoHandoff(room)) {
      if (room) {
        await this.#addSystem(room.id, `自动接棒已关闭：${emp.name} 在回复中提到了 ${mentioned.map(x => `@${x.name}`).join('、')}，但未自动唤醒。如需他们接手，请在群设置开启自动接棒，或手动 @ 他们。`, 'info')
      }
      return
    }
    const nextDepth = (run.depth || 0) + 1
    // Resolve the async catalog BEFORE the reservation block. Everything below
    // has no awaits, so parallel replies cannot oversubscribe the handoff
    // budget. There is no fixed depth cap or per-employee visited restriction:
    // the room's handoffLimit is the single limit (default 6).
    const catalog = await this.getCatalog()
    if (this.#isObsolete(run) || this.chains.get(run.chainId) !== chain) return
    const notices = []
    const pushNotice = text => { if (!notices.includes(text)) notices.push(text) }
    if (chain.handoffs >= chain.limit) {
      for (const target of mentioned) pushNotice(`已达自动接棒上限（${chain.limit} 次），未继续唤起 @${target.name}`)
      if (notices.length && !this.#isObsolete(run) && this.chains.get(run.chainId) === chain) await this.#addSystem(room.id, notices.join('；'), 'info')
      return
    }
    const eligible = []
    for (const target of mentioned) {
      if (!catalog || !this.#modelEntry(catalog, target.model)) {
        pushNotice(`@${target.name} 当前模型不可用，未自动接棒`)
        continue
      }
      eligible.push(target)
    }
    if (eligible.length) {
      // One AI reply mentioning one or several colleagues is one handoff.
      chain.handoffs += 1
      if (chain.human && !chain.returnTo) chain.returnTo = { employeeId: emp.id, employeeName: emp.name }
      if (chain.returnTo && eligible.some(target => target.id === chain.returnTo.employeeId)) chain.returnDone = true
      for (const target of eligible) {
        this.enqueueTurn({
          roomId: room.id, employeeId: target.id, employeeName: target.name,
          userText: `自动接棒：${emp.name} 在回复中提到了你（@${target.name}），请阅读房间上下文并接手下一步。若本次接棒涉及任务卡，请先用 crew_task_list 核对，接手时把负责人改为自己并将状态设为进行中，完成后更新为已完成。`,
          userMessageId: run.userMessageId, depth: nextDepth, via: 'handoff', fromEmployeeId: emp.id,
        }, chain)
        pushNotice(`自动接棒：${emp.name} → ${target.name}（第 ${chain.handoffs}/${chain.limit} 次，深度 ${nextDepth}）`)
      }
    }
    if (notices.length && !this.#isObsolete(run) && this.chains.get(run.chainId) === chain) await this.#addSystem(room.id, notices.join('；'), 'info')
  }

  // When work was delegated via auto-handoff and the original employee still
  // owns unfinished task cards, wake that employee once after the relay chain
  // settles so they can verify the result and update task status. This does
  // not consume the handoff budget and never triggers for rooms without an
  // open task assigned to the delegator.
  async #maybeScheduleDelegationReturn(run) {
    const chain = this.chains.get(run.chainId)
    if (!chain || !chain.human || !chain.returnTo || chain.returnDone) return
    if (chain.active !== 1) return
    if (chain.returnTo.employeeId === run.employeeId) { chain.returnDone = true; return }
    const snap = await this.store.snapshot()
    if (this.chains.get(run.chainId) !== chain || this.#isObsolete(run)) return
    const room = snap.state.rooms.find(r => r.id === run.roomId)
    const target = snap.state.employees.find(e => e.id === chain.returnTo.employeeId)
    if (!room || !target || !(room.members || []).some(m => m.employeeId === target.id)) return
    const openTasks = (snap.state.tasks || []).filter(t => t && t.roomId === run.roomId
      && String(t.status || '') !== 'done' && (t.assignee === target.id || t.assignee === target.name))
    if (!openTasks.length) return
    chain.returnDone = true
    const worker = snap.state.employees.find(e => e.id === run.employeeId)
    const workerName = (worker && worker.name) || run.employeeName || '同事'
    this.enqueueTurn({
      roomId: run.roomId, employeeId: target.id, employeeName: target.name,
      userText: `自动回执：${workerName} 已结束你委托的这一轮工作。请阅读最新群聊和你负责的任务卡，核对同事已完成或未完成的内容，然后更新任务卡状态（已完成、进行中或阻塞），必要时继续推进或向用户说明。不要重复已经完成的工作。`,
      userMessageId: run.userMessageId, depth: (run.depth || 0) + 1, via: 'return', fromEmployeeId: run.employeeId,
    }, chain)
    await this.#addSystem(run.roomId, `自动回执：${workerName} → ${target.name}（原任务负责人被唤醒，核对结果并更新任务状态）`, 'info')
  }

  // ── prompt assembly ───────────────────────────────────────────────────────
  #buildPrompt({ room, emp, state, delta, projectOverview, userText, handoffSummary = '' }) {
    const me = room.members.find(m => m.employeeId === emp.id)
    const role = (me && me.role) || '群成员'
    const members = room.members.map(m => {
      const e = state.employees.find(x => x.id === m.employeeId)
      return e ? `- ${e.name}（${e.title || '团队成员'}）：${m.role || '群成员'}` : ''
    }).filter(Boolean).join('\n')
    const summary = projectOverview && projectOverview.initialized
      ? truncate(projectOverview.summary, 6000)
      : '（当前工作区尚未初始化 .project/；如需可调用 crew_init_project）'
    const decisionText = (() => {
      const decisions = projectOverview && projectOverview.initialized && projectOverview.items && Array.isArray(projectOverview.items.decisions)
        ? projectOverview.items.decisions : []
      const active = decisions.filter(d => d && normalizeDecisionStatus(d.status) === 'accepted')
      if (!active.length) return '当前项目没有生效中的决策。'
      const lines = active.slice(0, 12).map(d => {
        const level = DECISION_LEVEL_LABELS[d.level] || '规范'
        const scope = d.scope === 'feature' ? `仅功能 ${d.feature || '未指定'}` : '全局'
        const rule = truncate(String(d.content || d.body || '').trim(), 800)
        return `- [${level} · ${scope}] ${d.id || ''} ${d.title || ''}${rule ? `\n${rule}` : ''}`
      })
      if (active.length > 12) lines.push(`…另有 ${active.length - 12} 条见 .project/decisions/`)
      return lines.join('\n')
    })()
    const deltaContext = buildRoomDeltaContext({ delta, state })
    const deltaText = deltaContext.text
    const taskStatusLabels = { todo: '待办', doing: '进行中', blocked: '阻塞', done: '已完成' }
    const openTaskLines = (state.tasks || [])
      .filter(t => t && t.roomId === room.id && String(t.status || '') !== 'done')
      .slice(-12)
      .map(t => {
        const owner = t.assignee === 'you' ? '用户' : (((state.employees || []).find(e => e.id === t.assignee) || {}).name || t.assignee || '未分配')
        return `- ${t.id || 'task'} · ${t.title || '未命名任务'} · ${taskStatusLabels[t.status] || t.status || '待办'} · 负责人：${owner}`
      })
    const autoOn = roomAutoHandoff(room)
    const handoffLimit = normalizeHandoffLimit(room.handoffLimit, DEFAULT_HANDOFF_LIMIT)
    const handoffLine = autoOn
      ? `自动接棒：已开启。人工消息之后的 AI 之间自动接棒上限为 ${handoffLimit} 次（人工消息最初点名的人不占次数；一次 AI 回复无论 @ 一位还是多位同事都只算 1 次）。只在确实需要某位同事行动时，在最终回复正文里直接 @对方姓名 或 @成员id；系统会自动把接力棒交给对方，不要 @all，不要客套式 @。`
      : '自动接棒：已关闭。你可以在回复里 @同事，但系统不会自动唤醒对方，由用户决定下一步。'
    const deltaTitle = deltaContext.compressed
      ? `房间新动态（自你上次同步以来；更早内容已自动压缩为摘要，完整记录仍在房间日志与 .project/）：`
      : `房间新动态（自你上次同步以来，按时间顺序；其他成员的发言都来自同一房间上下文）：`
    return [
      '【Crew 群聊上下文同步】',
      `你是「${emp.name}」（${emp.title || '团队成员'}），当前在群聊「${room.name}」中工作。`,
      `群聊主题：${room.topic || '（未填写）'}`,
      `你在本群的责任定位：${role}`,
      `项目工作区：${room.workspacePath}。项目知识只位于该工作区的 .project/ 目录，不能读取或修改其他项目的知识。`,
      `群规：\n${room.rules || '（无）'}`,
      `当前小组成员：\n${members || '- 无'}`,
      '你可以使用工具：crew_list_project / crew_read_project 按需读取项目知识；crew_update_project_status / crew_create_issue / crew_update_issue / crew_record_issue_fix / crew_resolve_issue_test / crew_append_decision / crew_update_decision / crew_create_plan / crew_update_plan / crew_upsert_project_task / crew_save_feature / crew_delete_project_item / crew_init_project 维护 .project/；crew_task_list / crew_task_create / crew_task_update 维护本群任务卡；crew_skill 加载分配给你的技能；crew_memory_read / crew_memory_write 读取和维护你的个人长期记忆文件；crew_ask_user 在确实需要用户拍板、澄清方向或缺少关键信息时向用户提问（等待时间受群设置“人工响应等待”限制，超时会返回未回答错误；不要假设用户已同意）。对项目文件与任务卡的修改会自动同步到房间记录，并遵守 .project/README.md、各目录 README.md 的格式规范与 .project/decisions/ 中生效的决策。**写任何类型文档前，先用 crew_read_project 读取对应目录的 README.md**（features/README.md、issues/README.md、plans/README.md、decisions/README.md、tasks/README.md、docs/README.md）：各目录 README 是系统规范，不要写入或修改它们；旧格式兼容读取，编辑旧文档时按最新目录 README 更新该文档，归档/历史文档不批量改写。issue 修复必须逐轮记录摘要，送测未通过退回待修复；代码审核先看 issue 状态，未开始本轮修改的不要重复审核；方案用 tasks/dependsOn 关联任务；docs/ 是人写的资料，先读 docs、用户需求与生效决策再形成方案/任务；功能块用 crew_save_feature 记录版本、模块、摘要、涉及文件、功能描述、实现方法、关联内容与处理说明，新版本用 supersedes 标记并自动归档旧版本。**项目决策是项目规则**：工作前先读下方「项目生效决策」并按其执行力度遵守；严格执行必须遵守，规范默认遵守且偏离需说明并获用户同意，建议可自行权衡；AI 可以新增决策（crew_append_decision）；不能删除决策（删除只能由用户在界面手动操作）；不能主动修改已有决策，只有用户在当前对话中明确要求修改某条决策时，才可调用 crew_update_decision 并经 DSH 审批获得用户明确授权；摘要由工具生成；写入类 Crew 工具会按 DSH 审批策略向你请求一次人工授权，被拒绝时不要绕过，向用户说明即可。',
      `项目知识摘要（由工具根据 .project 生成，细节请按需读取）：\n${summary}`,
      `项目生效决策（规则；严格执行必须遵守，规范默认遵守且偏离需说明并获同意，建议可自行权衡；AI 可以新增决策，不能删除决策；不能主动修改已有决策，修改必须由用户在当前对话中明确要求并经 DSH 审批授权，删除只能由用户在界面手动操作）：\n${decisionText}`,
      `本群未完成任务卡（最近 12 张，请经常核对）：\n${openTaskLines.length ? openTaskLines.join('\n') : '（无）'}`,
      '任务与接棒规则：开始处理你负责的任务时，用 crew_task_update 把状态改为 doing；完成并验证后改为 done；阻塞改为 blocked，并在最终回复说明结果、未完成项和下一步。不要把任务更新责任留给没有被唤醒的人。需要同事接手时，必须在最终回复正文里明确 @ 对方；若自动接棒关闭、对方模型不可用或已达接棒上限，系统不会唤醒对方，不要宣称已经委托成功。如果委派后你的任务卡仍未完成，同事阶段结束后系统会自动唤醒你回执，请核对结果并更新任务卡状态；接棒同事若接手任务卡，应把负责人改为自己并更新状态，完成后改为 done。',
      handoffLine,
      ...(handoffSummary && handoffSummary.trim()
        ? [`上一阶段交接摘要（来自项目 .project/summaries/；仅用于恢复阶段上下文，权威信息仍以项目文件与原始任务为准，不确定时请先读项目资料）：\n${truncate(handoffSummary.trim(), 12000)}`]
        : []),
      `${deltaTitle}\n${deltaText || '（暂无）'}`,
      `本轮用户消息：${userText || '（见上方最新消息）'}`,
      `回复要求：你是群聊中的这位 AI 员工。先用工具完成必要的工作（如读取项目知识、更新状态/任务卡），然后用简洁自然的中文给出最终回复，直接面向群里的同事和用户。不要输出工具调用 JSON。${autoOn ? `需要同事接手时请在最终回复正文里明确 @同事姓名或 @成员id（系统会自动接棒；人工消息后 AI 之间最多 ${handoffLimit} 次，一次 @ 多位同事算 1 次）。` : '本群自动接棒已关闭，@同事不会自动唤醒对方。'}`,
    ].join('\n\n')
  }

  #agentOptions(emp, catalog) {
    const opts = { provider: emp.model.provider, model: emp.model.model }
    const entry = this.#modelEntry(catalog, emp.model)
    const effort = emp.model.reasoningEffort
    if (effort && entry && entry.model.reasoning && entry.model.reasoning.efforts.some(e => e.id === effort)) opts.reasoningEffort = effort
    return opts
  }

  // ── room stage summary + employee session rollover ───────────────────────
  #scheduleRoomMaintenance(chain) {
    if (this.disposed || !chain || !chain.roomId) return
    const roomId = chain.roomId
    const token = this.maintenanceEpoch
    const prev = this.roomMaintenance.get(roomId) || Promise.resolve()
    const job = prev.catch(() => {}).then(() => this.#afterHumanRound(chain, token)).catch(err => {
      this.#warn(`room maintenance failed: ${formatError(err)}`)
    })
    this.roomMaintenance.set(roomId, job)
    job.finally(() => { if (this.roomMaintenance.get(roomId) === job) this.roomMaintenance.delete(roomId) })
  }

  async #contextLimit(room, emp) {
    const percent = cleanSessionTokenPercent(room.sessionTokenPercent)
    let contextWindow = 128000
    try {
      const llm = this.ctx.get('llm')
      if (llm && typeof llm.resolveModelInfo === 'function') {
        const info = await llm.resolveModelInfo(emp.model.provider, emp.model.model)
        const cw = Number(info && info.context && info.context.contextWindow)
        if (Number.isFinite(cw) && cw > 0) contextWindow = cw
      }
    } catch (err) { this.#warn(`resolve context window failed: ${formatError(err)}`) }
    return Math.max(1, Math.floor(contextWindow * percent / 100))
  }

  #maintenanceActive(token) {
    return !this.disposed && token === this.maintenanceEpoch
  }

  #maintenanceGuard(token) {
    return () => {
      if (!this.#maintenanceActive(token)) throw new CrewError('maintenance_cancelled', '群聊维护任务已因状态重置而失效', 409)
    }
  }

  // Public/manual rescue: rotate one employee to a fresh DSH session without
  // ever calling the already-overfull session. The old session log is archived.
  async rescueEmployeeSession(roomId, employeeId) {
    const snap = await this.store.snapshot()
    const room = snap.state.rooms.find(r => r.id === roomId)
    const emp = snap.state.employees.find(e => e.id === employeeId)
    if (!room || !emp) throw new CrewError('session_rescue_target_missing', '找不到要换新会话的群聊或员工', 404)
    if (!(room.members || []).some(m => m.employeeId === employeeId)) throw new CrewError('employee_not_in_room', '该员工不在这个群聊中', 400)
    const key = this.#key(roomId, employeeId)
    if (this.active.has(key)) throw new CrewError('employee_busy', '该员工正在执行任务，请先停止或等待本轮结束后再换新会话', 409)
    return this.#rescueEmployeeSession({ roomId, employeeId, reason: 'manual' })
  }

  async #rescueEmployeeSession({ roomId, employeeId, reason = 'manual', noticeSuffix = '' }) {
    if (this.disposed) return { ok: false, reason: 'disposed' }
    const snap = await this.store.snapshot()
    const room = snap.state.rooms.find(r => r.id === roomId)
    const emp = snap.state.employees.find(e => e.id === employeeId)
    if (!room || !emp) throw new CrewError('session_rescue_target_missing', '找不到要换新会话的群聊或员工', 404)
    const key = this.#key(roomId, employeeId)
    const old = this.#getBinding(key) || {}
    const workspaceKey = workspaceKeyOf(room.workspacePath)
    const existing = this.handles.get(key)
    if (existing) {
      this.handles.delete(key)
      try { await existing.handle?.dispose?.() } catch (err) { this.#warn(`dispose rescued handle failed: ${formatError(err)}`) }
    }
    const handoff = await this.#buildRescueHandoff({ room, state: snap.state, emp, reason })
    const publicMessages = snap.state.messages.filter(m => m && m.roomId === roomId && m.type !== 'status')
    const last = publicMessages.length ? publicMessages[publicMessages.length - 1] : null
    if (old.sessionId) {
      this.bindings.archives.push({
        roomId, employeeId, sessionId: old.sessionId, workspaceKey: old.workspaceKey || workspaceKey,
        archivedAt: Date.now(), cursorMessageId: old.cursorMessageId || null,
        summaryPath: old.handoffSummaryPath || null, reason,
      })
      if (this.bindings.archives.length > 2000) this.bindings.archives.splice(0, this.bindings.archives.length - 2000)
    }
    // Replace (not merge) the binding: the old sessionId/cursor must never be
    // resumed again, and any inline handoff must stay resolvable after restart.
    this.bindings.bindings[key] = {
      workspaceKey, cursorMessageId: last ? last.id : (old.cursorMessageId || ''),
      updatedAt: Date.now(), handoffSummaryPath: handoff.path || null,
      ...(handoff.path ? {} : { handoffInline: handoff.text }),
      contextTokens: 0, rescue: { reason, at: Date.now() },
    }
    this.#saveBindings()
    await this.store.command('agent.fault.clear', { employeeId }).catch(err => this.#warn(`rescue fault clear failed: ${formatError(err)}`))
    const notice = reason === 'context_overflow'
      ? `♻ 检测到 ${emp.name} 的 DSH 会话上下文超限，已换新会话并交接最近阶段上下文；旧会话日志保留。`
      : `♻ 已为 ${emp.name} 换新 DSH 会话并交接最近阶段上下文；旧会话日志保留。`
    await this.#addSystem(roomId, `${notice}${noticeSuffix ? ` ${noticeSuffix}` : ''}`, 'info')
    return { ok: true, roomId, employeeId, employeeName: emp.name, archivedSessionId: old.sessionId || null, handoffPath: handoff.path || null, handoffInline: !handoff.path, handoffSource: handoff.source }
  }

  async #buildRescueHandoff({ room, state, emp, reason }) {
    const publicMessages = (state.messages || []).filter(m => m && m.roomId === room.id && m.type !== 'status')
    const recent = publicMessages.slice(-20).map(m => {
      const sender = m.type === 'user'
        ? '用户'
        : m.type === 'assistant'
          ? (((state.employees || []).find(e => e.id === m.senderId) || {}).name || m.senderId || '同事')
          : '系统'
      return { id: m.id, type: m.type || 'message', senderName: sender, content: truncate(String(m.content || '').replace(/\s+/g, ' '), 1200) }
    })
    let projectSummary = ''
    try {
      const overview = await this.pk.overview(room.workspacePath)
      if (overview && overview.initialized) projectSummary = truncate(String(overview.summary || ''), 6000)
    } catch (err) { this.#warn(`rescue handoff project overview failed: ${formatError(err)}`) }
    let previousSummary = ''
    if (room.summaryLastPath && room.workspacePath) {
      try { previousSummary = truncate((await this.pk.readFile(room.workspacePath, room.summaryLastPath)).content, 4000) } catch { /* missing old summary is fine */ }
    }
    const taskLines = (state.tasks || []).filter(t => t && t.roomId === room.id).slice(-20).map(t => `- ${t.id || 'task'} · ${t.title || '未命名任务'} · ${t.status || 'todo'}${t.assignee ? ` · ${t.assignee}` : ''}`)
    const recentLines = recent.map(m => `- ${m.senderName}：${m.content}`)
    const anchorParts = [
      `## 项目知识摘要（.project，截断）\n${truncate(projectSummary, 2500) || '（当前工作区没有可读的 .project 摘要）'}`,
      `## 当前任务卡（最近 20 张）\n${truncate(taskLines.length ? taskLines.join('\n') : '（无）', 1300)}`,
      `## 最近群聊消息（有界窗口，最多 20 条）\n${truncate(recentLines.length ? recentLines.join('\n') : '（无）', 3000)}`,
    ]
    let body = [
      '# 会话救援交接',
      '',
      `> 救援原因：${reason === 'context_overflow' ? '原 DSH 会话上下文长度超限，旧会话无法再发送请求' : '用户要求手动换新该员工的 DSH 会话'}。`,
      '> 这是确定性的有界交接包；原会话日志已归档保留，新会话不能假设旧会话未确认的操作已经完成。',
      '> 继续前请先读取 `.project/README.md` 并核对项目文件与任务卡；如不确定，先向用户确认。',
      '',
      `## 上一份阶段总结（若存在，截断）\n${previousSummary || '（无）'}`,
      '',
      ...anchorParts,
    ].join('\n')
    let source = 'deterministic'
    if (room.summaryEnabled !== false) {
      try {
        const result = await generateRoomSummary({
          ctx: this.ctx, room,
          messages: recent.map(m => ({ id: m.id, type: m.type, senderName: m.senderName, content: m.content })),
          previousSummary, rounds: '会话救援交接', timeoutMs: 15000, logger: this.logger,
        })
        const rendered = renderRoomSummary(result.section, {
          roomId: room.id, roomName: room.name, rounds: '会话救援交接',
          createdAt: new Date().toISOString(), model: result.model,
        })
        body = [truncate(rendered, 5000), '', ...anchorParts].join('\n')
        source = 'ai+fallback'
      } catch (err) {
        this.#warn(`rescue summary unavailable, using deterministic handoff: ${formatError(err)}`)
      }
    }
    const content = truncate([
      '<!-- dsh-crew:rescue-handoff -->',
      body,
    ].join('\n'), 11800)
    let path = ''
    if (room.workspacePath) {
      const safeRoom = String(room.id || 'room').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 40) || 'room'
      const safeEmp = String(emp.id || 'emp').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 32) || 'emp'
      const filename = `rescue-${safeRoom}-${Date.now()}-${safeEmp}.md`
      try { path = (await this.pk.writeGroupSummary(room.workspacePath, { filename, content })).path } catch (err) { this.#warn(`write rescue handoff failed, using inline handoff: ${formatError(err)}`) }
    }
    return { path, text: content, source }
  }

  async #afterHumanRound(chain, token) {
    if (!this.#maintenanceActive(token)) return
    const roomId = chain.roomId
    this.#restoreStatusCleanupRetries(true)
    await this.#retryPendingSummaryCleanup().catch(err => this.#warn(`pending summary cleanup failed: ${formatError(err)}`))
    if (!this.#maintenanceActive(token)) return
    try { await this.store.command('room.roundDone', { roomId }, { guard: this.#maintenanceGuard(token) }) } catch (err) { this.#warn(`record human round failed: ${formatError(err)}`); return }
    if (!this.#maintenanceActive(token)) return
    let snap = await this.store.snapshot()
    if (!this.#maintenanceActive(token)) return
    let room = snap.state.rooms.find(r => r.id === roomId)
    if (!room || room.summaryEnabled === false) return
    // Never summarize/rotate while any employee is still replying.
    if (this.activeTurns().some(t => t.roomId === roomId)) return
    const humanRounds = Number(room.humanRounds) || 0
    const interval = Math.max(1, Number(room.summaryIntervalRounds) || 20)
    const duePeriodic = humanRounds - (Number(room.summaryAfterRound) || 0) >= interval
    const thresholdEmployees = []
    for (const member of room.members || []) {
      const emp = snap.state.employees.find(e => e.id === member.employeeId)
      if (!emp) continue
      const binding = this.#getBinding(this.#key(roomId, emp.id))
      if (!binding || !binding.sessionId) continue
      const tokens = Number(binding.contextTokens) || 0
      if (tokens > 0 && tokens >= await this.#contextLimit(room, emp)) thresholdEmployees.push(emp.id)
    }
    const newTask = Boolean(chain.newTask)
    if (!duePeriodic && !newTask && !thresholdEmployees.length) return
    const summary = await this.#summarizeRoom(roomId, token)
    if (!summary || !this.#maintenanceActive(token)) return
    if (this.activeTurns().some(t => t.roomId === roomId)) return
    if (!summary.path) return
    const targets = newTask ? (room.members || []).map(m => m.employeeId) : thresholdEmployees
    if (targets.length) await this.#rotateRoomSessions(roomId, targets, summary.path, token)
  }

  async #summarizeRoom(roomId, token) {
    if (!this.#maintenanceActive(token)) return null
    const snap = await this.store.snapshot()
    const room = snap.state.rooms.find(r => r.id === roomId)
    if (!room) return null
    const all = snap.state.messages.filter(m => m.roomId === roomId && m.type !== 'status')
    const { start, cursorFound } = summaryMessageStart(all, room.summaryLastMessageId, 40)
    const fresh = all.slice(start)
    if (!fresh.length) return { path: room.summaryLastPath || '', title: room.summaryLastTitle || '', skipped: true }
    const fresh2 = await this.store.snapshot().catch(() => null)
    const state = fresh2 ? fresh2.state : snap.state
    const messages = fresh.map(m => ({
      id: m.id, type: m.type, senderId: m.senderId,
      senderName: m.type === 'user' ? '用户' : m.type === 'assistant'
        ? ((state.employees.find(e => e.id === m.senderId) || {}).name || m.senderId || '同事')
        : '系统',
      content: m.content || '',
    }))
    let previousSummary = ''
    if (room.summaryLastPath && room.workspacePath) {
      try { previousSummary = (await this.pk.readFile(room.workspacePath, room.summaryLastPath)).content } catch { /* ignore missing old summary */ }
    }
    try {
      const result = await generateRoomSummary({
        ctx: this.ctx, room, messages, previousSummary,
        rounds: `${(Number(room.summaryAfterRound) || 0) + 1}–${Number(room.humanRounds) || 0}`,
        cursorLost: !cursorFound,
        logger: this.logger,
      })
      if (!this.#maintenanceActive(token)) return null
      const humanRounds = Number(room.humanRounds) || 0
      const safeId = String(room.id).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 60) || 'room'
      const filename = `${safeId}-${Date.now()}-r${humanRounds}.md`
      const content = renderRoomSummary(result.section, {
        roomId: room.id, roomName: room.name, rounds: `${(Number(room.summaryAfterRound) || 0) + 1}–${humanRounds}`,
        createdAt: new Date().toISOString(), model: result.model,
      })
      const saved = await this.pk.writeGroupSummary(room.workspacePath, { filename, content })
      if (!this.#maintenanceActive(token)) {
        try { await this.pk.removeGroupSummary(room.workspacePath, saved.path) } catch (cleanupErr) { this.#warn(`remove orphan summary failed: ${formatError(cleanupErr)}`) }
        return null
      }
      const last = all[all.length - 1]
      try {
        await this.store.command('room.summaryDone', { roomId, round: humanRounds, messageId: last && last.id || '', path: saved.path, title: result.section.title }, { guard: this.#maintenanceGuard(token) })
      } catch (commitErr) {
        // A failed commit may have persisted nothing even though the token is
        // still active (e.g. an invalid round or a lock/state error). Retry
        // reading state before deciding; unknown state is never treated as
        // "unregistered", because deleting a file that was actually registered
        // would break the room cursor. Uncertain cleanup is queued with a
        // verification marker instead.
        const registration = await this.#summaryRegistrationStatus(roomId, saved.path, room.workspacePath)
        if (registration.known) {
          if (!registration.registered) await this.#compensateOrphanSummary({ workspacePath: room.workspacePath, path: saved.path, roomId, verify: false })
        } else {
          this.#queueSummaryCleanup({ workspacePath: room.workspacePath, path: saved.path, roomId, verify: true })
          this.#scheduleSummaryCleanupRetry()
        }
        if (!this.#maintenanceActive(token)) return null
        throw commitErr
      }
      this.summaryFailureNotified.delete(roomId)
      return { path: saved.path, title: result.section.title, skipped: false }
    } catch (err) {
      this.#warn(`room summary failed: ${formatError(err)}`)
      if (!this.#maintenanceActive(token)) return null
      if (!this.summaryFailureNotified.has(roomId)) {
        this.summaryFailureNotified.add(roomId)
        await this.#addSystem(roomId, `⚠ 群聊自动总结失败：${formatError(err)}；未切换员工会话，下一轮会继续尝试。`, 'danger', 0, { guard: this.#maintenanceGuard(token) }).catch(() => {})
      }
      return null
    }
  }

  async #rotateRoomSessions(roomId, employeeIds, summaryPath, token) {
    if (!summaryPath || !this.#maintenanceActive(token)) return
    const snap = await this.store.snapshot()
    const room = snap.state.rooms.find(r => r.id === roomId)
    if (!room) return
    if (this.activeTurns().some(t => t.roomId === roomId)) return
    const publicMessages = snap.state.messages.filter(m => m.roomId === roomId && m.type !== 'status')
    const lastMessageId = publicMessages.length ? publicMessages[publicMessages.length - 1].id : ''
    const workspaceKey = workspaceKeyOf(room.workspacePath)
    const targets = [...new Set(employeeIds)].filter(id => (room.members || []).some(m => m.employeeId === id))
    let changed = 0
    for (const employeeId of targets) {
      if (!this.#maintenanceActive(token)) return
      const key = this.#key(roomId, employeeId)
      const rec = this.handles.get(key)
      if (rec) {
        this.handles.delete(key)
        try { await rec.handle?.dispose?.() } catch (err) { this.#warn(`dispose rotated handle failed: ${formatError(err)}`) }
      }
      const old = this.#getBinding(key) || {}
      if (old.sessionId) {
        this.bindings.archives.push({
          roomId, employeeId, sessionId: old.sessionId, workspaceKey: old.workspaceKey || workspaceKey,
          archivedAt: Date.now(), cursorMessageId: old.cursorMessageId || null, summaryPath,
        })
        if (this.bindings.archives.length > 2000) this.bindings.archives.splice(0, this.bindings.archives.length - 2000)
      }
      this.bindings.bindings[key] = {
        workspaceKey, cursorMessageId: lastMessageId || old.cursorMessageId || '',
        updatedAt: Date.now(), handoffSummaryPath: summaryPath, contextTokens: 0,
      }
      changed += 1
    }
    if (changed) {
      if (!this.#maintenanceActive(token)) return
      this.#saveBindings()
      await this.#addSystem(roomId, `已归档当前阶段总结（.project/${summaryPath}），并为 ${changed} 位员工开启新 DSH 会话；旧会话日志保留。`, 'info', 0, { guard: this.#maintenanceGuard(token) }).catch(() => {})
    }
  }

  // ── agent lifecycle + scoped persona / skills / tools ──────────────────────
  async #ensureAgent({ room, emp, catalog, projectOverview }) {
    const key = this.#key(room.id, emp.id)
    const workspaceKey = workspaceKeyOf(room.workspacePath)
    const role = (room.members.find(m => m.employeeId === emp.id) || {}).role || ''
    const fingerprint = JSON.stringify({
      emp: {
        name: emp.name, title: emp.title, soul: emp.soul, skills: emp.skills || [], model: emp.model,
        skillTags: cleanSkillTags(emp.skillTags),
        memory: normalizeMemoryText(emp.memory), memoryCapacity: emp.memoryCapacity || DEFAULT_MEMORY_CAPACITY,
      },
      room: {
        name: room.name, topic: room.topic, rules: room.rules, role, workspacePath: room.workspacePath,
        autoHandoff: roomAutoHandoff(room), handoffLimit: normalizeHandoffLimit(room.handoffLimit, DEFAULT_HANDOFF_LIMIT),
        members: room.members.map(m => ({ id: m.employeeId, role: m.role || '' })),
      },
    })
    let binding = this.#getBinding(key)
    // R08: a room rebound to a different workspace must not resume the old
    // project's DSH Session. Cut the Crew binding so a fresh session is created
    // (DSH's own session history is left untouched), and drop the old handle.
    if (binding && binding.sessionId && binding.workspaceKey !== workspaceKey) {
      const legacyUnverified = typeof binding.workspaceKey !== 'string' || !binding.workspaceKey
      if (legacyUnverified) {
        this.#warn(`legacy binding for ${key} has no workspaceKey; refusing to resume it and starting a fresh DSH session`)
        await this.#addSystem(room.id, `⚠ ${emp.name} 的旧会话绑定缺少工作区标识，无法确认其是否仍属于当前项目；已为当前工作区新建 DSH 会话（旧 DSH 历史日志保留，不会删除）。`, 'info', 1)
      } else {
        this.#warn(`workspace changed for ${key}; cutting Crew binding and starting a fresh DSH session`)
      }
      delete this.bindings.bindings[key]
      this.#saveBindings()
      binding = null
    }
    const existing = this.handles.get(key)
    if (existing && existing.fingerprint === fingerprint) {
      try {
        this.#applyRoomPermission(room, existing.handle && existing.handle.agent)
      } catch (err) {
        // A handle whose required permission preset could not be applied is not
        // a valid cached handle: dispose it and surface the failure.
        try { await existing.handle?.dispose?.() } catch { /* ignore */ }
        this.handles.delete(key)
        throw err
      }
      return existing
    }
    if (existing) {
      try { await existing.handle.dispose() } catch { /* ignore */ }
      this.handles.delete(key)
    }
    const agents = this.ctx.get('agents')
    if (!agents || typeof agents.create !== 'function') throw new Error('DSH Agent 服务不可用')
    const agentOptions = this.#agentOptions(emp, catalog)
    const makeSetup = isResume => (agentCtx, agent) => {
      this.#setupScope(agentCtx, { room, emp, agent })
      if (isResume && agent && agent.model && typeof agent.model.select === 'function') {
        try { agent.model.select(agentOptions) } catch (err) {
          const e = new Error(`DSH 模型选择失败：${formatError(err)}；本轮未启动，请检查模型绑定后重试`)
          e.code = 'agent_model_select_failed'
          throw e
        }
      }
    }

    let handle = null
    let sessionId = null
    let freshSession = false
    if (binding && binding.sessionId) {
      try {
        handle = await agents.resume({ resumeSessionId: binding.sessionId, agentOptions, setup: makeSetup(true) })
        sessionId = binding.sessionId
        if (handle && handle.agent && handle.agent.session && handle.agent.session.id && handle.agent.session.id !== binding.sessionId) {
          const actual = handle.agent.session.id
          try { await handle.dispose?.() } catch { /* ignore */ }
          const e = new Error(`恢复的 DSH 会话 ID 不一致（期望 ${binding.sessionId}，实际 ${actual}）；本轮未启动`)
          e.code = 'agent_session_mismatch'
          throw e
        }
      } catch (err) {
        if (err && (err.code === 'agent_scope_failed' || err.code === 'agent_model_select_failed' || err.code === 'agent_session_mismatch')) throw err
        this.#warn(`resume ${key} failed (${formatError(err)}); creating a fresh session`)
        handle = null
        sessionId = null
      }
    }
    if (!handle) {
      sessionId = randomUUID()
      freshSession = true
      handle = await agents.create({ sessionId, agentOptions, meta: { cwd: room.workspacePath }, setup: makeSetup(false) })
      if (handle && handle.agent && handle.agent.session && handle.agent.session.id && handle.agent.session.id !== sessionId) {
        const actual = handle.agent.session.id
        try { await handle.dispose?.() } catch { /* ignore */ }
        const e = new Error(`新建的 DSH 会话 ID 不一致（期望 ${sessionId}，实际 ${actual}）；本轮未启动`)
        e.code = 'agent_session_mismatch'
        throw e
      }
      // R17: a brand-new Session gets a fresh binding without an inherited
      // cursor; a retry can therefore re-deliver context the failed session
      // never actually consumed.
      this.#setBinding(key, { sessionId, workspaceKey, updatedAt: Date.now() })
    }
    try {
      this.#applyRoomPermission(room, handle.agent)
    } catch (err) {
      try { await handle.dispose?.() } catch { /* ignore */ }
      const current = this.#getBinding(key)
      if (freshSession && current && current.sessionId === sessionId) {
        delete this.bindings.bindings[key]
        this.#saveBindings()
      }
      throw err
    }
    const rec = { handle, fingerprint, sessionId, roomId: room.id, employeeId: emp.id, freshSession }
    this.handles.set(key, rec)
    this.cleanupNativeSidebar().catch(() => {})
    return rec
  }

  // Crew 群聊员工的 DSH 会话只属于群聊，不再挂进原生 DSH 工作区侧栏：
  // 每个员工一个原生会话会把左侧塞满，而且用户在原生对话里的回复会被当成
  // 本轮结果回流到群聊。这里同时清理旧版本通过 attachSession 挂进去的记录
  // （只解除归属，保留会话日志与用户工作区）；需要排查看轨迹时走群聊回复上的
  // 「DSH 会话」弹窗（/session-trace 只读读取）。
  async cleanupNativeSidebar() {
    try {
      const reg = this.ctx.get('workspaceRegistry')
      if (!reg || typeof reg.list !== 'function') return
      const owned = new Set()
      for (const b of Object.values(this.bindings.bindings || {})) if (b && b.sessionId) owned.add(b.sessionId)
      for (const rec of this.handles.values()) if (rec && rec.sessionId) owned.add(rec.sessionId)
      for (const sid of this.runsBySession.keys()) owned.add(sid)
      for (const ws of reg.list() || []) {
        if (!ws || !Array.isArray(ws.sessionIds)) continue
        const title = String(typeof ws.title === 'string' ? ws.title : '')
        // Old versions created this dedicated workspace title for Crew turns.
        // Everything inside it belongs to Crew, including sessions whose
        // employee/binding was deleted or cleared after a restart, so they are
        // not discoverable through the current bindings/handles/runs maps.
        const crewOnly = / · Crew 员工会话$/.test(title)
        const targets = crewOnly ? ws.sessionIds.slice() : ws.sessionIds.filter(id => owned.has(id))
        if (!targets.length) {
          // Fully orphaned Crew-only workspace (no sessions left to detach).
          if (crewOnly && ws.id !== undefined && typeof reg.delete === 'function') {
            try { await reg.delete(ws.id) }
            catch (err) { this.#warn(`delete legacy Crew workspace failed: ${formatError(err)}`) }
          }
          continue
        }
        if (typeof ws.detachSession !== 'function') continue
        let detachFailed = false
        for (const id of targets) {
          try { await ws.detachSession(id) }
          catch (err) {
            detachFailed = true
            this.#warn(`detach legacy Crew session ${id} failed: ${formatError(err)}`)
          }
        }
        // Only remove a Crew-only workspace once every session is confirmed
        // detached from it; regular user workspaces are never deleted.
        const remaining = Array.isArray(ws.sessionIds) ? ws.sessionIds.length : targets.length
        if (crewOnly && !detachFailed && remaining === 0 && ws.id !== undefined && typeof reg.delete === 'function') {
          try { await reg.delete(ws.id) }
          catch (err) { this.#warn(`delete legacy Crew workspace failed: ${formatError(err)}`) }
        }
      }
    } catch (err) { this.#warn(`cleanup native sidebar failed: ${formatError(err)}`) }
  }

  #setupScope(agentCtx, { room, emp, agent }) {
    const role = (room.members.find(m => m.employeeId === emp.id) || {}).role || '群成员'
    const persona = [
      '【Crew 员工身份】',
      `你是「${emp.name}」，岗位：${emp.title || '团队成员'}。`,
      '',
      emp.soul || '（未填写人设）',
      '',
      `你当前服务的群聊：「${room.name}」。你在本群的责任定位：${role}。`,
      `项目工作区：${room.workspacePath}。项目知识只在该工作区的 .project/ 目录。`,
      '请始终以这位员工的身份、性格与工作方式回应；遵守群规、.project/README.md 与各目录 README.md 的项目规范和编辑格式。',
    ].join('\n')
    const skillTags = cleanSkillTags(emp.skillTags)
    const skillsText = [
      `【你的岗位技能标签】${skillTags.length ? skillTags.join('、') : '（未设置技能标签，按岗位和人设判断）'}`,
      '你可以自己从 DSH 技能库和 Crew 技能包中寻找并获取技能，不需要用户手动为你配置：',
      '1. 需要方法时，先调用 crew_skill_search：可以传入当前任务关键词，也可以留空；它会结合你的岗位、技能标签和任务意图推荐 DSH 技能库、Crew 内置和自定义技能包。',
      '2. 选定相关技能后，调用 crew_skill_load 加载完整说明（DSH 技能也可以用内置 skill 工具加载），再按技能指引完成任务。',
      '3. 只加载当前任务真正需要的 1–3 个技能，不要一次加载全部；不要向用户索要技能配置。',
      '4. 如果技能库中没有匹配项，就按你的岗位能力、人设和常识完成任务。',
    ].join('\n')
    const memoryText = normalizeMemoryText(emp.memory)
    const memoryCapacity = emp.memoryCapacity || DEFAULT_MEMORY_CAPACITY
    const memoryUsed = memoryCharCount(memoryText)
    const memoryPrompt = [
      `【你的长期记忆文件 · ${memoryUsed}/${memoryCapacity} 字符】`,
      '这是只属于你的跨项目长期记忆。项目事实、正文和细节留在项目工作区的 .project/；这里只记长期有效的偏好、职责教训、关键结论与导航指针，不要写密钥或编造事实。',
      `你可以调用 crew_memory_read 读取当前记忆文件，用 crew_memory_write 维护它（mode=replace 全量重写/整理，mode=append 追加）。记忆文件容量为 ${memoryCapacity} 字符，超出会被拒绝；请主动压缩、合并、删旧，保持精简有用。`,
      '--- 当前记忆文件开始 ---',
      memoryText || '（空）',
      '--- 当前记忆文件结束 ---',
    ].join('\n')
    // R10: scope initialization is fail-closed. A missing or throwing
    // restriction/registration/prompt setup must prevent the turn from starting;
    // a partially initialized handle is never treated as ready.
    const scopeFail = (message, err) => {
      const e = new Error(`${message}：${formatError(err)}；本轮未启动，请检查 DSH Agent 能力或插件配置后重试`)
      e.code = 'agent_scope_failed'
      return e
    }
    try {
      if (!agentCtx.systemPrompt || typeof agentCtx.systemPrompt.section !== 'function') throw new Error('systemPrompt.section 不可用')
      agentCtx.systemPrompt.section({ name: 'dsh-crew:identity', order: 30, interpolate: false, text: persona })
      agentCtx.systemPrompt.section({ name: 'dsh-crew:memory', order: 35, interpolate: false, text: memoryPrompt })
      agentCtx.systemPrompt.section({ name: 'dsh-crew:skills', order: 40, interpolate: false, text: skillsText })
    } catch (err) { throw scopeFail('人设/记忆/技能提示初始化失败（systemPrompt）', err) }
    try {
      if (!agentCtx.tools || typeof agentCtx.tools.register !== 'function') throw new Error('tools.register 不可用，无法注册 Crew 工具')
      for (const def of this.#buildTools({ room, emp, agent })) {
        agentCtx.tools.register(def)
      }
    } catch (err) { throw scopeFail('Crew 工具注册失败（tools.register）', err) }
  }

  // ── crew tools (project knowledge + task cards + skills) ──────────────────
  #buildTools({ room, emp, agent }) {
    const path = room.workspacePath
    const self = this
    const requireApproval = (exec, toolName, reason) => self.#requireCrewApproval(exec, toolName, reason, room)
    const skillService = () => {
      try { return typeof self.ctx.get === 'function' ? self.ctx.get('skills') : self.ctx.skills } catch { return null }
    }
    const crewSkillEntries = async () => {
      const snap = await self.store.snapshot()
      const custom = Array.isArray(snap.state.customSkills) ? snap.state.customSkills : []
      return [
        ...SKILL_LIBRARY.map(s => ({
          name: s.name, description: s.description, whenToUse: s.whenToUse || '',
          tags: [...(s.tags || [])], source: 'builtin', provider: 'dsh-crew', version: s.version || '1.0.0', body: s.body,
        })),
        ...custom.map(s => ({
          name: s.name, description: s.description || '', whenToUse: s.whenToUse || '',
          tags: Array.isArray(s.tags) ? [...s.tags] : [], source: 'custom', provider: 'dsh-crew', version: s.version || '1.0.0', body: s.body || '',
        })),
      ]
    }
    const dshSkillSnapshot = async () => {
      const svc = skillService()
      if (!svc || (typeof svc.list !== 'function' && typeof svc.snapshot !== 'function')) return { available: false, complete: false, skills: [], error: '当前 DSH 未提供技能库服务（skills）' }
      try {
        const options = { cwd: path, scope: agent }
        const snapshot = typeof svc.snapshot === 'function' ? await svc.snapshot(options) : { skills: await svc.list(options), complete: true }
        const raw = Array.isArray(snapshot) ? snapshot : (snapshot && Array.isArray(snapshot.skills) ? snapshot.skills : [])
        const skills = raw.filter(s => s && typeof s.name === 'string' && !(s.invocation && s.invocation.modelInvocable === false)).map(s => ({
          name: s.name, description: typeof s.description === 'string' ? s.description : '',
          whenToUse: typeof s.whenToUse === 'string' ? s.whenToUse : '',
          tags: [], source: typeof s.source === 'string' ? s.source : 'dsh',
          provider: typeof s.provider === 'string' ? s.provider : 'dsh',
        }))
        return { available: true, complete: !(snapshot && snapshot.complete === false), skills, error: '' }
      } catch (err) {
        return { available: false, complete: false, skills: [], error: formatError(err) }
      }
    }
    const allSkillEntries = async () => {
      const map = new Map()
      for (const entry of await crewSkillEntries()) map.set(entry.name, entry)
      const dsh = await dshSkillSnapshot()
      for (const entry of dsh.skills) map.set(entry.name, entry)
      return { entries: [...map.values()], dsh }
    }
    const skillSourceLabel = source => {
      if (source === 'builtin') return 'Crew 内置'
      if (source === 'custom') return '自定义'
      if (source === 'project-dsh' || source === 'project-agents') return '项目'
      if (source === 'user-dsh' || source === 'user-agents') return '用户'
      if (source === 'bundled') return 'DSH 内置'
      return source || 'DSH'
    }
    const statusNames = { todo: '待办', doing: '进行中', blocked: '阻塞', done: '已完成' }

    const tasksOfRoom = async () => {
      const snap = await self.store.snapshot()
      return snap.state.tasks.filter(t => t.roomId === room.id)
    }
    const resolveAssignee = async value => {
      if (value === undefined || value === null) return undefined
      const s = String(value).trim()
      if (!s) return ''
      if (s === 'you' || s === '你' || s === '用户') return 'you'
      const snap = await self.store.snapshot()
      const found = snap.state.employees.find(e => e.id === s || e.name === s)
      if (!found) throw new Error(`找不到员工负责人：${s}`)
      return found.id
    }

    return [
      stringTool({
        name: 'crew_skill_search',
        description: '搜索当前可用的技能库：同时查询 DSH 技能库（当前工作区与你的 Agent 范围）、Crew 内置技能包和用户自定义技能包。可以按任务关键词搜索；不传 query 时会根据你的岗位和技能标签推荐。只返回摘要，加载全文请用 crew_skill_load 或内置 skill 工具。',
        properties: {
          query: { type: 'string', description: '可选：任务关键词或能力需求，例如 "Vue 性能优化"、"数据分析报表"；留空则按你的岗位和技能标签推荐' },
          limit: { type: 'number', description: '可选：返回数量，默认 12，最多 30' },
        },
        execute: async args => {
          const snap = await self.store.snapshot()
          const current = snap.state.employees.find(e => e.id === emp.id) || emp
          const tags = cleanSkillTags(current.skillTags)
          const title = String(current.title || '')
          const { entries, dsh } = await allSkillEntries()
          const query = String(args.query || '').trim()
          const limit = Math.max(1, Math.min(30, Number.isInteger(Number(args.limit)) ? Number(args.limit) : 12))
          const scored = searchSkillEntries(entries, { query, tags, title, limit })
          const chosen = query ? scored.filter(e => e._queryHit) : scored
          const lines = [`你的岗位：${title || '未填写'} · 技能标签：${tags.length ? tags.join('、') : '未设置'}`]
          if (!dsh.available) lines.push(`（DSH 技能库暂不可用：${dsh.error || '未知原因'}；以下仅来自 Crew 内置/自定义技能包）`)
          else if (!dsh.complete) lines.push('（DSH 技能库本次发现不完整，结果可能缺少部分技能）')
          if (!chosen.length) {
            lines.push(`没有找到与「${query}」匹配的技能。技能库当前共 ${entries.length} 项；可以换一个更短的关键词，或留空查看按岗位和标签推荐。`)
          } else {
            lines.push(query ? `按「${query}」匹配到 ${chosen.length} 项（技能库共 ${entries.length} 项）：` : `按岗位与技能标签推荐（共 ${entries.length} 项，显示前 ${chosen.length} 项）：`)
            for (const entry of chosen) {
              lines.push(`- ${entry.name} [${skillSourceLabel(entry.source)}]：${entry.description || '（无描述）'}`)
              if (entry.whenToUse) lines.push(`  适用：${truncate(entry.whenToUse, 160)}`)
              if (Array.isArray(entry.tags) && entry.tags.length) lines.push(`  标签：${entry.tags.join('、')}`)
            }
            lines.push('下一步：用 crew_skill_load 加载选中的技能全文（DSH 技能也可以直接用内置 skill 工具）。只加载当前任务真正需要的技能。')
          }
          return lines.join('\n')
        },
      }),
      stringTool({
        name: 'crew_skill_load',
        description: '加载 DSH 技能库或 Crew 技能包（内置/自定义）中某个技能的完整说明。先用 crew_skill_search 找到名称；DSH 技能也可以直接用内置 skill 工具加载。',
        properties: { name: { type: 'string', description: '技能名称（kebab-case，例如 dsh-doc、vue-review）' } },
        required: ['name'],
        execute: async args => {
          const name = String(args.name || '').trim()
          if (!name) throw new Error('缺少技能名称 name')
          const svc = skillService()
          if (svc && typeof svc.get === 'function') {
            try {
              const def = await svc.get(name, { cwd: path, scope: agent })
              if (def) {
                if (def.invocation && def.invocation.modelInvocable === false) throw new Error(`技能「${name}」仅允许用户调用，当前员工不能加载`)
                return `# 技能：${def.name}@${def.version || ''}（来源：DSH · ${def.source || def.provider || 'skills'}）\n${def.whenToUse ? `\n适用场景：${def.whenToUse}\n` : ''}\n${String(def.content || '')}`
              }
            } catch (err) {
              if (/仅允许用户调用/.test(formatError(err))) throw err
              // DSH lookup failed or unavailable: still allow Crew built-in/custom packs below.
            }
          }
          const crew = (await crewSkillEntries()).find(s => s.name === name)
          if (!crew) throw new Error(`技能「${name}」不存在或当前不可用；请先用 crew_skill_search 搜索技能名称`)
          return `# 技能：${crew.name}@${crew.version}（来源：${crew.source === 'custom' ? 'Crew 自定义' : 'Crew 内置'}）\n${crew.whenToUse ? `\n适用场景：${crew.whenToUse}\n` : ''}\n${crew.body}`
        },
      }),
      stringTool({
        name: 'crew_memory_read',
        description: '读取你的个人长期记忆文件全文与容量（已用/上限字符）。该记忆只属于你，会跨项目/群聊携带。',
        execute: async () => {
          const snap = await self.store.snapshot()
          const current = snap.state.employees.find(e => e.id === emp.id) || emp
          const text = normalizeMemoryText(current.memory)
          const capacity = current.memoryCapacity || DEFAULT_MEMORY_CAPACITY
          const used = memoryCharCount(text)
          return `我的长期记忆文件（${used}/${capacity} 字符，剩余 ${Math.max(0, capacity - used)}）\n\n${text || '（空）'}`
        },
      }),
      stringTool({
        name: 'crew_memory_write',
        description: '维护你的个人长期记忆文件：mode=replace（默认）用新内容整体重写/压缩记忆；mode=append 追加到末尾。写入后总字符数不能超过你的记忆容量，超出会被拒绝（不会静默截断）。',
        properties: {
          content: { type: 'string', description: '要写入的 Markdown 记忆内容（replace 时为整份新记忆；append 时为追加片段）' },
          mode: { type: 'string', enum: ['replace', 'append'], description: 'replace 全量重写（默认）或 append 追加' },
        },
        required: ['content'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_memory_write', `更新 ${emp.name} 的长期记忆文件`)
          const incoming = normalizeMemoryText(args.content)
          const mode = args.mode === 'append' ? 'append' : 'replace'
          // R05: append sends only the delta; the domain command merges it with
          // the latest memory inside the store's serial queue and validates
          // capacity there. Replace carries the observed memory version so a
          // concurrent append cannot be silently overwritten.
          let payload
          if (mode === 'append') {
            payload = { append: incoming }
          } else {
            const snap = await self.store.snapshot()
            const current = snap.state.employees.find(e => e.id === emp.id)
            if (!current) throw new Error('员工已不存在，无法写入记忆')
            payload = { text: incoming, expectedMemoryUpdatedAt: current.memoryUpdatedAt, expectedMemoryVersion: Number.isInteger(current.memoryVersion) && current.memoryVersion >= 0 ? current.memoryVersion : 0 }
          }
          const saved = await self.#saveMemory(emp.id, payload)
          const used = Number(saved && saved.used) || 0
          const capacity = Number(saved && saved.capacity) || (emp.memoryCapacity || DEFAULT_MEMORY_CAPACITY)
          return `已${mode === 'append' ? '追加' : '更新'}你的长期记忆文件：${used}/${capacity} 字符，剩余 ${Math.max(0, capacity - used)} 字符。`
        },
      }),
      stringTool({
        name: 'crew_list_project',
        description: '列出当前群聊绑定项目的 .project/ 摘要、条目索引与文件列表（只读，不返回全文）。',
        execute: async () => {
          const ov = await self.pk.overview(path)
          if (!ov.initialized) return '当前项目工作区尚未初始化 .project/，可调用 crew_init_project。'
          const guides = Array.isArray(ov.guideFiles) ? ov.guideFiles : []
          return `${ov.summary}\n\n目录规范 README（写对应类型文档前必须先读）：\n${guides.length ? guides.map(g => `- ${g.path}`).join('\n') : '- 暂无目录规范（请先整理或初始化项目）'}\n\n文件列表：\n${ov.files.map(f => `- ${f.path}${f.generated ? '（工具生成）' : ''}`).join('\n')}`
        },
      }),
      stringTool({
        name: 'crew_read_project',
        description: '按需读取当前项目 .project/ 下的某个文件全文，例如 SUMMARY.md、README.md、issues/README.md（目录规范；写文档前必读）、features/F-xxx.md、decisions/D-001-xxx.md。',
        properties: { file: { type: 'string', description: '相对 .project/ 的文件路径' } },
        required: ['file'],
        execute: async args => (await self.pk.readFile(path, String(args.file || ''))).content,
      }),
      stringTool({
        name: 'crew_init_project',
        description: '初始化当前项目的 .project/ 目录：创建默认目录、根 README 与各目录 README.md 格式规范、project.yaml 与 SUMMARY.md（已有文件不会被覆盖）。',
        execute: async (_args, exec) => {
          await requireApproval(exec, 'crew_init_project', `初始化 ${room.name} 的 .project/ 知识目录`)
          const ov = await self.pk.ensureInit(path)
          return `已初始化 .project/：${ov.manifest.name}，文件 ${ov.files.length} 个。`
        },
      }),
      stringTool({
        name: 'crew_ask_user',
        description: '在群聊内向用户提出一个或多个问题并等待回答（支持选项、多选与补充文字）。当需要用户拍板、授权方向或缺少关键信息时使用；问题以群聊卡片出现，不打开原生对话。用户等待时间受群设置的“人工响应等待”限制，超时会返回未回答错误。返回值是包含 answers 的 JSON。',
        properties: {
          questions: {
            type: 'array', description: '问题列表',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: '问题 id（可选，默认 q1/q2…）' },
                header: { type: 'string', description: '短标题（可选）' },
                question: { type: 'string', description: '要问用户的问题' },
                detail: { type: 'string', description: '补充说明（可选）' },
                options: {
                  type: 'array', description: '可选项（可选）',
                  items: { type: 'object', properties: { label: { type: 'string' }, description: { type: 'string' } }, required: ['label'] },
                },
                multiSelect: { type: 'boolean', description: '是否允许多选（可选）' },
              },
              required: ['question'],
            },
          },
        },
        required: ['questions'],
        execute: async (args, exec) => {
          const raw = Array.isArray(args.questions) ? args.questions : []
          const prepared = raw.map((q, i) => ({
            ...(q && typeof q === 'object' ? q : {}),
            id: q && typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `q${i + 1}`,
            question: q && typeof q.question === 'string' ? q.question.trim() : '',
          }))
          const questions = sanitizeHitlQuestions(prepared).filter(q => q.question)
          if (!questions.length) throw new Error('至少需要一个有效的问题')
          if (new Set(questions.map(q => q.id)).size !== questions.length) throw new Error('问题 id 不能重复')
          // Go straight to Crew's own HITL card instead of the shared
          // userQuestions waterfall: the native question UI would otherwise
          // attach a card to the employee's DSH session and open a separate
          // native conversation for every employee that asks something.
          const answer = await self.#requestHitlQuestion({
            agent: exec && exec.agent,
            questions,
            ...(exec && exec.signal ? { signal: exec.signal } : {}),
          })
          return JSON.stringify(answer)
        },
      }),
      stringTool({
        name: 'crew_update_project_status',
        description: '更新 .project/ 下某条目的 frontmatter status。issues 状态：open 待修复 / scheduled 已排期 / on_hold 挂起 / fixing 修复中 / testing 送测 / fixed 已修复（送测未通过用 crew_resolve_issue_test 或改回 open）；tasks：todo / doing / testing / done；plans：draft / active / done / dropped / superseded；features：planned / building / done / dropped。decisions 不能由 AI 修改，只能由用户在界面手动编辑。',
        properties: {
          kind: { type: 'string', enum: ['features', 'issues', 'plans', 'tasks'], description: '条目类型' },
          id: { type: 'string', description: '条目前端 id，例如 I-001 / D-001 / T-001 / task-sample-1' },
          status: { type: 'string', description: '目标状态，例如 fixed / dropped / done / accepted / superseded' },
        },
        required: ['kind', 'id', 'status'],
        execute: async (args, exec) => {
          if (String(args.kind) === 'decisions') throw new Error('不能用状态工具修改决策；只有用户明确要求时才可通过 crew_update_decision 经审批修改，AI 不能删除决策')
          await requireApproval(exec, 'crew_update_project_status', `更新 .project/${String(args.kind)}/${String(args.id)} 状态为 ${String(args.status)}`)
          const r = await self.pk.updateStatus(path, { kind: String(args.kind), id: String(args.id), status: String(args.status) })
          return `${r.kind}/${r.id} 状态：${r.oldStatus || '（空）'} → ${r.status}（${r.file}）`
        },
      }),
      stringTool({
        name: 'crew_create_issue',
        description: '在当前项目 .project/issues/ 下新建一个 issue 文件（默认 status: open 待修复），可写类型、严重程度、涉及文件与关联任务，并自动刷新 SUMMARY.md。',
        properties: {
          title: { type: 'string', description: '问题标题' },
          type: { type: 'string', enum: ['bug', 'optimization', 'security', 'performance', 'other'], description: '问题类型：bug 缺陷 / optimization 优化 / security 安全 / performance 性能 / other 其他' },
          severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'], description: '严重程度' },
          status: { type: 'string', description: '初始修复状态（可选，默认 open 待修复）' },
          module: { type: 'string', description: '所属模块（可选）' },
          description: { type: 'string', description: '现象或问题描述' },
          workaround: { type: 'string', description: '临时方案（可选）' },
          files: { type: 'array', items: { type: 'string' }, description: '涉及的文件路径列表（可选）' },
          tasks: { type: 'array', items: { type: 'string' }, description: '关联任务 id 列表，例如 [T-001]（测试中发现的问题要关联当前任务）' },
          taskId: { type: 'string', description: '可选：单个关联任务 id（便于从任务创建 issue）' },
        },
        required: ['title'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_create_issue', `在 .project/issues/ 新建 Issue：${String(args.title || '')}`)
          const r = await self.pk.createIssue(path, {
            title: String(args.title || ''), type: args.type || 'bug', severity: args.severity || 'medium',
            status: args.status || 'open', module: args.module || '',
            description: args.description || '', workaround: args.workaround || '',
            files: args.files || [], tasks: args.tasks || [], taskId: args.taskId || '',
          })
          return `已创建 Issue ${r.id}（${r.type} / ${r.severity} / ${r.status}）${r.tasks.length ? `，关联任务 ${r.tasks.join('、')}` : ''}：.project/${r.file}`
        },
      }),
      stringTool({
        name: 'crew_update_issue',
        description: '更新已有 issue 的类型、严重程度、状态、涉及文件、关联任务或标题；修复摘要请改用 crew_record_issue_fix。',
        properties: {
          id: { type: 'string', description: 'issue id，例如 I-001' },
          title: { type: 'string', description: '新标题（可选）' },
          type: { type: 'string', enum: ['bug', 'optimization', 'security', 'performance', 'other'], description: '问题类型' },
          severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'], description: '严重程度' },
          status: { type: 'string', description: '修复状态：open / scheduled / on_hold / fixing / testing / fixed（也接受中文）' },
          module: { type: 'string', description: '所属模块' },
          files: { type: 'array', items: { type: 'string' }, description: '涉及文件列表（整体替换）' },
          tasks: { type: 'array', items: { type: 'string' }, description: '关联任务 id 列表（整体替换）' },
        },
        required: ['id'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_update_issue', `更新 Issue ${String(args.id)}：${String(args.title || args.status || '')}`)
          const r = await self.pk.updateIssue(path, {
            id: String(args.id), title: args.title, type: args.type, severity: args.severity,
            status: args.status, module: args.module, files: args.files, tasks: args.tasks,
          })
          return `已更新 Issue ${r.id}：状态 ${r.status}，类型 ${r.type}，严重程度 ${r.severity}（${r.file}）`
        },
      }),
      stringTool({
        name: 'crew_record_issue_fix',
        description: '为 issue 追加一轮修复记录（摘要、涉及文件、结果、备注），默认把状态设为 testing（送测）；result 可为 pending 待验证 / passed 已通过 / failed 未通过（未通过时状态回到 open 待修复，成功后自动设为 fixed）。反复修改必须每轮都记录，不要覆盖旧轮次。',
        properties: {
          id: { type: 'string', description: 'issue id，例如 I-001' },
          summary: { type: 'string', description: '本轮修复摘要（必填）' },
          files: { type: 'array', items: { type: 'string' }, description: '本轮涉及的文件' },
          result: { type: 'string', enum: ['pending', 'passed', 'failed'], description: '本轮测试/验证结果（默认 pending 待验证）' },
          note: { type: 'string', description: '本轮备注（可选，例如测试失败原因）' },
          status: { type: 'string', description: '可选：显式指定更新后的修复状态；不填则按 result 自动设为 testing/open/fixed' },
        },
        required: ['id', 'summary'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_record_issue_fix', `记录 Issue ${String(args.id)} 的修复摘要：${String(args.summary || '').slice(0, 80)}`)
          const r = await self.pk.recordIssueFix(path, {
            id: String(args.id), summary: String(args.summary || ''), files: args.files || [],
            result: args.result || 'pending', note: args.note || '', status: args.status,
          })
          return `已记录 Issue ${r.id} 第 ${r.round} 轮修复，结果 ${r.result}，当前状态 ${r.status}（${r.file}）`
        },
      }),
      stringTool({
        name: 'crew_resolve_issue_test',
        description: '登记处于 testing（送测）状态的 issue 测试结果：passed=true 通过 → fixed 已修复；passed=false 未通过 → open 待修复，并把最近一轮结果记为未通过。未开始本轮修改的 issue 不要重复审核。',
        properties: {
          id: { type: 'string', description: 'issue id，例如 I-001' },
          passed: { type: 'boolean', description: '送测是否通过' },
          result: { type: 'string', enum: ['passed', 'failed'], description: '可选：直接给 passed / failed，与 passed 二选一' },
          note: { type: 'string', description: '测试结论或未通过原因（可选）' },
        },
        required: ['id'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_resolve_issue_test', `登记 Issue ${String(args.id)} 送测结果：${args.passed === false || args.result === 'failed' ? '未通过' : '通过'}`)
          const r = await self.pk.resolveIssueTest(path, {
            id: String(args.id), passed: args.passed, result: args.result, note: args.note,
          })
          return `Issue ${r.id} 送测${r.result === 'passed' ? '通过' : '未通过'}，当前状态 ${r.status}${r.round ? `（第 ${r.round} 轮）` : ''}（${r.file}）`
        },
      }),
      stringTool({
        name: 'crew_create_plan',
        description: '新建方案（.project/plans/P-xxx-*.md）：可关联任务 tasks 与前置方案 dependsOn，拓扑图会展示方案—任务关系及完成情况。',
        properties: {
          title: { type: 'string', description: '方案标题' },
          description: { type: 'string', description: '方案正文说明' },
          status: { type: 'string', enum: ['draft', 'active', 'done', 'dropped', 'superseded'], description: '方案状态（默认 draft）' },
          tasks: { type: 'array', items: { type: 'string' }, description: '关联任务 id 列表' },
          dependsOn: { type: 'array', items: { type: 'string' }, description: '前置方案 id 列表' },
          module: { type: 'string', description: '所属模块（可选）' },
        },
        required: ['title'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_create_plan', `新建方案：${String(args.title || '')}`)
          const r = await self.pk.createPlan(path, {
            title: String(args.title || ''), description: args.description || '', status: args.status || 'draft',
            tasks: args.tasks || [], dependsOn: args.dependsOn || [], module: args.module || '',
          })
          return `已创建方案 ${r.id}：.project/${r.file}${r.tasks.length ? `，关联任务 ${r.tasks.join('、')}` : ''}`
        },
      }),
      stringTool({
        name: 'crew_update_plan',
        description: '更新方案的状态、说明、关联任务、前置依赖或标题。',
        properties: {
          id: { type: 'string', description: '方案 id，例如 P-001' },
          title: { type: 'string', description: '新标题（可选）' },
          status: { type: 'string', enum: ['draft', 'active', 'done', 'dropped', 'superseded'], description: '方案状态' },
          description: { type: 'string', description: '方案说明正文（整体替换）' },
          tasks: { type: 'array', items: { type: 'string' }, description: '关联任务 id 列表（整体替换）' },
          dependsOn: { type: 'array', items: { type: 'string' }, description: '前置方案 id 列表（整体替换）' },
          module: { type: 'string', description: '所属模块' },
        },
        required: ['id'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_update_plan', `更新方案 ${String(args.id)}`)
          const r = await self.pk.updatePlan(path, {
            id: String(args.id), title: args.title, status: args.status, description: args.description,
            tasks: args.tasks, dependsOn: args.dependsOn, module: args.module,
          })
          return `已更新方案 ${r.id}：状态 ${r.status}，关联任务 ${r.tasks.join('、') || '无'}（${r.file}）`
        },
      }),
      stringTool({
        name: 'crew_append_decision',
        description: '新增一条决策规则（写入新的 .project/decisions/D-xxx-*.md）。决策可全局适用或针对特定功能，并可设置执行力度：strict 严格执行 / standard 规范 / advisory 建议。AI 可以新增决策，不能删除决策，也不能主动修改已有决策；修改已有决策需用户明确要求并通过 crew_update_decision 的审批授权，删除只能由用户在界面手动操作。',
        properties: {
          title: { type: 'string', description: '决策标题' },
          body: { type: 'string', description: '规则内容（Markdown）：规则是什么、为什么、如何执行' },
          level: { type: 'string', enum: ['strict', 'standard', 'advisory'], description: '执行力度：strict 严格执行 / standard 规范 / advisory 建议（默认 standard）' },
          scope: { type: 'string', enum: ['global', 'feature'], description: '适用范围：global 全局规则 / feature 针对特定功能的规则（默认 global）' },
          feature: { type: 'string', description: '当 scope=feature 时必填：关联功能 id 或文件，例如 F-001' },
        },
        required: ['title', 'body'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_append_decision', `新增项目决策：${String(args.title || '')}`)
          const r = await self.pk.appendDecision(path, {
            title: String(args.title || ''), body: String(args.body || ''), status: 'accepted',
            level: args.level || 'standard', scope: args.scope || 'global', feature: args.feature || '',
          })
          return `已新增决策 ${r.id}（${args.level || 'standard'} · ${r.scope === 'feature' ? `功能 ${r.feature}` : '全局'}）：.project/${r.file}`
        },
      }),
      stringTool({
        name: 'crew_update_decision',
        description: '按用户明确授权修改一条已有决策（.project/decisions/D-xxx-*.md）：可改标题、规则内容、执行力度（strict/standard/advisory）、适用范围与关联功能，保留 id/file。只有在用户于当前对话中明确要求修改某条决策时才能调用；AI 不能主动修改决策，且每次修改都必须经 DSH 审批由用户明确授权；AI 不能删除决策（删除只能由用户在界面手动操作）。',
        properties: {
          id: { type: 'string', description: '要修改的决策 id，例如 D-001' },
          file: { type: 'string', description: '可选：决策文件相对路径' },
          reason: { type: 'string', description: '必填：用户明确授权修改的原话或要求，说明为什么可以修改这一条' },
          title: { type: 'string', description: '新标题（仅在用户要求修改标题时传）' },
          body: { type: 'string', description: '新的规则内容（仅在用户要求修改规则内容时传）' },
          level: { type: 'string', enum: ['strict', 'standard', 'advisory'], description: '执行力度：strict 严格执行 / standard 规范 / advisory 建议' },
          scope: { type: 'string', enum: ['global', 'feature'], description: '适用范围：global 全局 / feature 特定功能' },
          feature: { type: 'string', description: 'scope=feature 时关联功能 id 或文件' },
        },
        required: ['id', 'reason'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_update_decision', `按用户明确授权修改决策 ${String(args.id || '')}：${String(args.reason || '')}`)
          const patch = {}
          for (const key of ['title', 'body', 'level', 'scope', 'feature']) {
            if (args[key] !== undefined) patch[key] = args[key]
          }
          const r = await self.pk.updateDecision(path, { ...patch, id: String(args.id || ''), ...(args.file ? { file: String(args.file) } : {}) })
          return `已按用户授权修改决策 ${r.id}（${r.level} · ${r.scope === 'feature' ? `功能 ${r.feature}` : '全局'}）：.project/${r.file}`
        },
      }),
      stringTool({
        name: 'crew_save_feature',
        description: '把一个已交付的功能沉淀为结构化功能块（.project/features/F-xxx-*.md）：标题、版本、模块 tag（可多个）、摘要简介、涉及文件、功能描述、实现方法、关联内容、处理说明。传 id/file 更新已有功能；传 supersedes（旧版本 id 或文件）会自动归档旧版本，并在新版本记录旧版本位置。使用时机遵循项目生效决策（例如任务完成、审核通过后再沉淀）。',
        properties: {
          id: { type: 'string', description: '已有功能 id（可选，例如 F-001；与 file 二选一）' },
          file: { type: 'string', description: '已有功能文件相对路径（可选，例如 features/F-001-xxx.md）' },
          title: { type: 'string', description: '功能标题（新建必填）' },
          status: { type: 'string', enum: ['planned', 'building', 'done', 'dropped'], description: '状态（新建默认 done 已实现）' },
          version: { type: 'string', description: '版本号，例如 1.0' },
          modules: { type: 'array', items: { type: 'string' }, description: '涉及的模块 tag 列表（可多个）' },
          module: { type: 'string', description: '单个模块 tag（modules 的简写，可选）' },
          summary: { type: 'string', description: '摘要简介' },
          files: { type: 'array', items: { type: 'string' }, description: '涉及文件位置列表' },
          related: { type: 'array', items: { type: 'string' }, description: '关联内容（方案/任务/问题/文档 id 等）' },
          supersedes: { type: 'array', items: { type: 'string' }, description: '被本版本取代的旧版本功能 id 或文件（会归档旧版本）' },
          description: { type: 'string', description: '具体功能描述（正文「功能描述」）' },
          implementation: { type: 'string', description: '实现方法（正文「实现方法」）' },
          relatedContent: { type: 'string', description: '关联内容说明（正文「关联内容」）' },
          notes: { type: 'string', description: '处理方式说明以及为什么这样处理（正文「处理说明」）' },
        },
        required: ['title'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_save_feature', `写入 .project 功能块：${String(args.title || args.id || '')}`)
          const r = await self.pk.saveFeature(path, { ...args })
          return `${r.created ? '已创建' : '已更新'}功能块 ${r.id} v${r.version}（${r.status}）；模块 ${r.modules.join('、') || '未标记'}：.project/${r.file}${r.supersedes.length ? `；取代旧版本 ${r.supersedes.join('、')}` : ''}${r.archived && r.archived.length ? `（已归档旧版本 ${r.archived.join('、')}）` : ''}`
        },
      }),
      stringTool({
        name: 'crew_upsert_project_task',
        description: '在 .project/tasks/ 写入或更新一个项目任务文件（看板泳道：todo 未开始 / doing 开发中 / testing 测试中 / done 已完成），可关联方案、前置任务与进度。',
        properties: {
          id: { type: 'string', description: '可选：已有任务 id；省略则生成 T-xxx' },
          title: { type: 'string', description: '任务标题（新建必填）' },
          description: { type: 'string', description: '说明与验收标准' },
          assignee: { type: 'string', description: '负责人名字或 id（可选）' },
          status: { type: 'string', enum: ['todo', 'doing', 'testing', 'done'], description: '状态：未开始 / 开发中 / 测试中 / 已完成' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'], description: '优先级' },
          planId: { type: 'string', description: '所属方案 id（可选，例如 P-001）' },
          dependsOn: { type: 'array', items: { type: 'string' }, description: '前置任务 id 列表（可选）' },
          progress: { type: 'number', description: '完成进度 0–100（可选；不填时由清单或状态估算）' },
        },
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_upsert_project_task', `写入 .project/tasks/ 任务文件：${String(args.title || args.id || '')}`)
          const r = await self.pk.upsertTask(path, { ...args })
          return `${r.created ? '已创建' : '已更新'}项目任务文件 ${r.id}：.project/${r.file}`
        },
      }),
      stringTool({
        name: 'crew_delete_project_item',
        description: '删除当前项目 .project/ 下的一个 issue、方案或任务文件（手动删除也可在界面操作；决策不允许删除）。',
        properties: {
          kind: { type: 'string', enum: ['issues', 'plans', 'tasks'], description: '条目类型' },
          id: { type: 'string', description: '条目 id，例如 I-001 / P-001 / T-001' },
        },
        required: ['kind', 'id'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_delete_project_item', `删除 .project/${String(args.kind)}/${String(args.id)}`)
          const r = await self.pk.deleteItem(path, { kind: String(args.kind), id: String(args.id) })
          return `已删除 ${r.kind}/${r.id}：.project/${r.file}`
        },
      }),
      stringTool({
        name: 'crew_task_list',
        description: '列出当前群聊任务板上的任务卡（id、标题、状态、优先级、负责人、说明）。',
        execute: async () => {
          const tasks = await tasksOfRoom()
          return JSON.stringify(tasks.map(t => ({ id: t.id, title: t.title, status: t.status, priority: t.priority, assignee: t.assignee || '', description: t.description || '' })), null, 2)
        },
      }),
      stringTool({
        name: 'crew_task_create',
        description: '在当前群聊任务板上创建一张任务卡（会写入房间系统事件，所有成员可见）。负责人可填员工姓名、员工 id、you（用户）或留空；省略则默认自己。',
        properties: {
          title: { type: 'string', description: '任务标题' },
          description: { type: 'string', description: '说明与验收标准' },
          assignee: { type: 'string', description: '负责人（姓名 / id / you），省略表示自己' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'], description: '优先级' },
        },
        required: ['title'],
        execute: async (args, exec) => {
          const title = String(args.title || '').trim()
          if (!title) throw new Error('任务标题不能为空')
          await requireApproval(exec, 'crew_task_create', `创建群聊任务卡：${title}`)
          const assignee = args.assignee === undefined ? emp.id : (await resolveAssignee(args.assignee) || '')
          const priority = ['low', 'medium', 'high'].includes(args.priority) ? args.priority : 'medium'
          const out = await self.store.command('task.save', {
            roomId: room.id, taskId: null,
            operator: emp.name,
            draft: { title, description: String(args.description || '').trim(), assignee, status: 'todo', priority },
          })
          return `已创建任务卡 ${out.result.taskId}：「${title}」，负责人：${assignee || '未分配'}，状态：待办`
        },
      }),
      stringTool({
        name: 'crew_task_update',
        description: '更新当前群聊任务板上某张任务卡的标题、说明、负责人、状态或优先级（会写入房间系统事件）。',
        properties: {
          taskId: { type: 'string', description: '任务卡 id（可用 crew_task_list 查看）' },
          title: { type: 'string', description: '新标题' },
          description: { type: 'string', description: '新说明与验收标准' },
          assignee: { type: 'string', description: '负责人（姓名 / id / you / 留空表示未分配）' },
          status: { type: 'string', enum: ['todo', 'doing', 'blocked', 'done'], description: '新状态' },
          priority: { type: 'string', enum: ['low', 'medium', 'high'], description: '新优先级' },
        },
        required: ['taskId'],
        execute: async (args, exec) => {
          await requireApproval(exec, 'crew_task_update', `更新任务卡 ${String(args.taskId || '')}`)
          const snap = await self.store.snapshot()
          const old = snap.state.tasks.find(t => t.id === String(args.taskId) && t.roomId === room.id)
          if (!old) throw new Error(`当前群聊没有任务卡：${args.taskId}`)
          const assignee = args.assignee !== undefined ? (await resolveAssignee(args.assignee) || '') : (old.assignee || '')
          const draft = {
            title: args.title !== undefined && String(args.title).trim() ? String(args.title).trim() : old.title,
            description: args.description !== undefined ? String(args.description).trim() : (old.description || ''),
            assignee,
            status: ['todo', 'doing', 'blocked', 'done'].includes(args.status) ? args.status : old.status,
            priority: ['low', 'medium', 'high'].includes(args.priority) ? args.priority : old.priority,
          }
          await self.store.command('task.save', { roomId: room.id, taskId: old.id, operator: emp.name, draft })
          return `已更新任务卡 ${old.id}：「${draft.title}」，状态：${statusNames[draft.status] || draft.status}，负责人：${draft.assignee || '未分配'}`
        },
      }),
    ]
  }
}
