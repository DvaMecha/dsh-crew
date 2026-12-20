// Regression tests for review batch 4 Host contract: R09 explicit execution
// declaration on /state and message.send responses (one reply source).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CrewStore } from '../src/host/store.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { createApiHandler } from '../src/host/index.js'

async function call(handler, { method = 'GET', url = '/dsh-crew/api/state', body = null } = {}) {
  const raw = body === null ? '' : JSON.stringify(body)
  const req = Readable.from(raw ? [Buffer.from(raw, 'utf8')] : [])
  req.method = method; req.url = url
  req.headers = { host: '127.0.0.1:12345', 'content-type': 'application/json' }
  const res = {
    status: 0, body: '', writableEnded: false,
    setHeader() {}, writeHead(status) { this.status = status }, end(text) { this.body = text || ''; this.writableEnded = true }, destroy() { this.writableEnded = true },
  }
  await handler(req, res)
  let json = null
  try { json = JSON.parse(res.body) } catch { /* ignore */ }
  return { status: res.status, json }
}

test('R09 Host explicitly declares real vs store-only execution on /state and message.send', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-r09-'))
  const store = new CrewStore({ file: join(dir, 'state.json'), createSeed: createSeedState })
  // Store-only Host: explicit scripted fallback, never inferred from /models.
  const storeOnly = createApiHandler(store, { logger: { warn() {} } })
  let out = await call(storeOnly)
  assert.equal(out.status, 200)
  assert.deepEqual(out.json.execution, { mode: 'store-only', realAgents: false, scriptedReplies: true, declaredBy: 'host' })
  // With orchestrator: explicit real execution. /models failure is irrelevant here.
  const calls = []
  const orchestrator = {
    async availableEmployeeIds() { return [] },
    async handleUserMessage(roomId, text, result) { calls.push({ roomId, text, result }) },
    activeTurns() { return [] }, pendingRequests() { return [] },
  }
  const handler = createApiHandler(store, { logger: { warn() {} }, orchestrator })
  out = await call(handler)
  assert.equal(out.status, 200)
  assert.deepEqual(out.json.execution, { mode: 'agents', realAgents: true, scriptedReplies: false, declaredBy: 'host' })
  out = await call(handler, { method: 'POST', url: '/dsh-crew/api/command', body: { command: 'message.send', payload: { roomId: 'room-general', text: '测试执行来源' } } })
  assert.equal(out.status, 200, JSON.stringify(out.json))
  assert.deepEqual(out.json.execution, { mode: 'agents', realAgents: true, scriptedReplies: false, declaredBy: 'host' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].text, '测试执行来源')
})
