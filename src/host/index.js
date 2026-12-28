// dsh-crew Host plugin — E1: persistent domain store exposed over same-origin
// HTTP routes under /dsh-crew/api/*. Optional webServer injection keeps the
// bundle inert in profiles without a Web server; apply() never throws.
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { basename, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { CrewStore, defaultDataDir } from './store.js'
import { createSeedState } from './seed.js'
import { CrewError } from './domain.js'
import { ProjectKnowledge } from './project.js'
import { ensureDemoWorkspaces } from './demo-workspaces.js'
import { CrewOrchestrator } from './crew-agents.js'
import { MemoryStore } from './memory.js'
import { normalizeImportPayload, previewImportPayload } from './employee-format.js'
import { SKILL_LIBRARY, builtinSkillSummaries, customSkillSummaries, normalizeCustomSkills } from './skills.js'
import { resolvePersonaAiStatus, generatePersonaDraft } from './persona-ai.js'
import { generateProjectOrganizeSuggestion } from './project-ai.js'
import { PROJECT_README_TEMPLATE, PROJECT_TEMPLATE_VERSION, normalizeProjectTemplateVersion } from './project-templates.js'
import { setupEmployeeSession } from './employee-session.js'

export const name = 'dsh-crew'

const API_PREFIX = '/dsh-crew/api'
const MAX_BODY_BYTES = 4 * 1024 * 1024

function normalizeFsPath(p) {
  const s = String(p || '').trim()
  if (!s) return ''
  let abs
  try { abs = resolve(s) } catch { return '' }
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

// E8 UI action: reveal an explicitly registered/bound project folder in the
// OS file manager. Only a validated workspace path is passed as a single
// argument; no shell is invoked and no user text is interpreted as a command.
export function revealFolder(workspacePath, { platform = process.platform, spawnImpl = spawn } = {}) {
  const target = String(workspacePath || '')
  if (!target) throw new CrewError('workspace_required', '缺少项目工作区路径')
  const cmd = platform === 'win32' ? 'explorer.exe' : (platform === 'darwin' ? 'open' : 'xdg-open')
  try {
    const child = spawnImpl(cmd, [target], { detached: true, stdio: 'ignore' })
    try { child.on?.('error', () => {}) } catch { /* ignore */ }
    try { child.unref?.() } catch { /* ignore */ }
  } catch (err) {
    throw new CrewError('reveal_failed', `无法打开系统文件管理器：${String(err && err.message || err)}`, 500)
  }
  return { revealed: true, command: cmd, path: target }
}

function effectiveProjectName(manifestName, registryName, workspacePath) {
  const base = basename(String(workspacePath || ''))
  const manifest = String(manifestName || '').trim()
  const registry = String(registryName || '').trim()
  if (manifest && manifest !== base) return manifest
  if (registry && registry !== base) return registry
  return manifest || registry || base
}

function mergeProjectNotes(existing, added) {
  const a = String(existing || '').trim()
  const b = String(added || '').trim()
  if (!b) return a
  if (!a) return b
  if (a.includes(b)) return a
  return `${a}\n\n${b}`
}

// Coordinates project-knowledge operations with the persisted room bindings:
// only workspaces bound to at least one room can be touched through the API.
export function createProjectCoordinator(store, pk = new ProjectKnowledge(), ready) {
  const waitReady = Promise.resolve(ready).catch(() => [])
  const organizePreviews = new Map()
  const registryNameOf = (snap, workspacePath) => {
    const target = normalizeFsPath(workspacePath)
    const entry = (Array.isArray(snap && snap.state && snap.state.projects) ? snap.state.projects : [])
      .find(p => normalizeFsPath(p.workspacePath) === target)
    return entry && entry.name ? String(entry.name) : ''
  }
  const withResolvedName = (ov, registryName) => {
    if (!ov || !ov.manifest || !ov.initialized) return ov
    const name = effectiveProjectName(ov.manifest.name, registryName, ov.workspacePath)
    return { ...ov, projectName: name, manifest: { ...ov.manifest, name } }
  }
  async function resolveOverview(snap, path) {
    const ov = await pk.overview(path)
    return withResolvedName(ov, registryNameOf(snap, path))
  }
  async function boundWorkspace(workspacePath) {
    if (!workspacePath || typeof workspacePath !== 'string') throw new CrewError('workspace_required', '缺少项目工作区路径')
    const snap = await store.snapshot()
    const target = normalizeFsPath(workspacePath)
    const match = snap.state.rooms.find(r => normalizeFsPath(r.workspacePath) === target)
    if (match) return match.workspacePath
    const registered = (Array.isArray(snap.state.projects) ? snap.state.projects : [])
      .find(p => normalizeFsPath(p.workspacePath) === target)
    if (!registered) throw new CrewError('workspace_not_bound', '该工作区没有被任何群聊绑定，也不能通过 Crew API 访问', 403)
    return registered.workspacePath
  }
  async function listProjects() {
    await waitReady
    const snap = await store.snapshot()
    const map = new Map()
    // E8: explicitly registered projects can exist before their first room.
    for (const project of (Array.isArray(snap.state.projects) ? snap.state.projects : [])) {
      const key = normalizeFsPath(project.workspacePath)
      if (!key) continue
      map.set(key, { workspacePath: project.workspacePath, projectId: project.id || '', projectName: project.name || '', rooms: [] })
    }
    for (const room of snap.state.rooms) {
      const key = normalizeFsPath(room.workspacePath)
      if (!key) continue
      if (!map.has(key)) map.set(key, { workspacePath: room.workspacePath, projectId: room.projectId || '', projectName: '', rooms: [] })
      else if (!map.get(key).projectId && room.projectId) map.get(key).projectId = room.projectId
      map.get(key).rooms.push({ id: room.id, name: room.name })
    }
    const projects = []
    for (const item of map.values()) {
      try {
        const ov = await pk.overview(item.workspacePath)
        const name = ov.initialized
          ? effectiveProjectName(ov.manifest.name, item.projectName, item.workspacePath)
          : (String(item.projectName || '').trim() || basename(item.workspacePath))
        projects.push({
          id: item.projectId || item.workspacePath,
          projectId: item.projectId,
          workspacePath: item.workspacePath,
          path: item.workspacePath,
          name,
          description: ov.manifest.description || '',
          notes: ov.manifest.notes || '',
          stack: ov.manifest.stack || [],
          initialized: ov.initialized,
          templateVersion: normalizeProjectTemplateVersion(ov.manifest.templateVersion),
          templateLatest: PROJECT_TEMPLATE_VERSION,
          templateOutdated: Boolean(ov.initialized && normalizeProjectTemplateVersion(ov.manifest.templateVersion) < PROJECT_TEMPLATE_VERSION),
          counts: ov.counts,
          rooms: item.rooms,
        })
      } catch (err) {
        projects.push({
          id: item.projectId || item.workspacePath, projectId: item.projectId,
          workspacePath: item.workspacePath, path: item.workspacePath,
          name: String(item.projectName || '').trim() || basename(item.workspacePath), description: '', stack: [],
          initialized: false, counts: { files: 0, features: 0, issues: 0, plans: 0, decisions: 0, tasks: 0 },
          rooms: item.rooms,
          error: { code: err instanceof CrewError ? err.code : 'project_error', message: String(err && err.message || err) },
        })
      }
    }
    return projects
  }
  async function registerProject(workspacePath, name) {
    await waitReady
    // Existing real directory only; realpath canonicalizes aliases so duplicate
    // registrations merge instead of creating parallel projects.
    const real = await pk.resolveWorkspace(workspacePath)
    const cleanName = name == null ? '' : String(name).trim().slice(0, 120)
    let previousManifest
    if (cleanName) {
      try {
        const set = await pk.setManifestName(real, cleanName)
        if (set && set.initialized && set.updated) previousManifest = set.previous
      } catch (err) { throw err }
    }
    try {
      return await store.command('project.register', { path: real, ...(cleanName ? { name: cleanName } : {}) })
    } catch (err) {
      if (previousManifest !== undefined) { try { await pk.setManifestName(real, previousManifest) } catch { /* best effort rollback */ } }
      throw err
    }
  }
  async function renameProject(workspacePath, name) {
    await waitReady
    const path = await boundWorkspace(workspacePath)
    const cleanName = String(name || '').trim().slice(0, 120)
    if (!cleanName) throw new CrewError('project_name_required', '请填写项目名称')
    let previousManifest
    const set = await pk.setManifestName(path, cleanName)
    if (set && set.initialized && set.updated) previousManifest = set.previous
    try {
      return await store.command('project.rename', { path, name: cleanName })
    } catch (err) {
      if (previousManifest !== undefined) { try { await pk.setManifestName(path, previousManifest) } catch { /* best effort rollback */ } }
      throw err
    }
  }
  async function removeProject(workspacePath) {
    await waitReady
    // Unregister only; the directory on disk (and its .project/) is never
    // touched. Domain rejects workspaces still bound to a room.
    return store.command('project.remove', { path: String(workspacePath || '') })
  }
  async function revealProject(workspacePath) {
    await waitReady
    const path = await boundWorkspace(workspacePath)
    const out = revealFolder(path)
    return { revealed: true, path: out.path, command: out.command }
  }
  async function getOverview(workspacePath) {
    await waitReady
    const path = await boundWorkspace(workspacePath)
    const snap = await store.snapshot()
    return resolveOverview(snap, path)
  }
  async function readFile(workspacePath, file) {
    await waitReady
    const path = await boundWorkspace(workspacePath)
    const f = await pk.readFile(path, file)
    const snap = await store.snapshot()
    let overview = null
    try { overview = await resolveOverview(snap, path) } catch { /* leave null */ }
    return { file: f, overview }
  }
  async function previewOrganizeDocs(workspacePath, suggest) {
    await waitReady
    const path = await boundWorkspace(workspacePath)
    const snap = await store.snapshot()
    const registryName = registryNameOf(snap, path)
    const inspect = await pk.inspectOrganizeDocs(path)
    const oldReadme = String(inspect.rootReadme || '')
    const existingNotes = String(inspect.notes || '')
    let customContent = ''
    let model = null
    const differs = oldReadme.trim() !== PROJECT_README_TEMPLATE.trim()
    if (oldReadme.trim() && differs) {
      if (typeof suggest !== 'function') throw new CrewError('ai_unavailable', 'DSH 默认模型不可用，无法整理文档', 503)
      const out = await suggest({ oldReadme, newTemplate: PROJECT_README_TEMPLATE, existingNotes })
      customContent = String(out && out.suggestion && out.suggestion.customContent || '').trim()
      model = out && out.model ? out.model : null
    }
    const notesNext = mergeProjectNotes(existingNotes, customContent)
    const now = Date.now()
    for (const [key, value] of organizePreviews) {
      if (now - value.createdAt > 30 * 60 * 1000) organizePreviews.delete(key)
    }
    while (organizePreviews.size >= 30) organizePreviews.delete(organizePreviews.keys().next().value)
    const previewId = randomUUID()
    const displayName = inspect.name && effectiveProjectName(inspect.name, registryName, path) || inspect.name
    organizePreviews.set(previewId, {
      previewId, workspacePath: path, createdAt: now,
      name: effectiveProjectName(inspect.name, registryName, path),
      notes: notesNext, expectedHashes: inspect.hashes,
    })
    return {
      previewId, workspacePath: path, name: displayName,
      model,
      templateVersion: inspect.templateVersion, templateLatest: inspect.templateLatest, templateOutdated: inspect.templateOutdated,
      readmeCurrent: oldReadme, readmeNext: PROJECT_README_TEMPLATE,
      notesCurrent: existingNotes, notesAdded: customContent, notesNext,
      guides: inspect.guides,
      legacyUserReadmes: Object.values(inspect.guides).filter(g => g && g.legacyUserFile).map(g => g.path),
    }
  }
  async function applyOrganizeDocs(workspacePath, previewId) {
    await waitReady
    const path = await boundWorkspace(workspacePath)
    const found = organizePreviews.get(String(previewId || ''))
    if (!found || normalizeFsPath(found.workspacePath) !== normalizeFsPath(path)) {
      throw new CrewError('organize_preview_not_found', '整理预览不存在或已失效，请重新点击「整理文档」生成预览', 404)
    }
    const out = await pk.applyOrganizedDocs(path, {
      notes: found.notes, name: found.name, expectedHashes: found.expectedHashes,
    })
    organizePreviews.delete(String(previewId))
    const snap = await store.snapshot()
    let project = out.overview
    try { project = withResolvedName(out.overview, registryNameOf(snap, path)) } catch { /* keep raw overview */ }
    return {
      result: {
        backupDir: out.backupDir, movedLegacyFiles: out.movedLegacyFiles,
        templateVersion: out.templateVersion, notes: out.notes,
      },
      project,
    }
  }
  async function execute(command, payload = {}) {
    await waitReady
    const path = await boundWorkspace(payload.path)
    const snap = await store.snapshot()
    const registryName = registryNameOf(snap, path)
    let effectivePayload = { ...payload, path }
    if (command === 'project.init' && effectivePayload.name === undefined && registryName) effectivePayload.name = registryName
    if (command === 'project.overview') return { result: null, project: withResolvedName(await pk.overview(path), registryName) }
    const out = await pk.execute(command, effectivePayload)
    const overview = out.overview || await pk.overview(path)
    return {
      result: out.result !== undefined ? out.result : (out.file !== undefined ? out.file : null),
      project: withResolvedName(overview, registryName),
    }
  }
  return {
    listProjects, getOverview, readFile, registerProject, renameProject, removeProject, revealProject,
    previewOrganizeDocs, applyOrganizeDocs, execute,
  }
}

function sendJson(res, status, body) {
  if (res.writableEnded) return
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

// Browsers send Origin on same-origin fetch; non-browser local callers (curl,
// tests) have no Origin and are admitted by the Host's required peer auth.
function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try { return new URL(origin).host === req.headers.host } catch { return false }
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) {
      const err = new CrewError('payload_too_large', '请求体过大（上限 4MB）', 413)
      try { req.destroy() } catch { /* ignore */ }
      throw err
    }
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text.trim()) return {}
  try {
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    return parsed
  } catch {
    throw new CrewError('invalid_json', '请求体不是有效的 JSON 对象')
  }
}

function skillSummaryOf(skill) {
  if (!skill || typeof skill !== 'object' || typeof skill.name !== 'string' || !skill.name.trim()) return null
  const inv = skill.invocation && typeof skill.invocation === 'object' ? skill.invocation : {}
  return {
    name: skill.name.trim(),
    description: typeof skill.description === 'string' ? skill.description : '',
    whenToUse: typeof skill.whenToUse === 'string' ? skill.whenToUse : '',
    source: typeof skill.source === 'string' ? skill.source : '',
    provider: typeof skill.provider === 'string' ? skill.provider : '',
    invocation: {
      modelInvocable: inv.modelInvocable !== false,
      userInvocable: inv.userInvocable !== false,
    },
  }
}

function skillDetailOf(skill, fallback = {}) {
  return {
    name: String(skill.name || fallback.name || ''),
    description: String(skill.description || ''),
    whenToUse: String(skill.whenToUse || ''),
    source: String(skill.source || fallback.source || ''),
    provider: String(skill.provider || fallback.provider || ''),
    version: String(skill.version || fallback.version || ''),
    content: String(skill.content || skill.body || ''),
  }
}

export function createApiHandler(store, { logger, projects, orchestrator, memory, skills, ai, employeeRoster, projectOrganizeAi } = {}) {
  const skillService = () => {
    try { return typeof skills === 'function' ? skills() : (skills || null) } catch { return null }
  }
  const report = err => {
    try { logger?.warn?.(`[dsh-crew] ${String(err && (err.stack || err.message) || err)}`) } catch { /* logging must not break the handler */ }
  }
  const fail = (res, err) => {
    if (err instanceof CrewError) {
      sendJson(res, err.status || 400, { ok: false, error: { code: err.code, message: err.message } })
      return
    }
    report(err)
    sendJson(res, 500, { ok: false, error: { code: 'internal_error', message: 'Host 内部错误，请查看开发实例日志' } })
  }
  // R09: Host explicitly declares how employee replies are executed. Clients
  // must not infer a free scripted mode from a failed /models request.
  const executionInfo = () => ({
    mode: orchestrator ? 'agents' : 'store-only',
    realAgents: Boolean(orchestrator),
    scriptedReplies: !orchestrator,
    declaredBy: 'host',
  })

  return async function handler(req, res) {
    try {
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: { code: 'cross_origin', message: '已拒绝跨源请求' } })
      const pathname = new URL(req.url || '/', 'http://localhost').pathname
      if (!store) return sendJson(res, 503, { ok: false, error: { code: 'store_unavailable', message: 'Host 存储尚未初始化' } })

      if (pathname === `${API_PREFIX}/employee-sessions`) {
        if (req.method !== 'GET') {
          res.setHeader('allow', 'GET')
          return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET' } })
        }
        const roster = employeeRoster ? await employeeRoster() : []
        res.setHeader('cache-control', 'no-store')
        return sendJson(res, 200, { ok: true, employees: roster })
      }

      if (pathname === `${API_PREFIX}/state`) {
        if (req.method !== 'GET') {
          res.setHeader('allow', 'GET')
          return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET' } })
        }
        const snap = await store.snapshot()
        return sendJson(res, 200, {
    ok: true, mode: 'host', storage: 'json', rev: snap.rev,
    state: snap.state, activeTurns: orchestrator ? orchestrator.activeTurns() : [],
    pendingRequests: orchestrator ? orchestrator.pendingRequests() : [],
    execution: executionInfo(),
          ...(snap.warning ? { warning: snap.warning } : {}),
          ...(snap.recovery ? { recovery: snap.recovery } : {}),
        })
      }

      if (pathname === `${API_PREFIX}/models`) {
        if (req.method !== 'GET') {
          res.setHeader('allow', 'GET')
          return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET' } })
        }
        if (!orchestrator) return sendJson(res, 503, { ok: false, error: { code: 'agents_unavailable', message: '员工 Agent 服务不可用' } })
        const info = await orchestrator.getModelsPayload()
        return sendJson(res, 200, {
          ok: true, mode: 'host', source: info.catalog.source, groups: info.catalog.groups,
          default: info.catalog.default, failures: info.catalog.failures, availability: info.availability, agents: Boolean(info.agents),
          permissions: info.permissions || null,
        })
      }

      if (pathname === `${API_PREFIX}/skills`) {
        if (req.method !== 'GET') {
          res.setHeader('allow', 'GET')
          return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET' } })
        }
        const q = new URL(req.url || '/', 'http://localhost').searchParams
        const cwd = String(q.get('cwd') || '').trim()
        const snap = await store.snapshot()
        const service = skillService()
        let available = false
        let complete = false
        let list = []
        let error = ''
        if (!service || (typeof service.list !== 'function' && typeof service.snapshot !== 'function')) {
          error = '当前 DSH 未提供技能库服务（skills）'
        } else {
          try {
            const options = cwd ? { cwd } : {}
            const snapshot = typeof service.snapshot === 'function'
              ? await service.snapshot(options)
              : { skills: await service.list(options), complete: true }
            const rawList = Array.isArray(snapshot) ? snapshot : (snapshot && Array.isArray(snapshot.skills) ? snapshot.skills : [])
            list = rawList.map(skillSummaryOf).filter(Boolean)
            available = true
            complete = !(snapshot && snapshot.complete === false)
          } catch (err) {
            error = String(err && err.message || err)
          }
        }
        return sendJson(res, 200, {
          ok: true, mode: 'host', available, complete, skills: list, error,
          builtin: builtinSkillSummaries(), custom: customSkillSummaries(snap.state.customSkills),
        })
      }

      if (pathname === `${API_PREFIX}/skill`) {
        if (req.method !== 'GET') {
          res.setHeader('allow', 'GET')
          return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET' } })
        }
        const q = new URL(req.url || '/', 'http://localhost').searchParams
        const name = String(q.get('name') || '').trim()
        if (!name) throw new CrewError('skill_name_required', '缺少技能名称 name')
        const cwd = String(q.get('cwd') || '').trim()
        const source = String(q.get('source') || '').trim().toLowerCase()
        const loadCrewSkill = async () => {
          const builtin = SKILL_LIBRARY.find(s => s.id === name || s.name === name)
          if (builtin) return skillDetailOf({ ...builtin, content: builtin.body }, { name: builtin.name, source: 'builtin', provider: 'dsh-crew', version: builtin.version })
          const snap = await store.snapshot()
          const custom = normalizeCustomSkills(snap.state.customSkills).find(s => s.name === name)
          if (custom) return skillDetailOf({ ...custom, content: custom.body }, { name: custom.name, source: 'custom', provider: 'dsh-crew', version: custom.version })
          return null
        }
        if (source === 'crew') {
          const skill = await loadCrewSkill()
          if (!skill) throw new CrewError('skill_not_found', `技能不存在：${name}`, 404)
          return sendJson(res, 200, { ok: true, mode: 'host', skill })
        }
        if (source && source !== 'dsh') throw new CrewError('skill_source_invalid', 'source 只支持 dsh 或 crew')
        const service = skillService()
        if (!service || typeof service.get !== 'function') {
          throw new CrewError('skills_unavailable', '当前 DSH 未提供技能库服务（skills）', 503)
        }
        const options = cwd ? { cwd } : {}
        const definition = await service.get(name, options)
        if (definition) return sendJson(res, 200, { ok: true, mode: 'host', skill: skillDetailOf(definition, { name, source: definition.source || 'dsh', provider: definition.provider || '' }) })
        if (source === '') {
          const skill = await loadCrewSkill()
          if (skill) return sendJson(res, 200, { ok: true, mode: 'host', skill })
        }
        throw new CrewError('skill_not_found', `技能不存在：${name}`, 404)
      }

      if (pathname === `${API_PREFIX}/ai/persona-draft`) {
        if (req.method !== 'GET' && req.method !== 'POST') {
          res.setHeader('allow', 'GET, POST')
          return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET 或 POST' } })
        }
        if (!ai || typeof ai.status !== 'function' || typeof ai.draft !== 'function') {
          return sendJson(res, 503, { ok: false, error: { code: 'ai_unavailable', message: 'AI 完善服务不可用' } })
        }
        if (req.method === 'GET') {
          const status = await ai.status()
          return sendJson(res, 200, {
            ok: true, mode: 'host', available: Boolean(status && status.available),
            reason: String(status && status.reason || ''), model: (status && status.model) || null,
          })
        }
        const contentType = String(req.headers['content-type'] || '').toLowerCase()
        if (!contentType.startsWith('application/json')) {
          return sendJson(res, 415, { ok: false, error: { code: 'unsupported_media_type', message: 'Content-Type 必须是 application/json' } })
        }
        const body = await readJsonBody(req)
        // Abort the upstream model stream if the browser cancels/closes the
        // request before the suggestion is delivered.
        const abort = new AbortController()
        const onClose = () => { try { if (!res.writableEnded) abort.abort() } catch { /* ignore */ } }
        try { res.on?.('close', onClose) } catch { /* ignore */ }
        try {
          const out = await ai.draft(body, { signal: abort.signal })
          return sendJson(res, 200, { ok: true, mode: 'host', draft: out.draft, model: out.model || null })
        } catch (err) {
          if (abort.signal.aborted) return
          throw err
        } finally {
          try { res.off?.('close', onClose) } catch { /* ignore */ }
        }
      }

      if (pathname === `${API_PREFIX}/command`) {
        if (req.method !== 'POST') {
          res.setHeader('allow', 'POST')
          return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 POST' } })
        }
        const contentType = String(req.headers['content-type'] || '').toLowerCase()
        if (!contentType.startsWith('application/json')) {
          return sendJson(res, 415, { ok: false, error: { code: 'unsupported_media_type', message: 'Content-Type 必须是 application/json' } })
        }
        const body = await readJsonBody(req)
        const command = body.command
        if (typeof command !== 'string' || !command) throw new CrewError('missing_command', '缺少 command')
        const payload = body.payload === undefined ? {} : body.payload
        if (command === 'room.roundDone' || command === 'room.summaryDone') {
          throw new CrewError('internal_command_forbidden', `内部维护命令 ${command} 不能通过通用命令接口直接调用`, 403)
        }
        if (command === 'employee.session.rescue') {
          if (!orchestrator) return sendJson(res, 503, { ok: false, error: { code: 'agents_unavailable', message: '员工 Agent 服务不可用' } })
          const result = await orchestrator.rescueEmployeeSession(payload.roomId, payload.employeeId)
          const snap = await store.snapshot()
          return sendJson(res, 200, {
            ok: true, mode: 'host', command, rev: snap.rev, state: snap.state, result,
            activeTurns: orchestrator.activeTurns(), pendingRequests: orchestrator.pendingRequests(),
            execution: executionInfo(),
          })
        }
        if (command === 'agent.cancel') {
          if (!orchestrator) return sendJson(res, 503, { ok: false, error: { code: 'agents_unavailable', message: '员工 Agent 服务不可用' } })
          const result = orchestrator.cancel(payload.roomId, payload.employeeId)
          return sendJson(res, 200, { ok: true, mode: 'host', result, activeTurns: orchestrator.activeTurns(), pendingRequests: orchestrator.pendingRequests() })
        }
        if (command === 'hitl.answer') {
          if (!orchestrator) return sendJson(res, 503, { ok: false, error: { code: 'agents_unavailable', message: '员工 Agent 服务不可用' } })
          const result = orchestrator.answerHitl(payload.id, payload)
          return sendJson(res, 200, { ok: true, mode: 'host', result, activeTurns: orchestrator.activeTurns(), pendingRequests: orchestrator.pendingRequests() })
        }
        if (command === 'library.preview') {
          const rawPayload = payload && Object.prototype.hasOwnProperty.call(payload, 'payload') ? payload.payload : payload
          return sendJson(res, 200, { ok: true, mode: 'host', preview: previewImportPayload(rawPayload) })
        }
        if (command === 'library.importPackage') {
          const rawPayload = payload && Object.prototype.hasOwnProperty.call(payload, 'payload') ? payload.payload : payload
          const normalized = normalizeImportPayload(rawPayload)
          if (!normalized.items.length) {
            throw new CrewError('empty_import', normalized.skipped.length ? `没有可导入的员工（${normalized.skipped[0]}）` : '没有可导入的员工数据')
          }
          const out = await store.command('library.import', { items: normalized.items })
          if (memory) { try { memory.syncFromState(out.state, { prune: !(store && store.recovery && store.recovery.preserveUnknownMemories) }) } catch (err) { report(err) } }
          return sendJson(res, 200, {
            ok: true, mode: 'host', rev: out.rev, state: out.state,
            result: { ...out.result, warnings: normalized.warnings, skipped: normalized.skipped, format: normalized.format },
            activeTurns: orchestrator ? orchestrator.activeTurns() : [],
            pendingRequests: orchestrator ? orchestrator.pendingRequests() : [],
          })
        }
        if (command === 'project.register') {
          if (!projects || typeof projects.registerProject !== 'function') {
            return sendJson(res, 503, { ok: false, error: { code: 'projects_unavailable', message: '项目知识服务不可用' } })
          }
          const out = await projects.registerProject(payload && payload.path, payload && payload.name)
          return sendJson(res, 200, {
            ok: true, mode: 'host', command, rev: out.rev, state: out.state,
            result: out.result, project: out.result && out.result.project,
            execution: executionInfo(),
            activeTurns: orchestrator ? orchestrator.activeTurns() : [],
            pendingRequests: orchestrator ? orchestrator.pendingRequests() : [],
          })
        }
        if (command === 'project.rename') {
          if (!projects || typeof projects.renameProject !== 'function') {
            return sendJson(res, 503, { ok: false, error: { code: 'projects_unavailable', message: '项目知识服务不可用' } })
          }
          const out = await projects.renameProject(payload && payload.path, payload && payload.name)
          return sendJson(res, 200, {
            ok: true, mode: 'host', command, rev: out.rev, state: out.state,
            result: out.result, project: out.result && out.result.project,
            execution: executionInfo(),
            activeTurns: orchestrator ? orchestrator.activeTurns() : [],
            pendingRequests: orchestrator ? orchestrator.pendingRequests() : [],
          })
        }
        if (command === 'project.remove') {
          if (!projects || typeof projects.removeProject !== 'function') {
            return sendJson(res, 503, { ok: false, error: { code: 'projects_unavailable', message: '项目知识服务不可用' } })
          }
          const out = await projects.removeProject(payload && payload.path)
          return sendJson(res, 200, {
            ok: true, mode: 'host', command, rev: out.rev, state: out.state,
            result: out.result, project: out.result && out.result.project,
            execution: executionInfo(),
            activeTurns: orchestrator ? orchestrator.activeTurns() : [],
            pendingRequests: orchestrator ? orchestrator.pendingRequests() : [],
          })
        }
        if (command === 'project.reveal') {
          if (!projects || typeof projects.revealProject !== 'function') {
            return sendJson(res, 503, { ok: false, error: { code: 'projects_unavailable', message: '项目知识服务不可用' } })
          }
          const result = await projects.revealProject(payload && payload.path)
          return sendJson(res, 200, {
            ok: true, mode: 'host', command, result,
            execution: executionInfo(),
            activeTurns: orchestrator ? orchestrator.activeTurns() : [],
            pendingRequests: orchestrator ? orchestrator.pendingRequests() : [],
          })
        }
        if (command.startsWith('project.')) {
          if (!projects) return sendJson(res, 503, { ok: false, error: { code: 'projects_unavailable', message: '项目知识服务不可用' } })
          const out = await projects.execute(command, payload)
          return sendJson(res, 200, { ok: true, mode: 'host', command, result: out.result, project: out.project })
        }
        // A pinned room-summary model is a persistent routing choice. Validate
        // it against the live DSH catalog before saving; string sanitization is
        // not authorization to call an arbitrary upstream.
        if ((command === 'room.create' || command === 'room.update') && orchestrator) {
          const rawModel = command === 'room.update'
            ? (payload && payload.patch && payload.patch.summaryModel)
            : (payload && payload.draft && payload.draft.summaryModel)
          if (rawModel && typeof rawModel === 'object' && (rawModel.provider || rawModel.model)) {
            let listedModel = null
            try {
              const payloadModels = await orchestrator.getModelsPayload()
              const groups = payloadModels && payloadModels.catalog && Array.isArray(payloadModels.catalog.groups) ? payloadModels.catalog.groups : []
              const group = groups.find(g => g && String(g.id) === String(rawModel.provider))
              listedModel = group && Array.isArray(group.models) ? group.models.find(m => m && String(m.id) === String(rawModel.model)) : null
            } catch { listedModel = null }
            if (!listedModel) throw new CrewError('summary_model_unavailable', `群聊总结模型不在当前 DSH 模型目录中：${String(rawModel.provider || '?')} / ${String(rawModel.model || '?')}`, 400)
            const effort = String(rawModel.reasoningEffort || '').trim()
            if (effort) {
              const efforts = listedModel.reasoning && Array.isArray(listedModel.reasoning.efforts) ? listedModel.reasoning.efforts : []
              const validEffort = /^[A-Za-z0-9._-]{1,40}$/.test(effort) && efforts.some(e => e && String(e.id) === effort)
              if (!validEffort) throw new CrewError('summary_model_unavailable', `群聊总结模型不支持该推理强度：${effort}`, 400)
            }
          }
        }
        // R03: the Host is authoritative about project bindings. Changing or
        // creating a binding requires a working authoritative project service
        // (fail-closed 503 if absent/broken); ordinary saves without a binding
        // change remain available even when the project service is down.
        if (command === 'room.update' || command === 'room.create') {
          const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj || {}, key)
          let bindingChange = false
          let nextPath = ''
          let nextProjectId = ''
          let room = null
          if (command === 'room.update') {
            const snap = await store.snapshot()
            room = snap.state.rooms.find(r => r.id === payload.roomId) || null
            const patch = (payload && payload.patch) || {}
            if (room && (hasOwn(patch, 'workspacePath') || hasOwn(patch, 'projectId'))) {
              nextPath = hasOwn(patch, 'workspacePath') ? String(patch.workspacePath || '') : room.workspacePath
              nextProjectId = hasOwn(patch, 'projectId') ? String(patch.projectId || '') : room.projectId
              bindingChange = nextPath !== room.workspacePath || nextProjectId !== room.projectId
            }
          } else {
            const draft = (payload && payload.draft) || {}
            nextPath = String(draft.workspacePath || '')
            nextProjectId = String(draft.projectId || '')
            bindingChange = Boolean(hasOwn(draft, 'workspacePath') && nextPath || hasOwn(draft, 'projectId') && nextProjectId)
          }
          if (bindingChange) {
            if (!projects || typeof projects.listProjects !== 'function') {
              throw new CrewError('projects_unavailable', '项目服务不可用，无法校验项目绑定变更；本次未保存任何群设置', 503)
            }
            let known
            try { known = await projects.listProjects() } catch (err) {
              throw new CrewError('projects_unavailable', `项目服务不可用，无法校验项目绑定变更：${String(err && err.message || err)}；本次未保存`, 503)
            }
            if (!Array.isArray(known)) throw new CrewError('projects_unavailable', '项目服务返回了无效的项目目录，无法校验项目绑定；本次未保存', 503)
            const knownByPath = new Map(known.map(p => [normalizeFsPath(p.path || p.workspacePath), p]))
            if (command === 'room.update') {
              if (room) {
                const target = knownByPath.get(normalizeFsPath(nextPath))
                if (!target) throw new CrewError('project_binding_not_allowed', '目标工作区不是已注册的项目工作区，不能通过保存群设置改绑', 403)
                if (nextProjectId && nextProjectId !== target.projectId && nextProjectId !== target.id) {
                  throw new CrewError('project_binding_not_allowed', '项目标识与工作区不匹配，不能改绑', 403)
                }
              }
            } else {
              const target = knownByPath.get(normalizeFsPath(nextPath))
              if (!target) throw new CrewError('project_binding_not_allowed', '新建群聊必须绑定已注册的项目工作区', 403)
              if (nextProjectId && nextProjectId !== target.projectId && nextProjectId !== target.id) {
                throw new CrewError('project_binding_not_allowed', '项目标识与工作区不匹配', 403)
              }
            }
          }
        }
        let effectivePayload = payload
        if (command === 'state.reset' && orchestrator) {
          // R07: stop accepting work, cancel queued/running turns + pending HITL,
          // dispose handles and cut Crew bindings before replacing the state.
          try { orchestrator.resetForNewState() } catch (err) { report(err) }
        }
        if (command === 'message.send' && orchestrator && payload.live !== false) {
          try {
            const ids = await orchestrator.availableEmployeeIds()
            effectivePayload = { ...payload, availabilityIds: ids }
          } catch (err) {
            report(err)
          }
        }
        const out = await store.command(command, effectivePayload)
        if (memory) {
          try { memory.syncFromState(out.state, { prune: !(store && store.recovery && store.recovery.preserveUnknownMemories) }) } catch (err) { report(err) }
        }
        if (command === 'message.send' && orchestrator) {
          try {
            await orchestrator.handleUserMessage(effectivePayload.roomId, effectivePayload.text, out.result || {})
          } catch (err) { report(err) }
        }
        return sendJson(res, 200, {
          ok: true, mode: 'host', rev: out.rev, state: out.state, result: out.result,
          activeTurns: orchestrator ? orchestrator.activeTurns() : [],
          pendingRequests: orchestrator ? orchestrator.pendingRequests() : [],
          execution: executionInfo(),
        })
      }

      if (pathname === `${API_PREFIX}/projects`) {
        if (req.method !== 'GET') { res.setHeader('allow', 'GET'); return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET' } }) }
        if (!projects) return sendJson(res, 503, { ok: false, error: { code: 'projects_unavailable', message: '项目知识服务不可用' } })
        return sendJson(res, 200, { ok: true, mode: 'host', projects: await projects.listProjects() })
      }

      if (pathname === `${API_PREFIX}/project`) {
        if (req.method !== 'GET') { res.setHeader('allow', 'GET'); return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET' } }) }
        if (!projects) return sendJson(res, 503, { ok: false, error: { code: 'projects_unavailable', message: '项目知识服务不可用' } })
        const q = new URL(req.url || '/', 'http://localhost').searchParams
        const ov = await projects.getOverview(q.get('path') || '')
        return sendJson(res, 200, { ok: true, mode: 'host', project: ov })
      }

      if (pathname === `${API_PREFIX}/project/file`) {
        if (req.method !== 'GET') { res.setHeader('allow', 'GET'); return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET' } }) }
        if (!projects) return sendJson(res, 503, { ok: false, error: { code: 'projects_unavailable', message: '项目知识服务不可用' } })
        const q = new URL(req.url || '/', 'http://localhost').searchParams
        const out = await projects.readFile(q.get('path') || '', q.get('file') || '')
        return sendJson(res, 200, { ok: true, mode: 'host', file: out.file, project: out.overview })
      }

      if (pathname === `${API_PREFIX}/project/organize`) {
        if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 POST' } }) }
        if (!projects || typeof projects.previewOrganizeDocs !== 'function') return sendJson(res, 503, { ok: false, error: { code: 'projects_unavailable', message: '项目知识服务不可用' } })
        const contentType = String(req.headers['content-type'] || '').toLowerCase()
        if (!contentType.startsWith('application/json')) return sendJson(res, 415, { ok: false, error: { code: 'unsupported_media_type', message: 'Content-Type 必须是 application/json' } })
        const body = await readJsonBody(req)
        const preview = await projects.previewOrganizeDocs(String(body && body.path || ''), projectOrganizeAi)
        return sendJson(res, 200, { ok: true, mode: 'host', preview })
      }

      if (pathname === `${API_PREFIX}/project/organize/apply`) {
        if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 POST' } }) }
        if (!projects || typeof projects.applyOrganizeDocs !== 'function') return sendJson(res, 503, { ok: false, error: { code: 'projects_unavailable', message: '项目知识服务不可用' } })
        const contentType = String(req.headers['content-type'] || '').toLowerCase()
        if (!contentType.startsWith('application/json')) return sendJson(res, 415, { ok: false, error: { code: 'unsupported_media_type', message: 'Content-Type 必须是 application/json' } })
        const body = await readJsonBody(req)
        const out = await projects.applyOrganizeDocs(String(body && body.path || ''), String(body && body.previewId || ''))
        return sendJson(res, 200, { ok: true, mode: 'host', ...out })
      }

      if (pathname === `${API_PREFIX}/session-trace`) {
        if (req.method !== 'GET') { res.setHeader('allow', 'GET'); return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET' } }) }
        if (!orchestrator) return sendJson(res, 503, { ok: false, error: { code: 'agents_unavailable', message: '员工 Agent 服务不可用' } })
        const q = new URL(req.url || '/', 'http://localhost').searchParams
        const trace = await orchestrator.getSessionTrace(q.get('sessionId') || '')
        return sendJson(res, 200, { ok: true, mode: 'host', trace })
      }

      return sendJson(res, 404, { ok: false, error: { code: 'not_found', message: '未知的 dsh-crew API 路径' } })
    } catch (err) {
      try { fail(res, err) } catch (e2) { report(e2); try { res.destroy() } catch { /* ignore */ } }
    }
  }
}

export function apply(ctx) {
  let store = null
  let pk = null
  let dataDirResolved = null
  let memoryStore = null
  try {
    const dshHome = process.env.DSH_HOME && String(process.env.DSH_HOME).trim()
      ? String(process.env.DSH_HOME).trim()
      : join(homedir(), '.dsh')
    const dir = defaultDataDir(process.env, dshHome)
    dataDirResolved = dir
    pk = new ProjectKnowledge()
    store = new CrewStore({ file: join(dir, 'state.json'), createSeed: createSeedState, memoryDir: join(dir, 'memories') })
    memoryStore = new MemoryStore({ dir, logger: ctx.logger })
  } catch (err) {
    try { ctx.logger?.warn?.(`[dsh-crew] store setup failed: ${String(err && err.message || err)}`) } catch { /* ignore */ }
    store = null
  }

  let demoReady = Promise.resolve([])
  try {
    demoReady = ensureDemoWorkspaces().catch(err => {
      try { ctx.logger?.warn?.(`[dsh-crew] demo workspaces init failed: ${String(err && err.message || err)}`) } catch { /* ignore */ }
      return []
    })
  } catch (err) {
    try { ctx.logger?.warn?.(`[dsh-crew] demo workspaces setup failed: ${String(err && err.message || err)}`) } catch { /* ignore */ }
  }
  let projects = null
  try {
    if (store && pk) projects = createProjectCoordinator(store, pk, demoReady)
  } catch (err) {
    try { ctx.logger?.warn?.(`[dsh-crew] project service setup failed: ${String(err && err.message || err)}`) } catch { /* ignore */ }
  }
  let orchestrator = null
  try {
    if (store && pk && dataDirResolved) {
      orchestrator = new CrewOrchestrator({ ctx, store, pk, memory: memoryStore, dataDir: dataDirResolved, logger: ctx.logger })
      // Clean up employee sessions attached to the native workspace sidebar by
      // older versions once the workspace registry is ready. Best effort only.
      try {
        let cleanupRuns = 0
        const cleanupLegacySidebar = () => {
          Promise.resolve(orchestrator && orchestrator.cleanupNativeSidebar && orchestrator.cleanupNativeSidebar())
            .catch(() => {}).finally(() => {
              cleanupRuns += 1
              if (cleanupRuns < 3) {
                const timer = setTimeout(cleanupLegacySidebar, 1200 * cleanupRuns)
                timer.unref?.()
              }
            })
        }
        const firstCleanup = setTimeout(cleanupLegacySidebar, 400)
        firstCleanup.unref?.()
      } catch { /* best effort */ }
      if (memoryStore) {
        store.snapshot().then(snap => { try { memoryStore.syncFromState(snap.state, { prune: !(store && store.recovery && store.recovery.preserveUnknownMemories) }) } catch { /* ignore */ } }).catch(() => {})
      }
      try {
        const off = ctx.on('session/event', (session, event) => {
          try { orchestrator.onSessionEvent(session, event) } catch { /* event observers must not throw */ }
        })
        if (typeof ctx.effect === 'function' && typeof off === 'function') {
          ctx.effect(() => () => { try { off() } catch { /* ignore */ } }, 'dsh-crew: session trace')
        }
      } catch (err) {
        try { ctx.logger?.warn?.(`[dsh-crew] session/event hook unavailable: ${String(err && err.message || err)}`) } catch { /* ignore */ }
      }
      try {
        const offStream = ctx.on('agent/assistant-stream', payload => {
          try { orchestrator.onAssistantStream(payload && payload.agent, payload && payload.frame) } catch { /* stream observers must not throw */ }
        }, { global: true })
        if (typeof ctx.effect === 'function' && typeof offStream === 'function') {
          ctx.effect(() => () => { try { offStream() } catch { /* ignore */ } }, 'dsh-crew: assistant stream')
        }
      } catch (err) {
        try { ctx.logger?.warn?.(`[dsh-crew] agent/assistant-stream hook unavailable: ${String(err && err.message || err)}`) } catch { /* ignore */ }
      }
      try {
        // E6.5: answer DSH user-questions + approval watermarks only for
        // Crew-owned employee agents; everything else delegates to native
        // DSH answerers unchanged.
        // prepend: the native client UI also registers approval/question
        // answerers on these waterfalls. Crew employee requests must hit the
        // in-room HITL card first, otherwise DSH opens a native conversation
        // per employee with its own approval/question panel.
        const offApproval = ctx.on('approval/request', (request, next) => orchestrator.approvalAnswerer(request, next), { prepend: true })
        const offQuestions = ctx.on('user-questions/request', (request, next) => orchestrator.questionAnswerer(request, next), { prepend: true })
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => () => {
            try { offApproval?.() } catch { /* ignore */ }
            try { offQuestions?.() } catch { /* ignore */ }
          }, 'dsh-crew: hitl answerers')
        }
      } catch (err) {
        try { ctx.logger?.warn?.(`[dsh-crew] hitl answerers hook unavailable: ${String(err && err.message || err)}`) } catch { /* ignore */ }
      }
      try {
        if (typeof ctx.effect === 'function') {
          ctx.effect(() => () => { try { orchestrator.disposeAll() } catch { /* ignore */ } }, 'dsh-crew: agents cleanup')
        }
      } catch { /* ignore */ }
    }
  } catch (err) {
    try { ctx.logger?.warn?.(`[dsh-crew] agent orchestrator setup failed: ${String(err && err.message || err)}`) } catch { /* ignore */ }
  }

  let employeeSessions = null
  try {
    if (store && pk) ctx.inject(['agentPresets', 'systemPrompt', 'tools'], child => {
      child.effect(() => {
        const service = setupEmployeeSession({ ctx: child, store, pk, registry: child.agentPresets })
        employeeSessions = service
        return async () => { employeeSessions = null; await service.dispose() }
      }, 'dsh-crew: ordinary employee sessions')
    })
  } catch (err) {
    try { ctx.logger?.warn?.(`[dsh-crew] ordinary employee session setup failed: ${String(err && err.message || err)}`) } catch { /* ignore */ }
  }

  try {
    ctx.inject(['webServer'], child => {
      try {
        child.effect(() => {
          const getSkills = () => {
            try { return typeof ctx.get === 'function' ? ctx.get('skills') : ctx.skills } catch { return null }
          }
          const ai = {
            status: () => resolvePersonaAiStatus(ctx),
            draft: (body, options = {}) => generatePersonaDraft({ ctx, body, signal: options.signal, logger: ctx.logger || child.logger }),
            organizeProject: args => generateProjectOrganizeSuggestion({ ctx, ...args, logger: ctx.logger || child.logger }),
          }
          const handler = createApiHandler(store, {
            logger: ctx.logger || child.logger, projects, orchestrator, memory: memoryStore, skills: getSkills, ai,
            projectOrganizeAi: args => ai.organizeProject(args),
            employeeRoster: () => employeeSessions?.refresh() || [],
          })
          const disposers = []
          try {
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/state`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/employee-sessions`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/command`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/projects`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/project`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/project/file`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/project/organize`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/project/organize/apply`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/session-trace`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/models`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/skills`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/skill`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/ai/persona-draft`, handler: (req, res) => handler(req, res) }))
          } catch (err) {
            try { ctx.logger?.warn?.(`[dsh-crew] route registration failed: ${String(err && err.message || err)}`) } catch { /* ignore */ }
          }
          return () => {
            for (const dispose of disposers) {
              try { if (typeof dispose === 'function') dispose() } catch { /* ignore */ }
            }
          }
        }, 'dsh-crew: host api routes')
      } catch (err) {
        try { ctx.logger?.warn?.(`[dsh-crew] webserver injection failed: ${String(err && err.message || err)}`) } catch { /* ignore */ }
      }
    })
  } catch (err) {
    try { ctx.logger?.warn?.(`[dsh-crew] optional webServer injection unavailable: ${String(err && err.message || err)}`) } catch { /* ignore */ }
  }
}
