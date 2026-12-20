// Regression tests for review batch 1 (R01 import-rs dry-run / R11 stage-app ownership safety).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  STAGE_MARKER, STAGE_OWNER_KIND, STAGE_REGISTRY, STAGE_SCHEMA_VERSION, assertSafeStageTarget, isStageOwned, publishStagedDir, snapshotTree, stageApp,
} from '../scripts/stage-app.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(root, 'scripts', 'import-rs.mjs')
const fixture = join(root, 'fixtures', 'rs-legacy-sample')

function runCli(args) {
  return new Promise(resolvePromise => {
    const p = spawn(process.execPath, [script, ...args], { encoding: 'utf8' })
    let stdout = '', stderr = ''
    p.stdout.on('data', d => { stdout += d })
    p.stderr.on('data', d => { stderr += d })
    p.on('close', code => resolvePromise({ code, stdout, stderr }))
  })
}

test('R01 import-rs: --dry-run conflicts are rejected before any file or network side effect', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-r01-'))
  const out = join(dir, 'bundle.json')
  const sentinel = '{"sentinel":"must stay byte-identical"}\n'
  writeFileSync(out, sentinel, 'utf8')
  let requests = 0
  const server = createServer((req, res) => { requests += 1; res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}') })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  try {
    const combined = await runCli(['--input', fixture, '--dry-run', '--out', out, '--api', `http://127.0.0.1:${port}`, '--token', 'fake-token'])
    assert.notEqual(combined.code, 0, 'dry-run conflict must fail')
    assert.match(combined.stderr, /dry-run cannot be combined/)
    assert.equal(readFileSync(out, 'utf8'), sentinel, 'existing output file must be untouched')
    assert.deepEqual(readdirSync(dir), ['bundle.json'], 'no temp/new files may be created')
    assert.equal(requests, 0, 'no HTTP request may be made in dry-run')
    // Pure preview alone: succeeds, prints preview, and creates no files.
    const pure = await runCli(['--input', fixture, '--dry-run'])
    assert.equal(pure.code, 0, pure.stderr)
    assert.match(pure.stdout, /旧同事·样本/)
    assert.deepEqual(readdirSync(dir), ['bundle.json'])
    // --api without a token must fail before writing an explicit --out file.
    const noTokenOut = join(dir, 'no-token.json')
    const noToken = await runCli(['--input', fixture, '--out', noTokenOut, '--api', `http://127.0.0.1:${port}`])
    assert.notEqual(noToken.code, 0)
    assert.match(noToken.stderr, /--api requires --token/)
    assert.equal(existsSync(noTokenOut), false)
    assert.equal(requests, 0)
  } finally {
    await new Promise(r => server.close(r))
  }
  // Explicit --out still works and is the only intentional write path.
  const okOut = join(dir, 'written.json')
  const written = await runCli(['--input', fixture, '--out', okOut])
  assert.equal(written.code, 0, written.stderr)
  const bundle = JSON.parse(readFileSync(okOut, 'utf8'))
  assert.equal(bundle.format, 'ravendell-studio.employees/1')
  assert.equal(bundle.employees.length, 1)
})

test('R11 stage-app: rejects root/.dev/adjacent-prefix/unowned targets and never touches sentinels', () => {
  const parent = mkdtempSync(join(tmpdir(), 'dsh-crew-r11-'))
  const fakeRoot = join(parent, 'repo')
  const dev = join(fakeRoot, '.dev')
  mkdirSync(dev, { recursive: true })
  const keep = join(dev, 'keep.txt')
  writeFileSync(keep, 'keep-dev', 'utf8')
  const rootSentinel = join(fakeRoot, 'root.txt')
  writeFileSync(rootSentinel, 'keep-root', 'utf8')
  const sibling = join(parent, 'repo-evil')
  mkdirSync(sibling, { recursive: true })
  writeFileSync(join(sibling, 'evil.txt'), 'keep-sibling', 'utf8')
  const unowned = join(dev, 'my-data')
  mkdirSync(unowned, { recursive: true })
  writeFileSync(join(unowned, 'precious.txt'), 'precious', 'utf8')
  assert.throws(() => assertSafeStageTarget(fakeRoot, fakeRoot), /repo root/)
  assert.throws(() => assertSafeStageTarget(fakeRoot, dev), /repo root or the \.dev root/)
  assert.throws(() => assertSafeStageTarget(fakeRoot, sibling), /only writes inside/)
  assert.throws(() => assertSafeStageTarget(fakeRoot, unowned), /unowned directory/)
  let built = false
  assert.throws(() => stageApp({ root: fakeRoot, outArg: '.dev/my-data', build: () => { built = true; return { status: 0 } } }), /unowned directory/)
  assert.equal(built, false, 'build must not run for an unowned target')
  assert.equal(readFileSync(join(unowned, 'precious.txt'), 'utf8'), 'precious')
  assert.equal(readFileSync(keep, 'utf8'), 'keep-dev')
  assert.equal(readFileSync(rootSentinel, 'utf8'), 'keep-root')
  assert.equal(readFileSync(join(sibling, 'evil.txt'), 'utf8'), 'keep-sibling')
  // A directory with a fake/malformed marker is still unowned.
  const fakeMarker = join(dev, 'fake-owned')
  mkdirSync(fakeMarker, { recursive: true })
  writeFileSync(join(fakeMarker, STAGE_MARKER), JSON.stringify({ kind: 'something-else', schemaVersion: 1 }), 'utf8')
  writeFileSync(join(fakeMarker, 'data.txt'), 'fake', 'utf8')
  assert.equal(isStageOwned(fakeMarker), false)
  assert.throws(() => assertSafeStageTarget(fakeRoot, fakeMarker), /unowned directory/)
  assert.equal(readFileSync(join(fakeMarker, 'data.txt'), 'utf8'), 'fake')
  // R11 re-review: the old two-field forged marker ({kind,schemaVersion}) must
  // never authorize replacement; the sentinel and build must stay untouched.
  const forgedOld = join(dev, 'forged-old-marker')
  mkdirSync(forgedOld, { recursive: true })
  writeFileSync(join(forgedOld, 'sentinel.txt'), 'FORGED_OLD_SENTINEL', 'utf8')
  writeFileSync(join(forgedOld, STAGE_MARKER), JSON.stringify({ kind: STAGE_OWNER_KIND, schemaVersion: 1 }), 'utf8')
  assert.equal(isStageOwned(forgedOld), false)
  let forgedBuilt = false
  assert.throws(() => stageApp({ root: fakeRoot, outArg: '.dev/forged-old-marker', build: () => { forgedBuilt = true; return { status: 0 } } }), /unowned directory/)
  assert.equal(forgedBuilt, false)
  assert.equal(readFileSync(join(forgedOld, 'sentinel.txt'), 'utf8'), 'FORGED_OLD_SENTINEL')
  // Even a v2-shaped marker (with plausible fields) is insufficient without a
  // matching external registry entry; no build may run and sentinels survive.
  const forgedV2 = join(dev, 'forged-v2-marker')
  mkdirSync(forgedV2, { recursive: true })
  writeFileSync(join(forgedV2, 'sentinel.txt'), 'FORGED_V2_SENTINEL', 'utf8')
  writeFileSync(join(forgedV2, STAGE_MARKER), JSON.stringify({ kind: STAGE_OWNER_KIND, schemaVersion: STAGE_SCHEMA_VERSION, installId: 'forged-install-id', manifestDigest: 'a'.repeat(64) }), 'utf8')
  assert.equal(isStageOwned(forgedV2), true, 'marker shape alone passes isStageOwned but is not authorization')
  let v2Built = false
  assert.throws(() => stageApp({ root: fakeRoot, outArg: '.dev/forged-v2-marker', build: () => { v2Built = true; return { status: 0 } } }), /external ownership registry/)
  assert.equal(v2Built, false)
  assert.equal(readFileSync(join(forgedV2, 'sentinel.txt'), 'utf8'), 'FORGED_V2_SENTINEL')
  assert.equal(existsSync(join(dev, STAGE_REGISTRY)), false, 'rejected staging must not create a registry')
})

test('R11 stage-app: builds in a fresh temp dir, swaps owned artifacts atomically and cleans backups', () => {
  const parent = mkdtempSync(join(tmpdir(), 'dsh-crew-r11-build-'))
  const fakeRoot = join(parent, 'repo')
  mkdirSync(join(fakeRoot, '.dev'), { recursive: true })
  writeFileSync(join(fakeRoot, 'package.json'), '{"name":"fake"}\n', 'utf8')
  writeFileSync(join(fakeRoot, 'cordis.patch.yml'), 'patch\n', 'utf8')
  writeFileSync(join(fakeRoot, 'README.md'), 'readme\n', 'utf8')
  const devKeep = join(fakeRoot, '.dev', 'keep.txt')
  writeFileSync(devKeep, 'keep', 'utf8')
  const build = (label, fail = false) => (_root, tempDir) => {
    mkdirSync(join(tempDir, 'lib'), { recursive: true })
    writeFileSync(join(tempDir, 'lib', 'marker.txt'), label, 'utf8')
    return { status: fail ? 1 : 0 }
  }
  const outDir = stageApp({ root: fakeRoot, outArg: '.dev/demo-app', build: build('build-1'), log: () => {} })
  assert.equal(outDir, join(fakeRoot, '.dev', 'demo-app'))
  assert.equal(isStageOwned(outDir), true)
  const marker = JSON.parse(readFileSync(join(outDir, STAGE_MARKER), 'utf8'))
  assert.equal(marker.kind, STAGE_OWNER_KIND)
  assert.equal(readFileSync(join(outDir, 'lib', 'marker.txt'), 'utf8'), 'build-1')
  assert.equal(readFileSync(devKeep, 'utf8'), 'keep')
  // Replacing an owned artifact succeeds and removes backup/temp dirs.
  stageApp({ root: fakeRoot, outArg: '.dev/demo-app', build: build('build-2'), log: () => {} })
  assert.equal(readFileSync(join(outDir, 'lib', 'marker.txt'), 'utf8'), 'build-2')
  assert.equal(readFileSync(devKeep, 'utf8'), 'keep')
  let entries = readdirSync(join(fakeRoot, '.dev'))
  assert.ok(!entries.some(n => n.startsWith('.stage-tmp-') || n.startsWith('.stage-backup-')))
  // Failed rebuild keeps previous live artifact and leaves no temp directory.
  assert.throws(() => stageApp({ root: fakeRoot, outArg: '.dev/demo-app', build: build('broken', true), log: () => {} }), /build failed/)
  assert.equal(readFileSync(join(outDir, 'lib', 'marker.txt'), 'utf8'), 'build-2')
  entries = readdirSync(join(fakeRoot, '.dev'))
  assert.ok(!entries.some(n => n.startsWith('.stage-tmp-') || n.startsWith('.stage-backup-')))
  // R11 re-review: adding ANY unknown sentinel inside a previously owned
  // artifact blocks replacement before build/move/delete; sentinel + artifact
  // stay byte-identical.
  const unknownSentinel = join(outDir, 'unknown-sentinel.txt')
  writeFileSync(unknownSentinel, 'DO_NOT_DELETE_ME', 'utf8')
  let dirtyBuild = false
  assert.throws(() => stageApp({ root: fakeRoot, outArg: '.dev/demo-app', build: () => { dirtyBuild = true; return { status: 0 } } }), /unknown\/extra data|contents changed/)
  assert.equal(dirtyBuild, false, 'build must not run when owned directory contents changed')
  assert.equal(readFileSync(unknownSentinel, 'utf8'), 'DO_NOT_DELETE_ME')
  assert.equal(readFileSync(join(outDir, 'lib', 'marker.txt'), 'utf8'), 'build-2')
  entries = readdirSync(join(fakeRoot, '.dev'))
  assert.ok(!entries.some(n => n.startsWith('.stage-tmp-') || n.startsWith('.stage-backup-')))
  // publishStagedDir itself refuses a temp dir without our marker (tested
  // against a separate clean owned target so the dirty-sentinel target above
  // remains untouched).
  const otherOut = stageApp({ root: fakeRoot, outArg: '.dev/other-app', build: build('other-1'), log: () => {} })
  const rogue = join(fakeRoot, '.dev', 'rogue')
  mkdirSync(rogue, { recursive: true })
  writeFileSync(join(rogue, 'x.txt'), 'rogue', 'utf8')
  assert.throws(() => publishStagedDir({ root: fakeRoot, outDir: otherOut, tempDir: rogue }), /missing the v2 stage ownership marker/)
  assert.equal(readFileSync(join(otherOut, 'lib', 'marker.txt'), 'utf8'), 'other-1')
  assert.equal(readFileSync(unknownSentinel, 'utf8'), 'DO_NOT_DELETE_ME')
  assert.equal(readFileSync(join(outDir, 'lib', 'marker.txt'), 'utf8'), 'build-2')
})

test('R11 stage-app: a symlink/junction .dev root is rejected before registry/build/move; external sentinels survive', (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'dsh-crew-r11-junction-'))
  const fakeRoot = join(parent, 'repo')
  mkdirSync(fakeRoot, { recursive: true })
  const external = join(parent, 'external-dev')
  const appDir = join(external, 'user-data')
  mkdirSync(appDir, { recursive: true })
  const sentinel = join(appDir, 'external-sentinel.txt')
  writeFileSync(sentinel, 'EXTERNAL_SENTINEL_MUST_SURVIVE', 'utf8')
  // Even a forged v2 marker + fake external registry entry cannot authorize
  // anything: the physical .dev root check must fire first.
  writeFileSync(join(appDir, STAGE_MARKER), JSON.stringify({ kind: STAGE_OWNER_KIND, schemaVersion: STAGE_SCHEMA_VERSION, installId: 'external-forged', manifestDigest: 'b'.repeat(64) }), 'utf8')
  writeFileSync(join(external, STAGE_REGISTRY), JSON.stringify({ version: 1, installs: {} }), 'utf8')
  let linked = false
  try { symlinkSync(external, join(fakeRoot, '.dev'), 'junction'); linked = true } catch { /* environment may not permit junction creation */ }
  if (!linked) { t.skip('junction creation is not supported in this environment'); return }
  assert.equal(lstatSync(join(fakeRoot, '.dev')).isSymbolicLink(), true)
  let built = false
  const build = () => { built = true; return { status: 0 } }
  assert.throws(() => assertSafeStageTarget(fakeRoot, join(fakeRoot, '.dev', 'user-data')), /\.dev root that is a symbolic link\/junction|physical path differs/)
  assert.throws(() => stageApp({ root: fakeRoot, outArg: '.dev/user-data', build }), /\.dev root that is a symbolic link\/junction|physical path differs/)
  assert.equal(built, false, 'build must not run when .dev is a junction')
  assert.equal(readFileSync(sentinel, 'utf8'), 'EXTERNAL_SENTINEL_MUST_SURVIVE')
  assert.deepEqual(readdirSync(appDir).sort(), [STAGE_MARKER, 'external-sentinel.txt'].sort())
  // Also test a junction target nested inside a legitimate .dev directory.
  const parent2 = mkdtempSync(join(tmpdir(), 'dsh-crew-r11-targetlink-'))
  const root2 = join(parent2, 'repo')
  mkdirSync(join(root2, '.dev'), { recursive: true })
  const outside = join(parent2, 'outside-data')
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(outside, 'outside-sentinel.txt'), 'OUTSIDE_STAYS', 'utf8')
  symlinkSync(outside, join(root2, '.dev', 'linked-target'), 'junction')
  let built2 = false
  assert.throws(() => stageApp({ root: root2, outArg: '.dev/linked-target', build: () => { built2 = true; return { status: 0 } } }), /non-directory or symbolic link|escapes the physical/)
  assert.equal(built2, false)
  assert.equal(readFileSync(join(outside, 'outside-sentinel.txt'), 'utf8'), 'OUTSIDE_STAYS')
})
