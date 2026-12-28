// Persistent JSON store for the E1 Host domain.
// - One atomic file under DSH_HOME/dsh-crew/state.json (or DSH_CREW_DATA_DIR).
// - Commands are serialized through a promise queue; every successful mutation
//   is written to disk before the HTTP response returns.
// - Transient `status` messages stay in memory for live UI updates but are
//   never persisted, so a reload never leaves a stuck "thinking" row behind.
import { mkdir, readdir, readFile, writeFile, rename, copyFile, stat, rm, open, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { applyCommand, CrewError, cleanSummaryInterval, cleanSummaryModel, cleanSessionTokenPercent } from './domain.js'
import { DEFAULT_MEMORY_CAPACITY, MAX_MEMORY_CAPACITY, isValidMemoryEmployeeId, memoryCharCount, normalizeMemoryCapacity, normalizeMemoryText } from './memory.js'
import { DEFAULT_HANDOFF_LIMIT, normalizeHandoffLimit } from './handoff.js'
import { DEFAULT_HITL_TIMEOUT_SEC, cleanPermissionPreset, normalizeHitlTimeoutSec } from './hitl.js'
import { cleanSkillTags, normalizeCustomSkills } from './skills.js'

function normalizeUsageBucket(bucket) {
  const b = bucket && typeof bucket === 'object' ? bucket : {}
  const out = {}
  for (const key of ['runs', 'inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'durationMs']) {
    const n = Number(b[key])
    out[key] = Number.isFinite(n) && n > 0 ? Math.round(n) : 0
  }
  return out
}

const STATE_VERSION = 2
// Cross-process serialization for state.json. The in-instance promise queue
// only serializes one CrewStore; two independent Host processes need a
// mutually exclusive gate around read-latest -> apply -> atomic write.
// Ownership is token-based and never expires merely because a write is slow
// or a Host is paused. The lock file is created atomically with O_EXCL (`wx`);
// the owning process records its unique token and checks that token before
// releasing, so an old holder can never delete a newer holder's lock. Locks
// live in the OS temp dir (never inside the data dir) so backups and reset
// scripts never include or delete them.
const STATE_LOCK_TIMEOUT_MS = 20_000
const stateFileLocks = new Map()
let stateWriteSeq = 0

function stateLockKey(file) {
  let key = resolve(file).replace(/\\/g, '/')
  if (process.platform === 'win32') key = key.toLowerCase()
  return key
}

async function fileStamp(file) {
  const st = await stat(file)
  return `${st.mtimeMs}|${st.ctimeMs}|${st.size}|${st.ino || 0}|${st.birthtimeMs || 0}`
}

export function stateFileLockPath(file) {
  const key = stateLockKey(file)
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 32)
  return join(tmpdir(), 'dsh-crew-state-locks', `${hash}.lock.json`)
}

async function releaseOwnedLock(lockPath, token) {
  try {
    const owner = JSON.parse(await readFile(lockPath, 'utf8'))
    if (owner && owner.token === token) await unlink(lockPath)
  } catch (err) {
    if (err && err.code !== 'ENOENT') { /* never delete a lock we cannot prove we own */ }
  }
}

// Exported for the slow-write / ownership regression tests. Never expires a
// live owner: a held lock stays owned by its token until that owner releases
// it. If a process crashes while inside the short critical section, the lock
// remains and waiters time out with a message naming the owner PID and lock
// path; an operator may remove that exact file after confirming the owner is
// gone. (Critical sections are pure state read/apply/write with no model or
// network calls, so a crash window is small.)
export async function acquireStateFileLock(file, { timeoutMs = STATE_LOCK_TIMEOUT_MS } = {}) {
  const key = stateLockKey(file)
  const lockPath = stateFileLockPath(file)
  await mkdir(dirname(lockPath), { recursive: true })
  const token = randomUUID()
  const owner = { pid: process.pid, token, createdAt: Date.now(), file: key }
  const started = Date.now()
  while (true) {
    let handle = null
    try {
      // Atomic exclusive create: only one process can hold this path. Never
      // overwrite or time out a live owner's lock.
      handle = await open(lockPath, 'wx')
      try { await handle.writeFile(JSON.stringify(owner), 'utf8') } finally { await handle.close() }
      {
        let released = false
        return async () => {
          if (released) return
          released = true
          await releaseOwnedLock(lockPath, token)
        }
      }
    } catch (err) {
      if (handle) { try { await handle.close() } catch { /* ignore */ } }
      if (!err || err.code !== 'EEXIST') throw err
    }
    if (Date.now() - started > timeoutMs) {
      let detail = ''
      try {
        const current = JSON.parse(await readFile(lockPath, 'utf8'))
        if (current && current.pid) detail = `（持有进程 PID ${current.pid}，创建于 ${new Date(Number(current.createdAt) || 0).toISOString()}；锁文件 ${lockPath}。确认该 Host 已退出后可手动删除此锁文件）`
      } catch { /* diagnostic only */ }
      throw new CrewError('state_locked', `状态文件正被另一个 Crew Host 进程持有${detail}；等待超时，本次命令未执行、原状态未改动。`, 409)
    }
    await new Promise(resolveWait => setTimeout(resolveWait, 10 + Math.floor(Math.random() * 20)))
  }
}

// Combine the in-process queue (cheap, preserves FIFO per file across store
// instances in one process) with the cross-process ownership lock.
export async function withStateFileLock(file, fn, options = {}) {
  const key = stateLockKey(file)
  const prev = stateFileLocks.get(key) || Promise.resolve()
  let releaseGate
  const gate = new Promise(resolveGate => { releaseGate = resolveGate })
  const tail = prev.then(() => gate)
  stateFileLocks.set(key, tail)
  await prev.catch(() => {})
  let releaseFile = null
  try {
    releaseFile = await acquireStateFileLock(file, options)
    return await fn()
  } finally {
    if (releaseFile) { try { await releaseFile() } catch { /* ignore */ } }
    releaseGate()
    if (stateFileLocks.get(key) === tail) stateFileLocks.delete(key)
  }
}

function isValidState(v) {
  return Boolean(v && typeof v === 'object' && (v.version === 1 || v.version === STATE_VERSION)
    && Array.isArray(v.employees) && Array.isArray(v.rooms) && Array.isArray(v.tasks) && Array.isArray(v.messages))
}

function normalizeLoaded(v) {
  delete v._rev
  if (v.version === 1) {
    // Legacy prototype state: bump to v2 without inventing or binding any
    // demo projects. Users explicitly add real workspaces in this release.
    v.version = STATE_VERSION
  }
  v.messages = v.messages.filter(m => m && m.type !== 'status')
  // E8: explicitly registered project workspaces (a project can exist before
  // any room is bound to it). Older states get an empty registry; rooms remain
  // an implicit source of projects for backward compatibility.
  v.projects = Array.isArray(v.projects)
    ? v.projects.filter(p => p && typeof p === 'object' && typeof p.id === 'string' && p.id.trim() && typeof p.workspacePath === 'string' && p.workspacePath.trim())
      .map(p => ({ id: p.id.trim(), workspacePath: p.workspacePath, name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '', createdAt: Number.isFinite(Number(p.createdAt)) ? Number(p.createdAt) : Date.now() }))
    : []
  v.customSkills = normalizeCustomSkills(v.customSkills)
  // E6: room auto-handoff settings + usage statistics defaults for old state.
  v.rooms = v.rooms.map(room => room && typeof room === 'object' ? {
    ...room,
    autoHandoff: room.autoHandoff !== false,
    handoffLimit: normalizeHandoffLimit(room.handoffLimit, DEFAULT_HANDOFF_LIMIT),
    hitlTimeoutSec: normalizeHitlTimeoutSec(room.hitlTimeoutSec, DEFAULT_HITL_TIMEOUT_SEC),
    permissionPreset: cleanPermissionPreset(room.permissionPreset),
    summaryEnabled: room.summaryEnabled !== false,
    summaryIntervalRounds: cleanSummaryInterval(room.summaryIntervalRounds),
    summaryModel: cleanSummaryModel(room.summaryModel),
    sessionTokenPercent: cleanSessionTokenPercent(room.sessionTokenPercent),
    humanRounds: Math.max(0, Math.floor(Number(room.humanRounds) || 0)),
    summaryAfterRound: Math.max(0, Math.floor(Number(room.summaryAfterRound) || 0)),
    summaryLastMessageId: typeof room.summaryLastMessageId === 'string' ? room.summaryLastMessageId : '',
    summaryLastPath: typeof room.summaryLastPath === 'string' ? room.summaryLastPath : '',
    summaryLastTitle: typeof room.summaryLastTitle === 'string' ? room.summaryLastTitle : '',
    summaryLastAt: Number(room.summaryLastAt) || 0,
  } : room)
  // Fixed-token session thresholds are obsolete: thresholds are now a
  // percentage of each employee's own model context window. Strip the legacy
  // field so a stale value can never be mistaken for an active threshold.
  v.rooms = v.rooms.map(room => {
    if (!room || typeof room !== 'object') return room
    const { sessionTokenLimit: _legacyTokenLimit, ...rest } = room
    return rest
  })
  const rawUsage = v.usage && typeof v.usage === 'object' ? v.usage : {}
  const byEmployee = {}
  for (const [id, bucket] of Object.entries(rawUsage.byEmployee && typeof rawUsage.byEmployee === 'object' ? rawUsage.byEmployee : {})) byEmployee[id] = normalizeUsageBucket(bucket)
  const byRoom = {}
  for (const [id, bucket] of Object.entries(rawUsage.byRoom && typeof rawUsage.byRoom === 'object' ? rawUsage.byRoom : {})) byRoom[id] = normalizeUsageBucket(bucket)
  v.usage = { totals: normalizeUsageBucket(rawUsage.totals), byEmployee, byRoom }
  // E5: memory entries (array) -> one capacity-limited memory text/file.
  v.employees = v.employees.map(emp => {
    if (!emp || typeof emp !== 'object') return emp
    const memory = normalizeMemoryText(emp.memory)
    return {
      ...emp,
      skills: Array.isArray(emp.skills) ? emp.skills.filter(s => typeof s === 'string') : [],
      skillTags: cleanSkillTags(emp.skillTags),
      memory,
      memoryCapacity: normalizeMemoryCapacity(emp.memoryCapacity, DEFAULT_MEMORY_CAPACITY),
      memoryUpdatedAt: typeof emp.memoryUpdatedAt === 'number' ? emp.memoryUpdatedAt : (typeof emp.updatedAt === 'number' ? emp.updatedAt : Date.now()),
    }
  })
  if (!v.runtimeFaults || typeof v.runtimeFaults !== 'object' || Array.isArray(v.runtimeFaults)) v.runtimeFaults = {}
  if (!['rooms', 'employees', 'projects', 'usage'].includes(v.activeView)) v.activeView = 'rooms'
  if (!v.rooms.some(r => r.id === v.activeRoomId)) v.activeRoomId = v.rooms[0] ? v.rooms[0].id : null
  return v
}

export class CrewStore {
  constructor({ file, createSeed, memoryDir }) {
    if (!file) throw new Error('CrewStore requires a file path')
    if (typeof createSeed !== 'function') throw new Error('CrewStore requires a createSeed function')
    this.file = file
    this.createSeed = createSeed
    this.memoryDir = memoryDir ? String(memoryDir) : null
    this.state = null
    this.rev = 0
    this.initPromise = null
    this.queue = Promise.resolve()
    this.warning = null
    this.recovery = null
    this.diskStamp = null
  }

  ensureInit() {
    if (!this.initPromise) {
      this.initPromise = this.#init().catch(err => {
        // Allow a later request to retry after a transient filesystem failure.
        this.initPromise = null
        throw err
      })
    }
    return this.initPromise
  }

  async #init() {
    await mkdir(dirname(this.file), { recursive: true })
    await withStateFileLock(this.file, () => this.#loadInitial())
  }

  async #loadInitial() {
    let raw
    try {
      raw = await readFile(this.file, 'utf8')
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        // Genuine first start only.
        const seed = this.createSeed()
        await this.#writeState(seed, 1)
        this.state = seed
        this.rev = 1
        this.recovery = null
        this.diskStamp = await fileStamp(this.file)
        return
      }
      // R06: transient/permission read failures must never reseed or delete
      // memory files; keep the original state untouched and let the caller retry.
      throw new CrewError('state_unreadable', `状态文件无法读取（${err && (err.code || err.message) || err}）；未做任何改动，原状态与记忆文件已保留，请检查文件权限或磁盘后重试。`, 503)
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      await this.#recoverCorrupt(`invalid JSON: ${err && err.message || err}`)
      return
    }
    const rawVersion = parsed && typeof parsed === 'object' ? parsed.version : undefined
    if (rawVersion !== undefined && Number.isFinite(Number(rawVersion)) && Number(rawVersion) > STATE_VERSION) {
      // R06: a newer-version state is not corruption. Never downgrade/reseed it.
      throw new CrewError('state_version_unsupported', `状态文件版本 ${rawVersion} 高于当前支持的版本 ${STATE_VERSION}；已停止加载，未改动原状态与记忆文件，请使用更新的插件或恢复备份。`, 503)
    }
    if (!isValidState(parsed)) {
      await this.#recoverCorrupt('invalid crew state shape')
      return
    }
    const loadedRev = Number.isInteger(parsed._rev) && parsed._rev >= 1 ? parsed._rev : 1
    this.state = normalizeLoaded(parsed)
    this.rev = loadedRev
    this.recovery = null
    this.diskStamp = await fileStamp(this.file)
  }

  // R06: corruption recovery is destructive only after a verified backup.
  // Before writing the fresh seed we hydrate matching employee memories from
  // the independent memory files, and mark recovery so Host sync does not prune
  // unknown/imported memory files until the user has reviewed the backup.
  async #recoverCorrupt(reason) {
    const backupPath = `${this.file}.corrupt-${Date.now()}-${process.pid}.bak`
    try {
      await copyFile(this.file, backupPath)
    } catch (err) {
      throw new CrewError('state_backup_failed', `状态文件损坏（${reason}），且无法创建备份（${err && (err.code || err.message) || err}）；已停止恢复，原状态与记忆文件未改动。`, 503)
    }
    const seed = this.createSeed()
    let hydrated = 0
    let memoryDirError = ''
    if (this.memoryDir) {
      let names = null
      try { names = await readdir(this.memoryDir) } catch (err) { if (err && err.code !== 'ENOENT') memoryDirError = String(err.code || err.message || err) }
      if (names) {
        const present = new Set(names)
        for (const emp of Array.isArray(seed.employees) ? seed.employees : []) {
          if (!emp || !isValidMemoryEmployeeId(emp.id) || !present.has(`${emp.id}.md`)) continue
          const file = join(this.memoryDir, `${emp.id}.md`)
          try {
            const text = normalizeMemoryText(await readFile(file, 'utf8'))
            const used = memoryCharCount(text)
            if (used > MAX_MEMORY_CAPACITY) continue
            const baseCapacity = normalizeMemoryCapacity(emp.memoryCapacity, DEFAULT_MEMORY_CAPACITY)
            const st = await stat(file)
            emp.memory = text
            emp.memoryCapacity = Math.max(baseCapacity, used)
            emp.memoryUpdatedAt = Math.max(Number(emp.memoryUpdatedAt) || 0, Math.round(st.mtimeMs) || Date.now())
            hydrated += 1
          } catch { /* leave this employee's seed memory; the file itself is untouched */ }
        }
      }
    }
    const recoveryRev = Math.max(1, Date.now())
    try {
      await this.#writeState(seed, recoveryRev)
    } catch (err) {
      throw new CrewError('state_reseed_write_failed', `状态文件损坏（${reason}），备份已保存在 ${backupPath}；重写恢复状态失败（${err && (err.code || err.message) || err}），原备份与记忆文件仍可恢复。`, 503)
    }
    this.state = seed
    this.rev = recoveryRev
    this.recovery = {
      kind: 'corrupt', reason, backupPath, preserveUnknownMemories: true,
      hydratedMemories: hydrated, ...(memoryDirError ? { memoryReadError: memoryDirError } : {}), recoveredAt: Date.now(),
    }
    this.warning = `原有状态文件无法加载（${reason}）；已备份到 ${backupPath} 并恢复为种子状态；记忆文件已保留${hydrated ? `（已从独立记忆文件恢复 ${hydrated} 位种子员工的记忆）` : ''}，请检查备份后再继续使用。`
  }

  async #writeState(state, rev = this.rev) {
    const copy = { ...state, version: STATE_VERSION, _rev: rev, messages: state.messages.filter(m => m && m.type !== 'status') }
    const tmp = `${this.file}.tmp-${process.pid}-${++stateWriteSeq}`
    try {
      await writeFile(tmp, `${JSON.stringify(copy, null, 2)}\n`, 'utf8')
      // On Windows a concurrent reader/AV scanner can briefly hold the target
      // (rename -> EPERM/EACCES/EBUSY). Retry the atomic replace while keeping
      // the same temp file; never fall back to a non-atomic write.
      let lastErr = null
      for (let attempt = 0; attempt < 15; attempt++) {
        try { await rename(tmp, this.file); lastErr = null; break }
        catch (err) {
          lastErr = err
          if (!err || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) break
          await new Promise(resolveWait => setTimeout(resolveWait, 10 + attempt * 10))
        }
      }
      if (lastErr) throw lastErr
      try { this.diskStamp = await fileStamp(this.file) } catch { this.diskStamp = null }
    } catch (err) {
      try { await rm(tmp, { force: true }) } catch { /* best-effort cleanup */ }
      this.diskStamp = null
      throw err
    }
  }

  // Read the committed state from disk without mutating it. Lock holders use
  // this before every command so a second Host never applies a patch to a
  // stale snapshot. snapshots use it too, keeping the UI's rev/state current.
  async #readCommittedState() {
    let raw
    try {
      let readErr = null
      for (let attempt = 0; attempt < 8; attempt++) {
        try { raw = await readFile(this.file, 'utf8'); readErr = null; break }
        catch (err) {
          readErr = err
          if (!err || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) break
          await new Promise(resolveWait => setTimeout(resolveWait, 5 + attempt * 5))
        }
      }
      if (readErr) throw readErr
    } catch (err) {
      throw new CrewError('state_unreadable', `状态文件无法读取（${err && (err.code || err.message) || err}）；未做任何改动，原状态与记忆文件已保留，请检查文件权限或磁盘后重试。`, 503)
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      throw new CrewError('state_unreadable', `状态文件无法解析（${err && err.message || err}）；未做任何改动，原状态与记忆文件已保留，请使用备份恢复或检查文件。`, 503)
    }
    const rawVersion = parsed && typeof parsed === 'object' ? parsed.version : undefined
    if (rawVersion !== undefined && Number.isFinite(Number(rawVersion)) && Number(rawVersion) > STATE_VERSION) {
      throw new CrewError('state_version_unsupported', `状态文件版本 ${rawVersion} 高于当前支持的版本 ${STATE_VERSION}；已停止加载，未改动原状态与记忆文件，请使用更新的插件或恢复备份。`, 503)
    }
    if (!isValidState(parsed)) {
      throw new CrewError('state_unreadable', '状态文件结构无效；未做任何改动，原状态与记忆文件已保留，请使用备份恢复或检查文件。', 503)
    }
    const rev = Number.isInteger(parsed._rev) && parsed._rev >= 1 ? parsed._rev : 1
    const state = normalizeLoaded(parsed)
    // Transient `status` rows never reach disk; keep this process's live ones
    // visible while adopting a newer committed state.
    const localStatus = Array.isArray(this.state && this.state.messages)
      ? this.state.messages.filter(m => m && m.type === 'status') : []
    if (localStatus.length) {
      const ids = new Set(state.messages.map(m => m.id))
      for (const m of localStatus) if (!ids.has(m.id)) state.messages.push(structuredClone(m))
    }
    return { state, rev }
  }

  async #refreshFromDisk() {
    // Fast path: same process and no committed file change since our last
    // read/write. Avoids reopening state.json on every 2s UI poll and avoids
    // Windows sharing conflicts between continuous readers and atomic rename.
    if (this.state && this.diskStamp) {
      try { if (await fileStamp(this.file) === this.diskStamp) return { state: this.state, rev: this.rev } } catch { /* fall through to full read */ }
    }
    // Stable read: stat before/after and retry if a writer replaced the file
    // between the read and the stamp, so an old snapshot can never overwrite a
    // newer committed state in memory.
    for (let attempt = 0; attempt < 4; attempt++) {
      const before = await fileStamp(this.file)
      if (this.state && this.diskStamp && before === this.diskStamp) return { state: this.state, rev: this.rev }
      const loaded = await this.#readCommittedState()
      const after = await fileStamp(this.file)
      if (before === after) {
        this.state = loaded.state
        this.rev = loaded.rev
        this.diskStamp = after
        return loaded
      }
    }
    const loaded = await this.#readCommittedState()
    this.state = loaded.state
    this.rev = loaded.rev
    this.diskStamp = await fileStamp(this.file)
    return loaded
  }

  async snapshot() {
    await this.ensureInit()
    await this.#refreshFromDisk()
    return {
      state: structuredClone(this.state), rev: this.rev, warning: this.warning || undefined,
      ...(this.recovery ? { recovery: structuredClone(this.recovery) } : {}),
    }
  }

  command(name, payload, options = {}) {
    const run = this.queue.then(() => this.#runCommand(name, payload, options && typeof options === 'object' ? options : {}))
    // Keep the queue alive after a rejected command.
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  async #runCommand(name, payload, options = {}) {
    await this.ensureInit()
    return withStateFileLock(this.file, async () => {
      // Always base the mutation on the latest committed file, not on this
      // process's possibly stale memory: two Hosts writing the same state.json
      // are serialized and each command sees the previous command's result.
      await this.#refreshFromDisk()
      // Internal asynchronous maintenance tasks can be invalidated by a reset
      // while they were waiting in the command queue. Re-check their epoch
      // inside the state lock immediately before mutating anything.
      if (typeof options.guard === 'function') {
        const allowed = await options.guard({ name, state: this.state })
        if (allowed === false) throw new CrewError('command_guard_failed', '命令执行条件已失效', 409)
      }
      if (name === 'state.reset') {
        const next = this.createSeed()
        const nextRev = this.rev + 1
        await this.#writeState(next, nextRev)
        this.state = next
        this.rev = nextRev
        this.recovery = null
        this.warning = null
        return { state: structuredClone(this.state), result: {}, rev: this.rev }
      }
      const draft = structuredClone(this.state)
      const out = applyCommand(draft, name, payload || {})
      // Persist before publishing the new in-memory state: a failed write leaves
      // the previous committed snapshot visible and returns an error to the UI.
      const nextRev = this.rev + 1
      await this.#writeState(draft, nextRev)
      this.state = draft
      this.rev = nextRev
      return { state: structuredClone(this.state), result: out.result || {}, rev: this.rev }
    })
  }
}

export function defaultDataDir(env = process.env, homeDir = '') {
  if (env.DSH_CREW_DATA_DIR && String(env.DSH_CREW_DATA_DIR).trim()) return String(env.DSH_CREW_DATA_DIR).trim()
  const home = env.DSH_HOME && String(env.DSH_HOME).trim() ? String(env.DSH_HOME).trim() : (homeDir || '')
  if (!home) throw new Error('cannot resolve DSH_HOME for dsh-crew data directory')
  return `${home.replace(/[\\/]+$/, '')}/dsh-crew`
}
