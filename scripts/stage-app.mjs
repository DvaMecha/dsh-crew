// Builds a self-contained staged copy of the plugin under .dev/ so it can be
// linked into a separate DSH test profile without touching the artifacts served
// by the user's running dev instance.
// Usage: node scripts/stage-app.mjs --out-dir .dev/e7-app
//
// R11 safety contract (review-fix v2):
// - The repo .dev root must be a physical directory, never a symlink/junction.
// - A staged directory is replaceable only when ALL of these hold:
//   1. it is a real directory strictly inside the physical .dev root;
//   2. it carries a v2 stage marker AND matches an entry in the external stage
//      registry (.dev/.dsh-crew-stage-registry.json) written by this script;
//   3. its entire tree (files, hashes, directories) still matches the manifest
//      recorded in that registry – any unknown/extra sentinel blocks replacement.
// - A forged two-field marker or a user data directory is therefore never
//   authorized for deletion. Builds go to a fresh temp dir and are swapped in
//   only after success; the old tree is deleted only after it was verified to
//   be our own artifact.
import {
  cpSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const STAGE_MARKER = '.dsh-crew-stage.json'
export const STAGE_REGISTRY = '.dsh-crew-stage-registry.json'
export const STAGE_OWNER_KIND = 'dsh-crew-staged-app'
export const STAGE_SCHEMA_VERSION = 2

function inside(parent, child) {
  const rel = relative(parent, child)
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel)
}

function pathKey(p) {
  let s = resolve(p)
  if (process.platform === 'win32') s = s.toLowerCase()
  return s
}

function samePath(a, b) { return pathKey(a) === pathKey(b) }

function isSymlinkPath(p) {
  try { return lstatSync(p).isSymbolicLink() } catch { return false }
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

// Complete deterministic snapshot of a staged artifact tree: directories and
// files (hash + size). Symlinks or special files are rejected so a forged tree
// can never smuggle deletion targets or hide content behind a link.
export function snapshotTree(dir) {
  const entries = []
  const walk = (absDir, relDir) => {
    let names
    try { names = readdirSync(absDir, { withFileTypes: true }) } catch (err) {
      if (err && err.code === 'ENOENT') return
      throw err
    }
    names.sort((a, b) => a.name.localeCompare(b.name))
    for (const ent of names) {
      const abs = join(absDir, ent.name)
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name
      const st = lstatSync(abs)
      if (st.isSymbolicLink()) throw new Error(`staged artifact contains a symbolic link/junction: ${rel}`)
      if (!st.isDirectory() && !st.isFile()) throw new Error(`staged artifact contains a special file: ${rel}`)
      if (st.isDirectory()) {
        entries.push({ path: rel, type: 'dir' })
        walk(abs, rel)
      } else {
        entries.push({ path: rel, type: 'file', size: st.size, sha256: sha256File(abs) })
      }
    }
  }
  walk(resolve(dir), '')
  return entries
}

function manifestDigest(entries) {
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex')
}

function treeMatchesManifest(dir, expectedEntries) {
  let actual
  try { actual = snapshotTree(dir).filter(e => e.path !== STAGE_MARKER) } catch { return false }
  if (!Array.isArray(expectedEntries) || actual.length !== expectedEntries.length) return false
  for (let i = 0; i < actual.length; i++) {
    const a = actual[i], e = expectedEntries[i]
    if (!e || a.path !== e.path || a.type !== e.type || a.size !== e.size || a.sha256 !== e.sha256) return false
  }
  return manifestDigest(actual) === manifestDigest(expectedEntries)
}

export function isStageOwned(dir) {
  try {
    const data = JSON.parse(readFileSync(join(dir, STAGE_MARKER), 'utf8'))
    return Boolean(data && data.kind === STAGE_OWNER_KIND && data.schemaVersion === STAGE_SCHEMA_VERSION
      && typeof data.installId === 'string' && data.installId.length >= 8
      && typeof data.manifestDigest === 'string' && /^[0-9a-f]{64}$/.test(data.manifestDigest))
  } catch { return false }
}

export function resolveStageTarget(root, outArg = '.dev/stage-app') {
  return resolve(resolve(root), String(outArg || '.dev/stage-app'))
}

function assertPhysicalRoot(root) {
  const rootAbs = resolve(root)
  const devRoot = join(rootAbs, '.dev')
  // R11: .dev must never be a symlink/junction/reparse point. Checking lstat
  // AND physical realpath equality catches both ordinary links and Windows
  // directory junctions before any registry read, build, move or delete.
  if (existsSync(devRoot) || isSymlinkPath(devRoot)) {
    const st = lstatSync(devRoot)
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('stage-app refuses to use a .dev root that is a symbolic link/junction or not a real directory')
    const realDev = realpathSync(devRoot)
    if (!samePath(realDev, devRoot)) throw new Error('stage-app refuses to use a .dev root whose physical path differs from the repository .dev directory')
  }
  return { rootAbs, devRoot }
}

function registryFile(devRoot) { return join(devRoot, STAGE_REGISTRY) }

function readRegistry(devRoot) {
  const file = registryFile(devRoot)
  if (!existsSync(file)) return { version: 1, installs: {} }
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (data && data.version === 1 && data.installs && typeof data.installs === 'object' && !Array.isArray(data.installs)) return data
  } catch { /* fall through */ }
  throw new Error('stage-app registry is malformed; refusing to modify artifacts (remove/inspect .dev/.dsh-crew-stage-registry.json manually)')
}

function writeRegistry(devRoot, registry) {
  const file = registryFile(devRoot)
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, `${JSON.stringify(registry, null, 2)}\n`, 'utf8')
  renameSync(tmp, file)
}

function registryKey(rootAbs, target) {
  return relative(rootAbs, target).replace(/\\/g, '/')
}

// Validate an existing target before build/move/delete. Unowned directories,
// forged markers, modified files and any extra unknown sentinel all refuse.
export function assertExistingStageTargetOwned(root, target) {
  const { rootAbs, devRoot } = assertPhysicalRoot(root)
  const targetAbs = resolve(target)
  if (!inside(devRoot, targetAbs)) throw new Error('stage-app target is outside the .dev root')
  if (!existsSync(targetAbs) && !isSymlinkPath(targetAbs)) return false
  const lst = lstatSync(targetAbs)
  if (lst.isSymbolicLink() || !lst.isDirectory()) throw new Error('stage-app refuses to replace a non-directory or symbolic link')
  const realDev = realpathSync(devRoot)
  const realTarget = realpathSync(targetAbs)
  if (!inside(realDev, realTarget)) throw new Error('stage-app output directory escapes the physical .dev root')
  if (!isStageOwned(targetAbs)) {
    throw new Error(`stage-app refuses to replace unowned directory without a valid v${STAGE_SCHEMA_VERSION} ${STAGE_MARKER}: ${targetAbs}`)
  }
  let marker
  try { marker = JSON.parse(readFileSync(join(targetAbs, STAGE_MARKER), 'utf8')) } catch { marker = null }
  const registry = readRegistry(devRoot)
  const entry = registry.installs[registryKey(rootAbs, targetAbs)]
  if (!entry || entry.kind !== STAGE_OWNER_KIND || entry.installId !== marker.installId || entry.manifestDigest !== marker.manifestDigest || !Array.isArray(entry.manifest)) {
    throw new Error(`stage-app refuses to replace directory without a matching external ownership registry entry: ${targetAbs}`)
  }
  if (manifestDigest(entry.manifest) !== marker.manifestDigest) throw new Error('stage-app registry manifest does not match its recorded digest; refusing to replace')
  if (!treeMatchesManifest(targetAbs, entry.manifest)) {
    throw new Error(`stage-app refuses to replace a staged artifact whose contents changed or contain unknown/extra data: ${targetAbs}`)
  }
  return true
}

export function assertSafeStageTarget(root, outDir) {
  const { rootAbs, devRoot } = assertPhysicalRoot(root)
  const target = resolve(outDir)
  if (samePath(target, rootAbs) || samePath(target, devRoot)) throw new Error('stage-app refuses to use the repo root or the .dev root as its output directory')
  if (!inside(devRoot, target)) throw new Error('stage-app only writes inside a dedicated artifact directory under the gitignored .dev/ directory')
  // Resolve the nearest existing ancestor; its physical path must remain under
  // the physical .dev root (already proven equal to <root>/.dev above).
  let parent = dirname(target)
  while (!existsSync(parent)) {
    const up = dirname(parent)
    if (up === parent) break
    parent = up
  }
  const realDev = existsSync(devRoot) ? realpathSync(devRoot) : devRoot
  const realParent = existsSync(parent) ? realpathSync(parent) : parent
  const realCandidate = join(realParent, relative(parent, target))
  if (!inside(realDev, realCandidate)) throw new Error('stage-app output directory escapes the physical .dev/ root')
  assertExistingStageTargetOwned(rootAbs, target)
  return target
}

// Low-level publish used by stageApp/tests. tempDir must already contain the v2
// marker, and callers pass the manifest/installId created by stageApp. Existing
// target is verified against the external registry & exact manifest before any
// move; backup deletion only happens for that verified owned artifact.
export function publishStagedDir({ root, outDir, tempDir, manifest, installId }) {
  const { rootAbs, devRoot } = assertPhysicalRoot(root)
  const target = assertSafeStageTarget(rootAbs, outDir)
  const temp = resolve(tempDir)
  if (!inside(devRoot, temp) || !inside(realpathSync(devRoot), realpathSync(temp))) throw new Error('staged temp directory must live physically under .dev/')
  if (samePath(target, temp)) throw new Error('staged temp directory and output directory must differ')
  if (!isStageOwned(temp)) throw new Error('staged temp directory is missing the v2 stage ownership marker')
  const actualPayload = snapshotTree(temp).filter(e => e.path !== STAGE_MARKER)
  if (!Array.isArray(manifest) || manifestDigest(manifest) !== manifestDigest(actualPayload)) throw new Error('staged temp directory does not match the declared manifest')
  const marker = JSON.parse(readFileSync(join(temp, STAGE_MARKER), 'utf8'))
  if (!marker || marker.installId !== installId || marker.manifestDigest !== manifestDigest(manifest)) throw new Error('staged temp marker does not match installId/manifest')
  const existed = existsSync(target)
  const key = registryKey(rootAbs, target)
  let backup = null
  if (existed) {
    assertExistingStageTargetOwned(rootAbs, target)
    backup = join(dirname(target), `.stage-backup-${basename(target)}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
    renameSync(target, backup)
  }
  try {
    renameSync(temp, target)
  } catch (err) {
    if (backup) { try { renameSync(backup, target) } catch { /* best effort restore */ } }
    throw new Error(`failed to activate staged app${backup ? ` (previous artifact at ${backup})` : ''}: ${err && err.message || err}`)
  }
  // Record the new ownership receipt outside the artifact tree. If this fails
  // the new tree is live but unregistered; it will not be auto-replaced later.
  try {
    const registry = readRegistry(devRoot)
    registry.installs[key] = { kind: STAGE_OWNER_KIND, target: key, installId, manifestDigest: marker.manifestDigest, manifest, createdAt: new Date().toISOString() }
    writeRegistry(devRoot, registry)
  } catch (err) {
    throw new Error(`staged app is live but its ownership registry could not be updated: ${err && err.message || err}`)
  }
  let backupRemoved = false
  if (backup) {
    // We verified before moving that this backup is our own unmodified staged
    // tree; unknown sentinels would have blocked the whole operation above.
    try { rmSync(backup, { recursive: true, force: true }); backupRemoved = true } catch (err) {
      throw new Error(`staged app is live, but old verified backup could not be removed: ${backup} (${err && err.message || err})`)
    }
  }
  return { replaced: existed, outDir: target, backupRemoved: backup ? backupRemoved : null }
}

function defaultBuild(root, outDir) {
  return spawnSync(process.execPath, [join(root, 'scripts', 'build.mjs'), '--out-dir', join(outDir, 'lib')], { cwd: root, stdio: 'inherit' })
}

export function stageApp({ root = repoRoot, outArg = '.dev/stage-app', build = defaultBuild, log = console.log } = {}) {
  const rootAbs = resolve(root)
  const outDir = resolveStageTarget(rootAbs, outArg)
  // Validate physical root/.dev and existing target BEFORE creating temp/build.
  const { devRoot } = assertPhysicalRoot(rootAbs)
  if (!existsSync(devRoot)) mkdirSync(devRoot, { recursive: false })
  const afterMkdir = assertPhysicalRoot(rootAbs)
  if (!samePath(afterMkdir.devRoot, devRoot)) throw new Error('stage-app .dev root changed unexpectedly')
  assertSafeStageTarget(rootAbs, outDir)
  const tempDir = mkdtempSync(join(devRoot, '.stage-tmp-'))
  try {
    for (const file of ['package.json', 'cordis.patch.yml', 'README.md']) {
      copyFileSync(join(rootAbs, file), join(tempDir, file))
    }
    for (const dir of ['locale', 'assets', 'docs', 'fixtures']) {
      if (existsSync(join(rootAbs, dir))) cpSync(join(rootAbs, dir), join(tempDir, dir), { recursive: true })
    }
    const r = build(rootAbs, tempDir)
    if (!r || r.status !== 0) throw new Error(`build failed (status ${r && r.status})`)
    // Manifest + marker are written after the build succeeds, excluding the
    // marker file itself so the manifest describes the actual artifact payload.
    const payloadEntries = snapshotTree(tempDir).filter(e => e.path !== STAGE_MARKER)
    const installId = randomUUID()
    const digest = manifestDigest(payloadEntries)
    writeFileSync(join(tempDir, STAGE_MARKER), `${JSON.stringify({ kind: STAGE_OWNER_KIND, schemaVersion: STAGE_SCHEMA_VERSION, installId, manifestDigest: digest, createdAt: new Date().toISOString() }, null, 2)}\n`, 'utf8')
    publishStagedDir({ root: rootAbs, outDir, tempDir, manifest: payloadEntries, installId })
    log(`staged dsh-crew app at ${outDir}`)
    return outDir
  } catch (err) {
    if (existsSync(tempDir)) {
      try { rmSync(tempDir, { recursive: true, force: true }) } catch { /* temp dir cleanup is best effort; never touch outDir here */ }
    }
    throw err
  }
}

function main() {
  const argv = process.argv.slice(2)
  let outArg = '.dev/stage-app'
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out-dir' && argv[i + 1]) outArg = argv[++i]
  }
  stageApp({ outArg })
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try { main() } catch (err) { console.error(`stage-app failed: ${err && err.message ? err.message : err}`); process.exitCode = 1 }
}
