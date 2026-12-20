// Persistent JSON store for the E1 Host domain.
// - One atomic file under DSH_HOME/dsh-crew/state.json (or DSH_CREW_DATA_DIR).
// - Commands are serialized through a promise queue; every successful mutation
//   is written to disk before the HTTP response returns.
// - Transient `status` messages stay in memory for live UI updates but are
//   never persisted, so a reload never leaves a stuck "thinking" row behind.
import { mkdir, readdir, readFile, writeFile, rename, copyFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { applyCommand, CrewError } from './domain.js'
import { resolveWorkspaceRoot } from './workspaces.js'
import { DEFAULT_MEMORY_CAPACITY, MAX_MEMORY_CAPACITY, isValidMemoryEmployeeId, memoryCharCount, normalizeMemoryCapacity, normalizeMemoryText } from './memory.js'
import { DEFAULT_HANDOFF_LIMIT, normalizeHandoffLimit } from './handoff.js'
import { DEFAULT_HITL_TIMEOUT_SEC, cleanPermissionPreset, normalizeHitlTimeoutSec } from './hitl.js'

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

function isValidState(v) {
  return Boolean(v && typeof v === 'object' && (v.version === 1 || v.version === STATE_VERSION)
    && Array.isArray(v.employees) && Array.isArray(v.rooms) && Array.isArray(v.tasks) && Array.isArray(v.messages))
}

function normalizeLoaded(v) {
  delete v._rev
  if (v.version === 1) {
    // E1 -> E2: the old seed stored absolute paths that pointed at (or looked
    // like) the user's real project directories. Move only those exact seed
    // paths into the isolated HOST-owned demo workspace root.
    const wsRoot = resolveWorkspaceRoot()
    v.rooms = v.rooms.map(r => {
      const p = String(r.workspacePath || '').replace(/\\/g, '/')
      if (p === 'D:/workspaces/bizfin-view') return { ...r, workspacePath: join(wsRoot, 'bizfin-view') }
      if (p === 'E:/agentool/dsh-crew/.dev/demo-project') return { ...r, workspacePath: join(wsRoot, 'linglan') }
      return r
    })
    v.version = STATE_VERSION
  }
  v.messages = v.messages.filter(m => m && m.type !== 'status')
  // E6: room auto-handoff settings + usage statistics defaults for old state.
  v.rooms = v.rooms.map(room => room && typeof room === 'object' ? {
    ...room,
    autoHandoff: room.autoHandoff !== false,
    handoffLimit: normalizeHandoffLimit(room.handoffLimit, DEFAULT_HANDOFF_LIMIT),
    hitlTimeoutSec: normalizeHitlTimeoutSec(room.hitlTimeoutSec, DEFAULT_HITL_TIMEOUT_SEC),
    permissionPreset: cleanPermissionPreset(room.permissionPreset),
  } : room)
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
    this.writeSeq = 0
    this.warning = null
    this.recovery = null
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
    const tmp = `${this.file}.tmp-${process.pid}-${++this.writeSeq}`
    await writeFile(tmp, `${JSON.stringify(copy, null, 2)}\n`, 'utf8')
    await rename(tmp, this.file)
  }

  async snapshot() {
    await this.ensureInit()
    return {
      state: structuredClone(this.state), rev: this.rev, warning: this.warning || undefined,
      ...(this.recovery ? { recovery: structuredClone(this.recovery) } : {}),
    }
  }

  command(name, payload) {
    const run = this.queue.then(() => this.#runCommand(name, payload))
    // Keep the queue alive after a rejected command.
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  async #runCommand(name, payload) {
    await this.ensureInit()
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
  }
}

export function defaultDataDir(env = process.env, homeDir = '') {
  if (env.DSH_CREW_DATA_DIR && String(env.DSH_CREW_DATA_DIR).trim()) return String(env.DSH_CREW_DATA_DIR).trim()
  const home = env.DSH_HOME && String(env.DSH_HOME).trim() ? String(env.DSH_HOME).trim() : (homeDir || '')
  if (!home) throw new Error('cannot resolve DSH_HOME for dsh-crew data directory')
  return `${home.replace(/[\\/]+$/, '')}/dsh-crew`
}
