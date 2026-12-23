// E7: versioned employee packages (v2), backward-compatible import parsing and
// the Ravendell Studio (RS) legacy adapter. Pure functions only: no filesystem
// or network access, so they are shared by Host, tests and the CLI importer.
import { DEFAULT_MEMORY_CAPACITY, MAX_MEMORY_CAPACITY, memoryCharCount, normalizeMemoryCapacity, normalizeMemoryText } from './memory.js'
import { cleanSkillTags } from './skills.js'

export const EMPLOYEE_FORMAT_V2 = 'dsh-crew.employee/2'
export const LIBRARY_FORMAT_V2 = 'dsh-crew.library/2'
export const RS_BUNDLE_FORMAT = 'ravendell-studio.employees/1'
export const RS_EMPLOYEE_FORMAT = 'ravendell-studio.employee/1'
export const MAX_AVATAR_DATA_URL_LENGTH = 2_000_000
export const RS_EXCLUDED_PROFILES = new Set(['default', 'qingque'])

const PALETTE = ['#3b82f6', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b', '#06b6d4', '#ef4444']
const AVATAR_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/

function clip(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function safeColor(value, fallback) {
  const s = typeof value === 'string' ? value.trim() : ''
  return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : fallback
}

function cleanSkills(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter(s => typeof s === 'string' && s.trim()).map(s => clip(s, 60)).filter(Boolean))].slice(0, 40)
}

function cleanModel(value) {
  const m = value && typeof value === 'object' ? value : {}
  return {
    provider: clip(String(m.provider || ''), 80),
    model: clip(String(m.model || ''), 160),
    reasoningEffort: clip(String(m.reasoningEffort || ''), 32),
  }
}

export function safeAvatarDataUrl(value) {
  if (typeof value !== 'string') return ''
  const compact = value.replace(/\s+/g, '')
  if (!compact || compact.length > MAX_AVATAR_DATA_URL_LENGTH) return ''
  return AVATAR_RE.test(compact) ? compact : ''
}

function cleanImportedFrom(value, now) {
  if (!value || typeof value !== 'object') return undefined
  const kind = clip(String(value.kind || ''), 40)
  if (!kind) return undefined
  const profile = clip(String(value.profile || ''), 80)
  const importedAt = Number.isFinite(Number(value.importedAt)) ? Number(value.importedAt) : now
  return { kind, ...(profile ? { profile } : {}), importedAt }
}

// Whitelisted export shape: secrets, sessions, IDs and project knowledge are
// never copied even if a caller passes a richer employee object.
export function exportEmployeeObject(emp, { now = Date.now() } = {}) {
  const e = emp && typeof emp === 'object' ? emp : {}
  const out = {
    name: clip(String(e.name || ''), 80),
    title: clip(String(e.title || ''), 80) || '团队成员',
    color: safeColor(e.color, PALETTE[0]),
    avatar: safeAvatarDataUrl(e.avatar || ''),
    soul: typeof e.soul === 'string' ? e.soul.trim() : '',
    skills: cleanSkills(e.skills),
    skillTags: cleanSkillTags(e.skillTags),
    model: cleanModel(e.model),
    memory: normalizeMemoryText(e.memory),
    memoryCapacity: normalizeMemoryCapacity(e.memoryCapacity, DEFAULT_MEMORY_CAPACITY),
    memoryUpdatedAt: Number.isFinite(Number(e.memoryUpdatedAt)) ? Number(e.memoryUpdatedAt) : now,
    memoryVersion: Number.isInteger(Number(e.memoryVersion)) && Number(e.memoryVersion) >= 0 ? Number(e.memoryVersion) : 0,
  }
  const handle = clip(String(e.handle || ''), 64)
  if (handle) out.handle = handle
  const importedFrom = cleanImportedFrom(e.importedFrom, now)
  if (importedFrom) out.importedFrom = importedFrom
  return out
}

export function buildEmployeePackage(emp, { exportedAt = new Date().toISOString(), appVersion = '1.1.1' } = {}) {
  return {
    format: EMPLOYEE_FORMAT_V2,
    schemaVersion: 2,
    exportedAt,
    source: { app: 'dsh-crew', version: appVersion },
  note: 'Crew 员工数据包 v2：包含展示信息、人设、单份容量受限记忆、技能标签与头像；不包含 API 密钥、会话日志、项目知识。',
    employee: exportEmployeeObject(emp),
  }
}

export function buildLibraryPackage(employees, { exportedAt = new Date().toISOString(), appVersion = '1.1.1' } = {}) {
  return {
    format: LIBRARY_FORMAT_V2,
    schemaVersion: 2,
    exportedAt,
    source: { app: 'dsh-crew', version: appVersion },
    note: 'Crew 员工库数据包 v2：仅包含员工配置、人设、记忆、技能标签与头像；不包含 API 密钥、会话日志、项目知识。',
    employees: (Array.isArray(employees) ? employees : []).map(e => exportEmployeeObject(e)),
  }
}

export function normalizeCrewDraft(raw, index = 0, { now = Date.now(), format = '' } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { skipped: 'invalid_item' }
  const strictV2 = format === EMPLOYEE_FORMAT_V2 || format === LIBRARY_FORMAT_V2
  const has = key => Object.prototype.hasOwnProperty.call(raw, key)
  if (!has('name') || raw.name === undefined || raw.name === null) return { skipped: 'missing_name' }
  if (typeof raw.name !== 'string') return { skipped: 'invalid_name_type' }
  const name = clip(raw.name, 80)
  if (!name) return { skipped: 'missing_name' }
  // R21: known formats validate field types explicitly instead of silently
  // coercing bad values to empty/default. Missing v2 fields are reported
  // separately from fields of the wrong type.
  for (const [key, type] of [['title', 'string'], ['color', 'string'], ['avatar', 'string'], ['soul', 'string'], ['handle', 'string']]) {
    if (has(key) && raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== type) return { skipped: `invalid_${key}_type` }
  }
  if (has('skills') && raw.skills !== undefined && raw.skills !== null) {
    if (!Array.isArray(raw.skills) || raw.skills.some(s => typeof s !== 'string')) return { skipped: 'invalid_skills_type' }
  }
  if (has('skillTags') && raw.skillTags !== undefined && raw.skillTags !== null) {
    if (!Array.isArray(raw.skillTags) || raw.skillTags.some(t => typeof t !== 'string')) return { skipped: 'invalid_skill_tags_type' }
  }
  if (has('model') && raw.model !== undefined && raw.model !== null) {
    if (typeof raw.model !== 'object' || Array.isArray(raw.model)) return { skipped: 'invalid_model_type' }
    for (const key of ['provider', 'model', 'reasoningEffort']) {
      if (Object.prototype.hasOwnProperty.call(raw.model, key) && raw.model[key] !== undefined && raw.model[key] !== null && typeof raw.model[key] !== 'string') return { skipped: 'invalid_model_type' }
    }
  }
  if (has('importedFrom') && raw.importedFrom !== undefined && raw.importedFrom !== null && (typeof raw.importedFrom !== 'object' || Array.isArray(raw.importedFrom))) return { skipped: 'invalid_imported_from_type' }
  if (has('memoryUpdatedAt') && raw.memoryUpdatedAt !== undefined && raw.memoryUpdatedAt !== null && (typeof raw.memoryUpdatedAt !== 'number' || !Number.isFinite(raw.memoryUpdatedAt))) return { skipped: 'invalid_memory_updated_at_type' }
  const warnings = []
  let memoryInput = ''
  if (has('memory') && raw.memory !== undefined && raw.memory !== null) {
    if (typeof raw.memory === 'string') memoryInput = raw.memory
    else if (Array.isArray(raw.memory)) {
      // Only legacy v1/raw packages may still carry the old entry array.
      if (strictV2) return { skipped: 'invalid_memory_type' }
      for (const item of raw.memory) {
        if (typeof item === 'string') continue
        if (item && typeof item === 'object' && !Array.isArray(item) && typeof item.text === 'string') continue
        return { skipped: 'invalid_memory_entry_type' }
      }
      memoryInput = raw.memory
    } else return { skipped: 'invalid_memory_type' }
  } else {
    if (strictV2) return { skipped: 'missing_memory' }
    warnings.push('缺少 memory 字段，按空记忆处理')
  }
  const memory = normalizeMemoryText(memoryInput)
  const used = memoryCharCount(memory)
  if (used > MAX_MEMORY_CAPACITY) return { skipped: `memory_too_long:${used}` }
  let memoryCapacity
  if (has('memoryCapacity') && raw.memoryCapacity !== undefined && raw.memoryCapacity !== null) {
    const cap = Number(raw.memoryCapacity)
    if (typeof raw.memoryCapacity !== 'number' || !Number.isInteger(cap) || cap < 100 || cap > MAX_MEMORY_CAPACITY) return { skipped: 'invalid_memory_capacity' }
    memoryCapacity = cap
  } else {
    if (strictV2) return { skipped: 'missing_memory_capacity' }
    memoryCapacity = DEFAULT_MEMORY_CAPACITY
    if (has('memoryCapacity') && raw.memoryCapacity !== null && raw.memoryCapacity !== undefined) return { skipped: 'invalid_memory_capacity' }
  }
  if (used > memoryCapacity) {
    memoryCapacity = used
    warnings.push(`记忆 ${used} 字符超出声明容量，已将容量提高到 ${memoryCapacity} 以保留全部内容（未截断）`)
  }
  const avatarRaw = typeof raw.avatar === 'string' ? raw.avatar.trim() : ''
  const avatar = safeAvatarDataUrl(avatarRaw)
  if (avatarRaw && !avatar) warnings.push('头像格式不支持或超过 2MB 数据上限，已忽略头像')
  const soulRaw = typeof raw.soul === 'string' ? raw.soul.replace(/^\uFEFF/, '').trim() : ''
  const soul = soulRaw.slice(0, 100_000)
  if (soulRaw.length > soul.length) warnings.push('人设超过 100000 字符，已截断')
  const importedFrom = cleanImportedFrom(raw.importedFrom, now)
  const draft = {
    handle: clip(String(raw.handle || ''), 64), name,
    title: clip(String(raw.title || ''), 80) || '团队成员',
    color: safeColor(raw.color, PALETTE[index % PALETTE.length]),
    avatar, soul, skills: cleanSkills(raw.skills), skillTags: cleanSkillTags(raw.skillTags), model: cleanModel(raw.model),
    memory, memoryCapacity, memoryUpdatedAt: Number.isFinite(Number(raw.memoryUpdatedAt)) ? Number(raw.memoryUpdatedAt) : now,
    memoryVersion: Number.isInteger(Number(raw.memoryVersion)) && Number(raw.memoryVersion) >= 0 ? Number(raw.memoryVersion) : 0,
    ...(importedFrom ? { importedFrom } : {}),
  }
  return { draft, warnings }
}

// RS profile/package adapter. Only whitelisted employee-facing data is mapped;
// config/auth/.env/sessions/project knowledge and RS system profiles are never
// imported. The RS model binding is deliberately left blank (gray in Crew)
// because RS provider/credential identities are not portable to DSH.
export function rsRecordToCrewDraft(record, index = 0, { now = Date.now() } = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { skipped: 'invalid_rs_item' }
  const slug = clip(String(record.profile || record.slug || record.handle || ''), 64)
  if (!slug) return { skipped: 'missing_profile' }
  if (RS_EXCLUDED_PROFILES.has(slug.toLowerCase())) return { skipped: `system_profile:${slug}` }
  const files = record.files && typeof record.files === 'object' ? record.files : {}
  const has = key => Object.prototype.hasOwnProperty.call(record, key)
  for (const [key, type] of [['displayName', 'string'], ['title', 'string'], ['accent', 'string'], ['color', 'string'], ['styleSummary', 'string'], ['avatarDataUrl', 'string'], ['avatar', 'string']]) {
    if (has(key) && record[key] !== undefined && record[key] !== null && typeof record[key] !== type) return { skipped: `invalid_${key}_type` }
  }
  // R21: only fall back to files when the top-level value is actually absent;
  // an explicitly malformed top-level memory/soul must be reported, not masked.
  let soulInput = ''
  if (has('soul') && record.soul !== undefined && record.soul !== null) {
    if (typeof record.soul !== 'string') return { skipped: 'invalid_soul_type' }
    soulInput = record.soul
  } else {
    const fromFile = files['SOUL.md']
    if (fromFile !== undefined && fromFile !== null && typeof fromFile !== 'string') return { skipped: 'invalid_soul_type' }
    soulInput = typeof fromFile === 'string' ? fromFile : ''
  }
  let memoryInput = ''
  if (has('memory') && record.memory !== undefined && record.memory !== null) {
    if (typeof record.memory !== 'string') return { skipped: 'invalid_memory_type' }
    memoryInput = record.memory
  } else {
    const fromFile = files['MEMORY.md'] !== undefined && files['MEMORY.md'] !== null ? files['MEMORY.md'] : (files['memories/MEMORY.md'] !== undefined && files['memories/MEMORY.md'] !== null ? files['memories/MEMORY.md'] : '')
    if (typeof fromFile !== 'string') return { skipped: 'invalid_memory_type' }
    memoryInput = fromFile
  }
  const soulRaw = soulInput.replace(/^\uFEFF/, '').trim()
  const soul = soulRaw.slice(0, 100_000)
  const memory = normalizeMemoryText(memoryInput)
  if (!soulRaw && !memory) return { skipped: 'missing_employee_content' }
  const used = memoryCharCount(memory)
  if (used > MAX_MEMORY_CAPACITY) return { skipped: `memory_too_long:${used}` }
  let requestedValid = 0
  if (has('memoryCapacity') && record.memoryCapacity !== undefined && record.memoryCapacity !== null) {
    const requested = Number(record.memoryCapacity)
    if (typeof record.memoryCapacity !== 'number' || !Number.isInteger(requested) || requested < 100 || requested > MAX_MEMORY_CAPACITY) return { skipped: 'invalid_memory_capacity' }
    requestedValid = requested
  }
  const memoryCapacity = Math.max(DEFAULT_MEMORY_CAPACITY, used, requestedValid)
  const warnings = []
  if (used > DEFAULT_MEMORY_CAPACITY) warnings.push(`旧记忆 ${used} 字符超过默认 4000，已把容量提高到 ${memoryCapacity} 保留全部内容（未截断）`)
  if (soulRaw.length > soul.length) warnings.push('人设超过 100000 字符，已截断')
  const avatarRaw = typeof record.avatarDataUrl === 'string' ? record.avatarDataUrl : (typeof record.avatar === 'string' ? record.avatar : '')
  const avatar = safeAvatarDataUrl(avatarRaw)
  if (avatarRaw && !avatar) warnings.push('头像格式不支持或超过 2MB 数据上限，已忽略头像')
  warnings.push('RS 旧员工未绑定 DSH 模型：导入后头像置灰，请在员工库重新选择 DSH 模型')
  return {
    draft: {
      handle: slug,
      name: clip(String(record.displayName || record.name || slug), 80) || slug,
      title: clip(String(record.title || record.styleSummary || '旧员工（RS）'), 80) || '旧员工（RS）',
      color: safeColor(record.accent || record.color, PALETTE[index % PALETTE.length]),
      avatar, soul, skills: cleanSkills(record.skills), model: cleanModel(null),
      memory, memoryCapacity, memoryUpdatedAt: now,
      importedFrom: { kind: 'ravendell-studio', profile: slug, importedAt: now },
    },
    warnings,
  }
}

function looksLikeRsItem(item) {
  if (!item || typeof item !== 'object') return false
  return Boolean((item.profile || item.slug) && ('soul' in item || 'memory' in item || 'files' in item))
}

export function normalizeImportPayload(payload, { now = Date.now() } = {}) {
  let format = 'unknown'
  let rawItems = []
  let rsMode = false
  if (Array.isArray(payload)) {
    format = 'raw-array'
    rawItems = payload
  } else if (payload && typeof payload === 'object') {
    format = typeof payload.format === 'string' && payload.format.trim() ? payload.format.trim() : ''
    const employeesArray = Array.isArray(payload.employees) ? payload.employees : null
    rsMode = format.startsWith('ravendell-studio')
      || Boolean(payload.profile && ('soul' in payload || 'memory' in payload || 'files' in payload))
      || Boolean(employeesArray && employeesArray.some(looksLikeRsItem))
    if (rsMode) {
      format = format.startsWith('ravendell-studio') ? format : RS_BUNDLE_FORMAT
      rawItems = employeesArray || (Array.isArray(payload.items) ? payload.items : null) || (payload.employee ? [payload.employee] : [payload])
    } else if (payload.employee && typeof payload.employee === 'object') {
      rawItems = [payload.employee]
      if (!format) format = EMPLOYEE_FORMAT_V2
    } else if (employeesArray) {
      rawItems = employeesArray
      if (!format) format = 'dsh-crew.library/1'
    } else if (typeof payload.name === 'string') {
      rawItems = [payload]
      if (!format) format = 'raw-employee'
    } else if (payload.employees && typeof payload.employees === 'object') {
      // digital-employees.json style meta map: only display metadata, no soul/memory.
      format = RS_BUNDLE_FORMAT
      rawItems = Object.entries(payload.employees).map(([profile, value]) => ({ profile, ...(value && typeof value === 'object' ? value : {}) }))
      rsMode = true
    }
  }
  // R21: reject explicit unknown package formats and future schema versions
  // before touching any employee record. Preview and import share this result.
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const allowedFormats = new Set(['', EMPLOYEE_FORMAT_V2, LIBRARY_FORMAT_V2, 'dsh-crew.employee/1', 'dsh-crew.library/1', RS_BUNDLE_FORMAT, RS_EMPLOYEE_FORMAT])
    const explicitFormat = typeof payload.format === 'string' ? payload.format.trim() : ''
    if (explicitFormat && !allowedFormats.has(explicitFormat)) {
      return { format: explicitFormat, items: [], warnings: [], skipped: [`#package: unsupported_format:${explicitFormat}`], rawCount: 0 }
    }
    if (payload.schemaVersion !== undefined && payload.schemaVersion !== null) {
      const sv = Number(payload.schemaVersion)
      if (typeof payload.schemaVersion !== 'number' || !Number.isInteger(sv) || sv < 1) {
        return { format: format || explicitFormat || 'unknown', items: [], warnings: [], skipped: [`#package: invalid_schema_version:${String(payload.schemaVersion)}`], rawCount: 0 }
      }
      const maxVersion = (format || explicitFormat || '').startsWith('ravendell-studio') ? 1 : 2
      if ((explicitFormat || format || '').startsWith('dsh-crew') || (explicitFormat || format || '').startsWith('ravendell-studio')) {
        if (sv > maxVersion) return { format: format || explicitFormat || 'unknown', items: [], warnings: [], skipped: [`#package: unsupported_schema_version:${sv}`], rawCount: 0 }
      }
    }
  }
  const items = []
  const warnings = []
  const skipped = []
  rawItems.forEach((raw, index) => {
    const useRs = rsMode || looksLikeRsItem(raw)
    const result = useRs ? rsRecordToCrewDraft(raw, index, { now }) : normalizeCrewDraft(raw, index, { now, format })
    if (!result || result.skipped) {
      const rawName = raw && typeof raw === 'object' ? (raw.name || raw.displayName || raw.profile || raw.slug || '?') : '?'
      skipped.push(`#${index + 1} ${clip(String(rawName), 40) || '?'}: ${result ? result.skipped : 'invalid_item'}`)
      return
    }
    const label = clip(String(result.draft.name || result.draft.handle || `#${index + 1}`), 40)
    for (const w of result.warnings || []) warnings.push(`${label}：${w}`)
    items.push(result.draft)
  })
  return { format, items, warnings, skipped, rawCount: rawItems.length }
}

export function previewImportPayload(payload, { now = Date.now() } = {}) {
  const normalized = normalizeImportPayload(payload, { now })
  return {
    format: normalized.format,
    count: normalized.items.length,
    rawCount: normalized.rawCount,
    items: normalized.items.map(item => ({
      name: item.name, title: item.title, handle: item.handle || '',
      memoryUsed: memoryCharCount(item.memory), memoryCapacity: item.memoryCapacity,
      hasAvatar: Boolean(item.avatar), modelBound: Boolean(item.model && item.model.provider && item.model.model),
      source: item.importedFrom && item.importedFrom.kind === 'ravendell-studio' ? 'ravendell-studio' : 'dsh-crew',
    })),
    warnings: normalized.warnings,
    skipped: normalized.skipped,
  }
}
