// dsh-crew Host plugin — E1: persistent domain store exposed over same-origin
// HTTP routes under /dsh-crew/api/*. Optional webServer injection keeps the
// bundle inert in profiles without a Web server; apply() never throws.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CrewStore, defaultDataDir } from './store.js'
import { createSeedState } from './seed.js'
import { CrewError } from './domain.js'

export const name = 'dsh-crew'

const API_PREFIX = '/dsh-crew/api'
const MAX_BODY_BYTES = 4 * 1024 * 1024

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

export function createApiHandler(store, { logger } = {}) {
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

  return async function handler(req, res) {
    try {
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: { code: 'cross_origin', message: '已拒绝跨源请求' } })
      const pathname = new URL(req.url || '/', 'http://localhost').pathname
      if (!store) return sendJson(res, 503, { ok: false, error: { code: 'store_unavailable', message: 'Host 存储尚未初始化' } })

      if (pathname === `${API_PREFIX}/state`) {
        if (req.method !== 'GET') {
          res.setHeader('allow', 'GET')
          return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: '仅支持 GET' } })
        }
        const snap = await store.snapshot()
        return sendJson(res, 200, {
          ok: true, mode: 'host', storage: 'json', rev: snap.rev,
          state: snap.state, ...(snap.warning ? { warning: snap.warning } : {}),
        })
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
        const out = await store.command(command, payload)
        return sendJson(res, 200, { ok: true, mode: 'host', rev: out.rev, state: out.state, result: out.result })
      }

      return sendJson(res, 404, { ok: false, error: { code: 'not_found', message: '未知的 dsh-crew API 路径' } })
    } catch (err) {
      try { fail(res, err) } catch (e2) { report(e2); try { res.destroy() } catch { /* ignore */ } }
    }
  }
}

export function apply(ctx) {
  let store = null
  try {
    const dshHome = process.env.DSH_HOME && String(process.env.DSH_HOME).trim()
      ? String(process.env.DSH_HOME).trim()
      : join(homedir(), '.dsh')
    const dir = defaultDataDir(process.env, dshHome)
    store = new CrewStore({ file: join(dir, 'state.json'), createSeed: createSeedState })
  } catch (err) {
    try { ctx.logger?.warn?.(`[dsh-crew] store setup failed: ${String(err && err.message || err)}`) } catch { /* ignore */ }
    store = null
  }

  try {
    ctx.inject(['webServer'], child => {
      try {
        child.effect(() => {
          const handler = createApiHandler(store, { logger: ctx.logger || child.logger })
          const disposers = []
          try {
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/state`, handler: (req, res) => handler(req, res) }))
            disposers.push(child.webServer.register({ kind: 'exact', path: `${API_PREFIX}/command`, handler: (req, res) => handler(req, res) }))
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
