// E5: employee long-term memory is one capacity-limited Markdown file per
// employee (NOT a list of independent entries). The employee maintains it
// through crew_memory_* tools; humans can inspect/edit the text and capacity
// in the employee editor. State keeps a mirrored string for UI/export, and
// the real file lives under $DSH_HOME/dsh-crew/memories/<employeeId>.md.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const DEFAULT_MEMORY_CAPACITY = 4000
export const MIN_MEMORY_CAPACITY = 100
export const MAX_MEMORY_CAPACITY = 200000

export function normalizeMemoryText(value) {
  if (Array.isArray(value)) {
    return value
      .map(item => (item && typeof item === 'object' ? item.text : item))
      .filter(text => typeof text === 'string' && text.trim())
      .map(text => text.trim())
      .join('\n')
      .trim()
  }
  if (typeof value !== 'string') return ''
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
}

// "字符" is counted as Unicode code points (Chinese = 1, emoji = 1) so a
// capacity shown in the UI matches what humans perceive as characters.
export function memoryCharCount(text) {
  return Array.from(normalizeMemoryText(text)).length
}

export function normalizeMemoryCapacity(value, fallback = DEFAULT_MEMORY_CAPACITY) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  const int = Math.trunc(n)
  if (int < MIN_MEMORY_CAPACITY || int > MAX_MEMORY_CAPACITY) return fallback
  return int
}

export function isValidMemoryEmployeeId(employeeId) {
  return typeof employeeId === 'string' && /^[A-Za-z0-9_-]+$/.test(employeeId)
}

export class MemoryStore {
  constructor({ dir, logger } = {}) {
    if (!dir) throw new Error('MemoryStore requires dir (the crew data directory)')
    this.dir = join(dir, 'memories')
    this.logger = logger
  }

  #fileFor(employeeId) {
    if (!isValidMemoryEmployeeId(employeeId)) throw new Error(`非法的员工 id，不能定位记忆文件：${String(employeeId)}`)
    return join(this.dir, `${employeeId}.md`)
  }

  ensureDir() {
    mkdirSync(this.dir, { recursive: true })
  }

  read(employeeId) {
    const file = this.#fileFor(employeeId)
    try {
      if (!existsSync(file)) return null
      return readFileSync(file, 'utf8')
    } catch {
      return null
    }
  }

  write(employeeId, text) {
    const file = this.#fileFor(employeeId)
    this.ensureDir()
    const normalized = normalizeMemoryText(text)
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(tmp, normalized ? `${normalized}\n` : '', 'utf8')
    renameSync(tmp, file)
    return file
  }

  // Mirror every employee's memory string into its file and remove files of
  // deleted employees. Called at Host boot and after state-changing commands.
  syncFromState(state, opts = {}) {
    if (!state || !Array.isArray(state.employees)) return { changed: 0, removed: 0 }
    const prune = opts.prune !== false
    this.ensureDir()
    let changed = 0
    const keep = new Set()
    for (const emp of state.employees) {
      if (!isValidMemoryEmployeeId(emp.id)) continue
      keep.add(`${emp.id}.md`)
      const desired = normalizeMemoryText(emp.memory)
      const current = this.read(emp.id)
      // Files are written with a trailing newline; compare normalized content.
      if (current === null || normalizeMemoryText(current) !== desired) {
        try { this.write(emp.id, desired); changed += 1 } catch (err) {
          try { this.logger?.warn?.(`[dsh-crew] memory sync failed for ${emp.id}: ${err && err.message}`) } catch { /* ignore */ }
        }
      }
    }
    let removed = 0
    if (prune) try {
      for (const name of readdirSync(this.dir)) {
        if (!name.endsWith('.md') || keep.has(name)) continue
        // Only prune files that look like employee memory files.
        if (/^[A-Za-z0-9_-]+\.md$/.test(name)) {
          try { unlinkSync(join(this.dir, name)); removed += 1 } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }
    return { changed, removed }
  }
}
