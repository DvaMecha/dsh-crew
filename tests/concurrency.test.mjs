import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { CrewStore, acquireStateFileLock, stateFileLockPath } from '../src/host/store.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'

const root = join(process.cwd())
const storeUrl = pathToFileURL(join(root, 'src', 'host', 'store.js')).href
const seedUrl = pathToFileURL(join(root, 'tests', 'support', 'test-seed.mjs')).href

function runWorker(file, label, count) {
  const code = [
    `import { CrewStore } from ${JSON.stringify(storeUrl)};`,
    `import { createTestSeedState as createSeedState } from ${JSON.stringify(seedUrl)};`,
    `const store = new CrewStore({ file: process.argv[1], createSeed: createSeedState });`,
    `const label = process.argv[2]; const count = Number(process.argv[3]); const revs = [];`,
    `for (let i = 1; i <= count; i++) { const out = await store.command('message.system.add', { roomId: 'room-general', content: label + '-' + i }); revs.push(out.rev); }`,
    `process.stdout.write(JSON.stringify({ revs }));`,
  ].join('\n')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, file, label, String(count)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''; let err = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    child.on('error', reject)
    child.on('close', code => code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`worker ${label} exited ${code}: ${err || out}`)))
  })
}

test('two independent processes writing the same state.json preserve every command (cross-process serialization)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-crew-concurrency-'))
  try {
    const file = join(dir, 'state.json')
    const initial = new CrewStore({ file, createSeed: createSeedState })
    const startRev = (await initial.snapshot()).rev
    const perProcess = 12
    const [a, b] = await Promise.all([runWorker(file, 'A', perProcess), runWorker(file, 'B', perProcess)])
    const final = await new CrewStore({ file, createSeed: createSeedState }).snapshot()
    const actual = final.state.messages.filter(m => m.type === 'system' && /^[AB]-\d+$/.test(m.content)).map(m => m.content).sort()
    const expected = []
    for (const label of ['A', 'B']) for (let i = 1; i <= perProcess; i++) expected.push(`${label}-${i}`)
    expected.sort()
    assert.deepEqual(actual, expected, 'every concurrent command appears in final state (no lost update)')
    assert.equal(final.rev, startRev + 2 * perProcess, 'rev advances once per committed command')
    const revs = [...a.revs, ...b.revs]
    assert.equal(new Set(revs).size, 2 * perProcess, 'each concurrent command got a distinct rev')
    assert.equal(new Set(final.state.messages.map(m => m.id)).size, final.state.messages.length, 'message ids stay unique')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// End-to-end variant: two real HTTP Host processes (separate Node PIDs), each
// serving the Crew API over its own state file handle, receive concurrent commands.
function startHttpHost(file) {
  const hostUrl = pathToFileURL(join(root, 'src', 'host', 'index.js')).href
  const code = [
    `import http from 'node:http';`,
    `import { CrewStore } from ${JSON.stringify(storeUrl)};`,
    `import { createApiHandler } from ${JSON.stringify(hostUrl)};`,
    `import { createTestSeedState as createSeedState } from ${JSON.stringify(seedUrl)};`,
    `const store = new CrewStore({ file: process.argv[1], createSeed: createSeedState });`,
    `const handler = createApiHandler(store, { logger: { warn() {} } });`,
    `const server = http.createServer((req, res) => { Promise.resolve(handler(req, res)).catch(err => { if (!res.headersSent) { res.statusCode = 500; res.setHeader('content-type', 'application/json'); } res.end(JSON.stringify({ ok: false, error: { code: 'test_host_error', message: String(err && err.message || err) } })); }); });`,
    `server.listen(0, '127.0.0.1', () => { process.stdout.write('PORT ' + server.address().port + '\\n'); });`,
    `process.on('SIGTERM', () => server.close(() => process.exit(0)));`,
    `process.on('message', () => server.close(() => process.exit(0)));`,
  ].join('\n')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, file], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''; let err = ''
    const timer = setTimeout(() => { child.kill(); reject(new Error('HTTP host did not start: ' + err + out)) }, 8000)
    child.stdout.on('data', d => {
      out += d
      const match = /PORT (\d+)/.exec(out)
      if (match) { clearTimeout(timer); resolve({ child, port: Number(match[1]), pid: child.pid }) }
    })
    child.stderr.on('data', d => { err += d })
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('close', code => { if (!/PORT \d+/.test(out)) { clearTimeout(timer); reject(new Error('HTTP host exited ' + code + ': ' + err)) } })
  })
}

test('two independent HTTP Host processes preserve all concurrent API commands and expose unique revs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-crew-http-concurrency-'))
  const children = []
  try {
    const file = join(dir, 'state.json')
    const initial = new CrewStore({ file, createSeed: createSeedState })
    const startRev = (await initial.snapshot()).rev
    const hosts = await Promise.all([startHttpHost(file), startHttpHost(file)])
    hosts.forEach(h => children.push(h.child))
    assert.notEqual(hosts[0].pid, hosts[1].pid, 'two distinct OS processes')
    const perHost = 8
    const calls = []
    for (let i = 0; i < hosts.length; i++) {
      for (let n = 1; n <= perHost; n++) {
        const label = `H${i + 1}-${n}`
        calls.push(fetch(`http://127.0.0.1:${hosts[i].port}/dsh-crew/api/command`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ command: 'message.system.add', payload: { roomId: 'room-general', content: label } }),
        }).then(async res => ({ label, status: res.status, json: await res.json() })))
      }
    }
    const results = await Promise.all(calls)
    for (const r of results) assert.equal(r.status, 200, `${r.label}: ${JSON.stringify(r.json)}`)
    const revs = results.map(r => r.json.rev)
    assert.equal(new Set(revs).size, 2 * perHost, 'every API command received a distinct rev')
    const final = await initial.snapshot()
    assert.equal(final.rev, startRev + 2 * perHost, 'existing Host snapshot refreshes to the latest committed rev')
    const contents = new Set(final.state.messages.filter(m => m.type === 'system').map(m => m.content))
    for (let i = 1; i <= hosts.length; i++) for (let n = 1; n <= perHost; n++) assert.ok(contents.has(`H${i}-${n}`), `missing H${i}-${n}`)
    console.log('TWO HTTP HOSTS VERIFIED', JSON.stringify({ processes: hosts.map(h => h.pid), startRev, finalRev: final.rev, commands: results.length }))
  } finally {
    for (const child of children) { try { child.kill() } catch { /* ignore */ } }
    await new Promise(resolveDone => setTimeout(resolveDone, 200))
    await rm(dir, { recursive: true, force: true })
  }
})

test('slow write keeps lock ownership past the old 15s TTL; waiter cannot steal and both commits survive', { timeout: 45000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-crew-slow-write-'))
  let child = null
  try {
    const file = join(dir, 'state.json')
    const initial = new CrewStore({ file, createSeed: createSeedState })
    const startRev = (await initial.snapshot()).rev
    const holderCode = [
      `import { readFile, writeFile, rename } from 'node:fs/promises';`,
      `import { withStateFileLock } from ${JSON.stringify(storeUrl)};`,
      `const file = process.argv[1]; const sleepMs = 15800;`,
      `const state = JSON.parse(await readFile(file, 'utf8'));`,
      `const nextRev = (Number(state._rev) || 1) + 1;`,
      `state._rev = nextRev; state.messages.push({ id: 'slow-holder-sys', roomId: 'room-general', type: 'system', content: 'SLOW-HOLDER', time: Date.now(), minRank: 0 });`,
      `let acquiredAt = 0; let releasedAt = 0;`,
      `await withStateFileLock(file, async () => {`,
      `  acquiredAt = Date.now(); process.stdout.write('LOCKED\\n');`,
      `  await new Promise(r => setTimeout(r, sleepMs));`,
      `  const tmp = file + '.slow-holder.tmp'; await writeFile(tmp, JSON.stringify(state, null, 2) + '\\n', 'utf8'); await rename(tmp, file);`,
      `  releasedAt = Date.now();`,
      `});`,
      `process.stdout.write(JSON.stringify({ acquiredAt, releasedAt }) + '\\n');`,
    ].join('\n')
    child = spawn(process.execPath, ['--input-type=module', '-e', holderCode, file], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''; let err = ''
    let resolveLocked
    const locked = new Promise(resolve => { resolveLocked = resolve })
    const closed = new Promise((resolve, reject) => {
      child.on('error', reject)
      child.on('close', code => code === 0 ? resolve() : reject(new Error(`slow holder exited ${code}: ${err || out}`)))
    })
    closed.catch(() => {})
    child.stdout.on('data', d => { out += d; if (out.includes('LOCKED') && resolveLocked) { resolveLocked(); resolveLocked = null } })
    child.stderr.on('data', d => { err += d })
    await locked
    const waiter = new CrewStore({ file, createSeed: createSeedState })
    const waitStart = Date.now()
    await waiter.command('message.system.add', { roomId: 'room-general', content: 'SLOW-WAITER' })
    const waitEnd = Date.now()
    await closed
    const holder = JSON.parse(out.trim().split('\n').pop())
    assert.ok(holder.releasedAt - holder.acquiredAt >= 15000, 'holder intentionally held the lock longer than the old 15s expiry')
    assert.ok(waitEnd >= holder.releasedAt, `waiter entered only after holder released (waitEnd=${waitEnd}, releasedAt=${holder.releasedAt})`)
    assert.ok(waitEnd - waitStart >= 15000, 'waiter waited for the slow live owner instead of stealing its lock at 15s')
    const final = await waiter.snapshot()
    const contents = final.state.messages.filter(m => m.type === 'system').map(m => m.content)
    assert.ok(contents.includes('SLOW-HOLDER'), 'slow holder commit preserved')
    assert.ok(contents.includes('SLOW-WAITER'), 'waiter commit preserved (not overwritten by resuming holder)')
    assert.equal(final.rev, startRev + 2, 'both commits advanced rev exactly once each')
  } finally {
    if (child && child.exitCode === null) { try { child.kill() } catch { /* ignore */ } }
    await rm(dir, { recursive: true, force: true })
  }
})

test('token-checked release never deletes a lock owned by a different holder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-crew-lock-token-'))
  const file = join(dir, 'state.json')
  const lockPath = stateFileLockPath(file)
  try {
    const releaseFirst = await acquireStateFileLock(file)
    await writeFile(lockPath, JSON.stringify({ pid: process.pid, token: 'newer-holder-token', createdAt: Date.now(), file }), 'utf8')
    await releaseFirst()
    assert.equal(JSON.parse(await readFile(lockPath, 'utf8')).token, 'newer-holder-token', 'old holder must not unlink a newer owner lock')
    await rm(lockPath, { force: true })
    const releaseOwn = await acquireStateFileLock(file)
    await releaseOwn()
    await assert.rejects(() => readFile(lockPath, 'utf8'), err => err && err.code === 'ENOENT', 'owner release removes its own lock')
  } finally {
    try { await rm(lockPath, { force: true }) } catch { /* ignore */ }
    await rm(dir, { recursive: true, force: true })
  }
})
