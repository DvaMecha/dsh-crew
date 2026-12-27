// Client ↔ Host API adapter for E1 persistence. When the Host API is not
// available (for example a previous prototype Host still running while the
// client bundle was updated), the App falls back to the original localStorage
// demo mode so reviewing the UI is never interrupted.
const CREW_API_BASE = '/dsh-crew/api'

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => { try { controller.abort() } catch (e) { /* ignore */ } }, timeoutMs)
  try {
    return await window.fetch(url, Object.assign({}, options, { signal: controller.signal }))
  } finally {
    window.clearTimeout(timer)
  }
}

async function hostGetState() {
  const result = await hostGetStateDetailed()
  return result.ok ? result.data : null
}

// R06/R09: distinguish "no Crew Host API at all" from a Host API that is
// reachable but cannot load its state (unsupported version, unreadable file).
// The latter must be shown as an error/recovery state, never silently replaced
// by the localStorage demo.
async function hostGetStateDetailed() {
  try {
    const res = await fetchWithTimeout(`${CREW_API_BASE}/state`, {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
    }, 6000)
    const contentType = res.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) return { ok: false, unavailable: true }
    let data = null
    try { data = await res.json() } catch { /* non-JSON */ }
    if (data && data.ok === true && data.mode === 'host' && data.state
      && Array.isArray(data.state.employees) && Array.isArray(data.state.rooms)) {
      return { ok: true, data }
    }
    if (data && data.ok === false && data.error) {
      return {
        ok: false, unavailable: false,
        error: {
          code: String(data.error.code || 'host_state_error'),
          message: String(data.error.message || `Host 无法加载状态（HTTP ${res.status}）`),
          status: res.status,
        },
      }
    }
    return { ok: false, unavailable: res.status === 404, error: { code: 'host_state_error', message: `Host /state 返回异常（HTTP ${res.status}）`, status: res.status } }
  } catch (e) {
    if (e && e.name === 'AbortError') return { ok: false, unavailable: false, error: { code: 'timeout', message: 'Crew Host /state 响应超时' } }
    return { ok: false, unavailable: true }
  }
}

async function hostCommand(command, payload) {
  let res
  try {
    res = await fetchWithTimeout(`${CREW_API_BASE}/command`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command, payload: payload === undefined ? {} : payload }),
    }, 15000)
  } catch (e) {
    const err = new Error(e && e.name === 'AbortError' ? 'Host 响应超时，请确认开发实例仍在运行' : '无法连接 Crew Host 服务')
    err.code = 'network_error'
    throw err
  }
  let data = null
  try { data = await res.json() } catch (e) { /* non-JSON error page */ }
  if (!res.ok || !data || !data.ok) {
    const info = (data && data.error) || {}
    const err = new Error(info.message || `Host 请求失败（HTTP ${res.status}）`)
    err.code = info.code || 'host_error'
    err.status = res.status
    throw err
  }
  return data
}

// AI persona drafting: only explicit user clicks call these helpers. Status is
// a cheap GET that reports availability and the live default model; draft
// returns structured suggestions and never saves an employee.
async function hostGetPersonaAiStatus(signal) {
  const controller = new AbortController()
  let timedOut = false
  const onAbort = () => { try { controller.abort() } catch (e) { /* ignore */ } }
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  const timer = window.setTimeout(() => { timedOut = true; try { controller.abort() } catch (e) { /* ignore */ } }, 6000)
  try {
    const res = await window.fetch(`${CREW_API_BASE}/ai/persona-draft`, {
      method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
    })
    let data = null
    try { data = await res.json() } catch (e) { /* non-JSON */ }
    if (!res.ok || !data || data.ok !== true) {
      const info = (data && data.error) || {}
      return { available: false, reason: info.message || `AI 服务返回异常（HTTP ${res.status}）`, model: null }
    }
    return { available: Boolean(data.available), reason: String(data.reason || ''), model: data.model || null }
  } catch (e) {
    if (signal && signal.aborted) return { available: false, reason: '已取消', model: null, aborted: true }
    return { available: false, reason: timedOut ? 'AI 服务响应超时' : '无法连接 AI 服务，请确认 Crew Host 正在运行', model: null }
  } finally {
    window.clearTimeout(timer)
    if (signal) { try { signal.removeEventListener('abort', onAbort) } catch (e) { /* ignore */ } }
  }
}

async function hostDraftEmployeePersona(context, signal) {
  const controller = new AbortController()
  let timedOut = false
  const onAbort = () => { try { controller.abort() } catch (e) { /* ignore */ } }
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  const timer = window.setTimeout(() => { timedOut = true; try { controller.abort() } catch (e) { /* ignore */ } }, 50000)
  try {
    let res
    try {
      res = await window.fetch(`${CREW_API_BASE}/ai/persona-draft`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ context }),
        signal: controller.signal,
      })
    } catch (e) {
      const err = new Error(signal && signal.aborted ? '已取消 AI 生成' : (timedOut ? 'AI 生成超时，请稍后重试' : '无法连接 AI 服务，请确认 Crew Host 正在运行'))
      err.code = signal && signal.aborted ? 'aborted' : (timedOut ? 'ai_timeout' : 'network_error')
      throw err
    }
    let data = null
    try { data = await res.json() } catch (e) { /* non-JSON */ }
    if (!res.ok || !data || data.ok !== true) {
      const info = (data && data.error) || {}
      const err = new Error(info.message || `AI 生成失败（HTTP ${res.status}）`)
      err.code = info.code || 'ai_failed'
      err.status = res.status
      throw err
    }
    return { draft: data.draft, model: data.model || null }
  } catch (e) {
    if (e && e.code === 'aborted') throw e
    if (signal && signal.aborted) { const err = new Error('已取消 AI 生成'); err.code = 'aborted'; throw err }
    if (timedOut) { const err = new Error('AI 生成超时，请稍后重试'); err.code = 'ai_timeout'; throw err }
    throw e
  } finally {
    window.clearTimeout(timer)
    if (signal) { try { signal.removeEventListener('abort', onAbort) } catch (e) { /* ignore */ } }
  }
}

// ── E2 project knowledge API ────────────────────────────────────────────────
async function hostGetProjects() {
  try {
    const res = await fetchWithTimeout(`${CREW_API_BASE}/projects`, {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
    }, 6000)
    if (!res.ok) return null
    const contentType = res.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) return null
    const data = await res.json()
    if (data && data.ok === true && Array.isArray(data.projects)) return data.projects
    return null
  } catch (e) {
    return null
  }
}

async function hostProjectRequest(pathWithQuery, options) {
  let res
  const timeoutMs = options && Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000
  const fetchOptions = Object.assign({ credentials: 'same-origin', cache: 'no-store' }, options || {})
  delete fetchOptions.timeoutMs
  try {
    res = await fetchWithTimeout(`${CREW_API_BASE}${pathWithQuery}`, fetchOptions, timeoutMs)
  } catch (e) {
    const err = new Error(e && e.name === 'AbortError' ? (options && options.timeoutMs ? '整理文档响应超时，请稍后重试' : '项目知识服务响应超时') : '无法连接 Crew Host 项目知识服务')
    err.code = 'network_error'
    throw err
  }
  let data = null
  try { data = await res.json() } catch (e) { /* non-JSON */ }
  if (!res.ok || !data || !data.ok) {
    const info = (data && data.error) || {}
    const err = new Error(info.message || `项目知识请求失败（HTTP ${res.status}）`)
    err.code = info.code || 'project_error'
    err.status = res.status
    throw err
  }
  return data
}

async function hostGetProject(workspacePath) {
  const q = new URLSearchParams({ path: workspacePath })
  const data = await hostProjectRequest(`/project?${q.toString()}`, { method: 'GET' })
  return data.project
}

async function hostReadProjectFile(workspacePath, file) {
  const q = new URLSearchParams({ path: workspacePath, file })
  return hostProjectRequest(`/project/file?${q.toString()}`, { method: 'GET' })
}

async function hostProjectCommand(command, payload) {
  return hostProjectRequest('/command', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ command, payload: Object.assign({}, payload) }),
  })
}

async function hostPreviewProjectOrganize(workspacePath) {
  const data = await hostProjectRequest('/project/organize', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: workspacePath }),
    timeoutMs: 130000,
  })
  return data.preview
}

async function hostApplyProjectOrganize(workspacePath, previewId) {
  const data = await hostProjectRequest('/project/organize/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path: workspacePath, previewId }),
    timeoutMs: 30000,
  })
  return data
}

// E3: live DSH model catalog + per-employee availability + agent capability flag.
async function hostGetModels() {
  try {
    const res = await fetchWithTimeout(`${CREW_API_BASE}/models`, {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
    }, 8000)
    if (!res.ok) return null
    const contentType = res.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) return null
    const data = await res.json()
    if (data && data.ok === true && data.mode === 'host' && Array.isArray(data.groups)) return data
    return null
  } catch (e) {
    return null
  }
}

// E4: read-only trace of the actual DSH Session behind one employee reply.
async function hostGetSessionTrace(sessionId) {
  try {
    const res = await fetchWithTimeout(`${CREW_API_BASE}/session-trace?sessionId=${encodeURIComponent(sessionId)}`, {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
    }, 12000)
    if (!res.ok) return { error: `HTTP ${res.status}` }
    const data = await res.json()
    if (data && data.ok === true && data.trace) return { trace: data.trace }
    return { error: (data && data.error && data.error.message) || '无法读取该 DSH 会话' }
  } catch (e) {
    return { error: (e && e.message) || '无法读取该 DSH 会话' }
  }
}

// Skills: live DSH skill library + Crew built-in/custom packs.
async function hostGetSkills(cwd = '') {
  try {
    const q = new URLSearchParams()
    if (cwd) q.set('cwd', cwd)
    const suffix = q.toString() ? `?${q.toString()}` : ''
    const res = await fetchWithTimeout(`${CREW_API_BASE}/skills${suffix}`, {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
    }, 10000)
    let data = null
    try { data = await res.json() } catch { /* ignore */ }
    if (data && data.ok === true) return data
    return { ok: false, error: new Error((data && data.error && data.error.message) || `无法读取技能库（HTTP ${res.status}）`) }
  } catch (e) {
    return { ok: false, error: e }
  }
}

async function hostGetSkillDetail(name, cwd = '', source = '') {
  try {
    const q = new URLSearchParams({ name })
    if (cwd) q.set('cwd', cwd)
    if (source) q.set('source', source)
    const res = await fetchWithTimeout(`${CREW_API_BASE}/skill?${q.toString()}`, {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
    }, 12000)
    let data = null
    try { data = await res.json() } catch { /* ignore */ }
    if (data && data.ok === true && data.skill) return data.skill
    return { error: (data && data.error && data.error.message) || `无法读取技能详情（HTTP ${res.status}）` }
  } catch (e) {
    return { error: (e && e.message) || '无法读取技能详情' }
  }
}
