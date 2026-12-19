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
  try {
    const res = await fetchWithTimeout(`${CREW_API_BASE}/state`, {
      method: 'GET', credentials: 'same-origin', cache: 'no-store',
    }, 6000)
    if (!res.ok) return null
    const contentType = res.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) return null
    const data = await res.json()
    if (data && data.ok === true && data.mode === 'host' && data.state
      && Array.isArray(data.state.employees) && Array.isArray(data.state.rooms)) {
      return data
    }
    return null
  } catch (e) {
    return null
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
