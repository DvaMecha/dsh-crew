// Persistent JSON store for the E1 Host domain.
// - One atomic file under DSH_HOME/dsh-crew/state.json (or DSH_CREW_DATA_DIR).
// - Commands are serialized through a promise queue; every successful mutation
//   is written to disk before the HTTP response returns.
// - Transient `status` messages stay in memory for live UI updates but are
//   never persisted, so a reload never leaves a stuck "thinking" row behind.
import { mkdir, readFile, writeFile, rename, copyFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { applyCommand } from './domain.js'

const STATE_VERSION = 1

function isValidState(v) {
  return Boolean(v && typeof v === 'object' && v.version === STATE_VERSION
    && Array.isArray(v.employees) && Array.isArray(v.rooms) && Array.isArray(v.tasks) && Array.isArray(v.messages))
}

function normalizeLoaded(v) {
  v.messages = v.messages.filter(m => m && m.type !== 'status')
  if (!['rooms', 'employees', 'projects'].includes(v.activeView)) v.activeView = 'rooms'
  if (!v.rooms.some(r => r.id === v.activeRoomId)) v.activeRoomId = v.rooms[0] ? v.rooms[0].id : null
  return v
}

export class CrewStore {
  constructor({ file, createSeed }) {
    if (!file) throw new Error('CrewStore requires a file path')
    if (typeof createSeed !== 'function') throw new Error('CrewStore requires a createSeed function')
    this.file = file
    this.createSeed = createSeed
    this.state = null
    this.rev = 0
    this.initPromise = null
    this.queue = Promise.resolve()
    this.writeSeq = 0
    this.warning = null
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
    let loaded = null
    try {
      const raw = await readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw)
      if (!isValidState(parsed)) throw new Error('invalid crew state shape')
      loaded = normalizeLoaded(parsed)
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        this.warning = `existing state could not be loaded (${String(err.message || err)}); reseeding`
        try { await copyFile(this.file, `${this.file}.corrupt-${Date.now()}.bak`) } catch { /* best effort */ }
      }
    }
    if (!loaded) {
      const seed = this.createSeed()
      await this.#writeState(seed)
      this.state = seed
    } else {
      this.state = loaded
    }
    this.rev = 1
  }

  async #writeState(state) {
    const copy = { ...state, version: STATE_VERSION, messages: state.messages.filter(m => m && m.type !== 'status') }
    const tmp = `${this.file}.tmp-${process.pid}-${++this.writeSeq}`
    await writeFile(tmp, `${JSON.stringify(copy, null, 2)}\n`, 'utf8')
    await rename(tmp, this.file)
  }

  async snapshot() {
    await this.ensureInit()
    return { state: structuredClone(this.state), rev: this.rev, warning: this.warning || undefined }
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
      await this.#writeState(next)
      this.state = next
      this.rev += 1
      return { state: structuredClone(this.state), result: {}, rev: this.rev }
    }
    const draft = structuredClone(this.state)
    const out = applyCommand(draft, name, payload || {})
    // Persist before publishing the new in-memory state: a failed write leaves
    // the previous committed snapshot visible and returns an error to the UI.
    await this.#writeState(draft)
    this.state = draft
    this.rev += 1
    return { state: structuredClone(this.state), result: out.result || {}, rev: this.rev }
  }
}

export function defaultDataDir(env = process.env, homeDir = '') {
  if (env.DSH_CREW_DATA_DIR && String(env.DSH_CREW_DATA_DIR).trim()) return String(env.DSH_CREW_DATA_DIR).trim()
  const home = env.DSH_HOME && String(env.DSH_HOME).trim() ? String(env.DSH_HOME).trim() : (homeDir || '')
  if (!home) throw new Error('cannot resolve DSH_HOME for dsh-crew data directory')
  return `${home.replace(/[\\/]+$/, '')}/dsh-crew`
}
