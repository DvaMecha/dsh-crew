// E8: backup / verify / restore / status for a Crew data directory.
// No archive dependency: a backup is a directory with an exact SHA-256 manifest.
// Usage:
//   node scripts/data-backup.mjs backup --home <DSH_HOME> [--out <parentDir>] [--label <name>]
//   node scripts/data-backup.mjs list --home <DSH_HOME>
//   node scripts/data-backup.mjs verify <backupDir>
//   node scripts/data-backup.mjs restore <backupDir> --home <DSH_HOME> --yes
//   node scripts/data-backup.mjs status --home <DSH_HOME>
import {
  copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile, access,
} from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isLinkOrJunction, pathKey } from './fs-safety.mjs'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const BACKUP_KIND = 'dsh-crew-backup'
export const BACKUP_SCHEMA_VERSION = 1
export const MANIFEST_FILE = 'manifest.json'

function sha256(buf) { return createHash('sha256').update(buf).digest('hex') }
function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
}
function posixRel(root, file) { return relative(root, file).split(sep).join('/') }

// Resolve the physical location of a (possibly not-yet-created) path: resolve
// the deepest existing ancestor through realpath, then append missing tail
// segments. This catches symlinks / junctions / `..` pointing into the source.
async function resolvePhysicalPath(target) {
  let abs = resolve(target)
  const tail = []
  while (true) {
    try {
      const real = await realpath(abs)
      return tail.length ? join(real, ...tail.reverse()) : real
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err
      const parent = dirname(abs)
      if (parent === abs) return resolve(target)
      tail.push(basename(abs))
      abs = parent
    }
  }
}

function isSameOrInside(child, parent) {
  const canon = p => { let s = resolve(p); if (process.platform === 'win32') s = s.toLowerCase(); return s }
  const c = canon(child)
  const p = canon(parent)
  if (c === p) return true
  const prefix = p.endsWith(sep) ? p : `${p}${sep}`
  return c.startsWith(prefix)
}

async function readPackageVersion() {
  try { return JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8')).version || 'unknown' } catch { return 'unknown' }
}

async function assertRealDir(path, code, message) {
  let st
  try { st = await lstat(path) } catch (err) { if (err && err.code === 'ENOENT') throw new Error(`${code}: ${message}（${path}）`) ; throw err }
  if (st.isSymbolicLink() || !st.isDirectory() || await isLinkOrJunction(path)) throw new Error(`${code}: ${message}（${path}）`)
  return realpath(path)
}

async function walkRegularFiles(root) {
  const files = []
  const rootReal = await realpath(root)
  const walk = async (dir, dirReal) => {
    const entries = await readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const ent of entries) {
      const abs = join(dir, ent.name)
      // Junction/symlink detection: lstat flag + readlink probe + realpath
      // comparison for directories (catches reparse points on runtimes where
      // lstat does not flag junctions as symbolic links).
      if (await isLinkOrJunction(abs)) throw new Error(`backup_source_symlink: 不备份符号链接/目录联接（${abs}）`)
      const st = await lstat(abs)
      if (st.isSymbolicLink()) throw new Error(`backup_source_symlink: 不备份符号链接/目录联接（${abs}）`)
      if (st.isDirectory()) {
        const realAbs = await realpath(abs)
        if (pathKey(realAbs) !== pathKey(join(dirReal, ent.name))) throw new Error(`backup_source_symlink: 不备份符号链接/目录联接（${abs}）`)
        await walk(abs, realAbs)
      } else if (st.isFile()) files.push(abs)
      else throw new Error(`backup_source_special_file: 不备份特殊文件（${abs}）`)
    }
  }
  await walk(root, rootReal)
  return files
}

async function buildManifest(sourceDir, sourceHome, label) {
  const files = []
  for (const abs of await walkRegularFiles(sourceDir)) {
    const buf = await readFile(abs)
    files.push({ path: posixRel(sourceDir, abs), size: buf.length, sha256: sha256(buf) })
  }
  return {
    kind: BACKUP_KIND,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    appVersion: await readPackageVersion(),
    sourceHome: sourceHome || '',
    label: label || '',
    files,
  }
}

async function copyRegularTree(sourceDir, targetDir, skipNames = new Set()) {
  await mkdir(targetDir, { recursive: true })
  for (const abs of await walkRegularFiles(sourceDir)) {
    const rel = posixRel(sourceDir, abs)
    if (skipNames.has(rel.split('/')[0])) continue
    const dst = join(targetDir, ...rel.split('/'))
    await mkdir(dirname(dst), { recursive: true })
    await copyFile(abs, dst)
  }
}

export async function backupData({ home, outDir, label = '' } = {}) {
  if (!home) throw new Error('home_required: 需要 --home <DSH_HOME> 或环境变量 DSH_HOME')
  const homeAbs = resolve(home)
  const sourceDir = join(homeAbs, 'dsh-crew')
  const sourceReal = await assertRealDir(sourceDir, 'backup_source_missing', '没有可备份的 Crew 数据目录')
  const backupsParent = resolve(outDir || join(homeAbs, 'dsh-crew-backups'))
  // P2: refuse --out pointing at the source dir itself or any descendant BEFORE
  // creating it; otherwise backups would copy older backups recursively.
  const backupsPhysical = await resolvePhysicalPath(backupsParent)
  if (isSameOrInside(backupsPhysical, sourceReal)) {
    throw new Error(`backup_output_inside_source: 备份输出目录不能位于源数据目录本身或其子目录内（输出：${backupsPhysical}；源数据目录：${sourceReal}）；请选择 dsh-crew 数据目录之外的目录`)
  }
  await mkdir(backupsParent, { recursive: true })
  const backupsPhysicalAfter = await realpath(backupsParent)
  if (isSameOrInside(backupsPhysicalAfter, sourceReal)) {
    throw new Error(`backup_output_inside_source: 备份输出目录不能位于源数据目录本身或其子目录内（输出：${backupsPhysicalAfter}；源数据目录：${sourceReal}）；请选择 dsh-crew 数据目录之外的目录`)
  }
  const safeLabel = String(label || '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  const baseName = `${stamp()}${safeLabel ? `-${safeLabel}` : ''}`
  let temp = null
  try {
    // P1: atomically create a private staging directory with mkdtemp. A
    // concurrent backup in the same process/second gets a different suffix,
    // and cleanup below only ever removes this invocation's own temp dir.
    temp = await mkdtemp(join(backupsParent, `${baseName}.tmp-`))
    await copyRegularTree(sourceReal, temp)
    const manifest = await buildManifest(temp, homeAbs, label)
    await writeFile(join(temp, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    // Publish without clobbering a concurrent backup that won the same
    // timestamp/label name: a non-empty directory target cannot be replaced by
    // rename; retry with -2/-3... while keeping our own staging dir intact.
    let target = join(backupsParent, baseName)
    for (let n = 2; ; n++) {
      try {
        await rename(temp, target)
        temp = null
        break
      } catch (err) {
        let targetExists = false
        try { await lstat(target); targetExists = true } catch (statErr) { if (!statErr || statErr.code !== 'ENOENT') throw statErr }
        if (!targetExists) throw err
        target = join(backupsParent, `${baseName}-${n}`)
      }
    }
    return { backupDir: target, manifest, fileCount: manifest.files.length, totalBytes: manifest.files.reduce((n, f) => n + f.size, 0) }
  } catch (err) {
    if (temp) { try { await rm(temp, { recursive: true, force: true }) } catch { /* best effort cleanup of own temp */ } }
    throw err
  }
}

export async function verifyBackup(backupDir) {
  if (!backupDir) throw new Error('backup_required: 需要备份目录参数')
  const dir = resolve(backupDir)
  await assertRealDir(dir, 'backup_not_found', '备份目录不存在或不是真实目录')
  let manifest
  try { manifest = JSON.parse(await readFile(join(dir, MANIFEST_FILE), 'utf8')) } catch (err) {
    throw new Error(`backup_manifest_invalid: 无法读取备份清单（${err && err.message || err}）`)
  }
  if (!manifest || manifest.kind !== BACKUP_KIND || manifest.schemaVersion !== BACKUP_SCHEMA_VERSION || !Array.isArray(manifest.files)) {
    throw new Error('backup_manifest_invalid: 备份清单格式/版本不受支持')
  }
  const listed = new Set()
  let totalBytes = 0
  for (const entry of manifest.files) {
    if (!entry || typeof entry.path !== 'string' || !entry.path || entry.path.includes('..') || entry.path.startsWith('/') || entry.path.split('/').some(p => p === '.' || p === '..' || p === '') || entry.path === MANIFEST_FILE) {
      throw new Error(`backup_manifest_invalid: 非法文件路径 ${String(entry && entry.path)}`)
    }
    if (listed.has(entry.path)) throw new Error(`backup_manifest_invalid: 清单路径重复 ${entry.path}`)
    listed.add(entry.path)
    const abs = join(dir, ...entry.path.split('/'))
    const relCheck = posixRel(dir, abs)
    if (relCheck !== entry.path) throw new Error(`backup_manifest_invalid: 路径越界 ${entry.path}`)
    let st
    try { st = await lstat(abs) } catch (err) { throw new Error(`backup_file_missing: 备份缺少文件 ${entry.path}`) }
    if (st.isSymbolicLink() || !st.isFile() || await isLinkOrJunction(abs)) throw new Error(`backup_file_invalid: 备份条目不是普通文件 ${entry.path}`)
    if (st.size !== entry.size) throw new Error(`backup_file_corrupt: 备份文件大小不匹配 ${entry.path}`)
    const actual = sha256(await readFile(abs))
    if (actual !== entry.sha256) throw new Error(`backup_file_corrupt: 备份文件校验和不匹配 ${entry.path}`)
    totalBytes += st.size
  }
  const actualFiles = (await walkRegularFiles(dir)).map(f => posixRel(dir, f)).filter(p => p !== MANIFEST_FILE)
  const extras = actualFiles.filter(p => !listed.has(p))
  if (extras.length) throw new Error(`backup_unexpected_file: 备份目录包含清单外的文件 ${extras[0]}`)
  if (actualFiles.length !== listed.size) throw new Error('backup_manifest_invalid: 备份文件数量与清单不一致')
  return { ok: true, backupDir: dir, manifest, fileCount: manifest.files.length, totalBytes }
}

export async function listBackups({ home } = {}) {
  if (!home) throw new Error('home_required: 需要 --home <DSH_HOME>')
  const parent = join(resolve(home), 'dsh-crew-backups')
  if (!existsSync(parent)) return []
  const out = []
  for (const ent of await readdir(parent, { withFileTypes: true })) {
    if (!ent.isDirectory() || ent.name.endsWith('.tmp') || ent.name.includes('.tmp-')) continue
    const dir = join(parent, ent.name)
    try {
      const info = await verifyBackup(dir)
      out.push({ backupDir: dir, createdAt: info.manifest.createdAt, appVersion: info.manifest.appVersion, label: info.manifest.label || '', fileCount: info.fileCount, totalBytes: info.totalBytes })
    } catch (err) {
      out.push({ backupDir: dir, error: String(err && err.message || err) })
    }
  }
  out.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || a.backupDir.localeCompare(b.backupDir))
  return out
}

export async function restoreBackup(backupDir, { home, yes = false } = {}) {
  if (!yes) throw new Error('restore_requires_yes: 恢复会替换当前数据目录，必须显式传 --yes；请先停止 Crew Host/DSH 实例')
  if (!home) throw new Error('home_required: 需要 --home <DSH_HOME>')
  const verified = await verifyBackup(backupDir)
  const homeAbs = resolve(home)
  let homeSt
  try { homeSt = await stat(homeAbs) } catch { throw new Error(`home_missing: 目标 DSH_HOME 不存在（${homeAbs}）`) }
  if (!homeSt.isDirectory()) throw new Error('home_invalid: 目标 DSH_HOME 不是目录')
  const homeReal = await realpath(homeAbs)
  const target = join(homeReal, 'dsh-crew')
  let targetExists = false
  try {
    const st = await lstat(target)
    if (st.isSymbolicLink() || !st.isDirectory() || await isLinkOrJunction(target)) throw new Error('restore_target_invalid: 现有 dsh-crew 数据目录不是真实目录，拒绝覆盖')
    const realTarget = await realpath(target)
    if (pathKey(realTarget) !== pathKey(join(homeReal, 'dsh-crew'))) throw new Error('restore_target_invalid: 现有 dsh-crew 数据目录实际指向其他位置，拒绝覆盖')
    targetExists = true
  } catch (err) {
    if (!(err && err.code === 'ENOENT')) throw err
  }
  const ts = stamp()
  const temp = join(homeReal, `.dsh-crew-restore-${ts}-${process.pid}`)
  const previous = join(homeReal, `dsh-crew.pre-restore-${ts}-${process.pid}`)
  await mkdir(temp, { recursive: false })
  try {
    const backupReal = verified.backupDir
    for (const entry of verified.manifest.files) {
      const from = join(backupReal, ...entry.path.split('/'))
      const to = join(temp, ...entry.path.split('/'))
      await mkdir(dirname(to), { recursive: true })
      await copyFile(from, to)
    }
    if (targetExists) await rename(target, previous)
    try {
      await rename(temp, target)
    } catch (err) {
      if (targetExists) { try { await rename(previous, target) } catch { /* previous remains */ } }
      throw err
    }
    return { restored: true, backupDir: verified.backupDir, target, previousBackup: targetExists ? previous : null, fileCount: verified.fileCount, totalBytes: verified.totalBytes }
  } catch (err) {
    try { if (existsSync(temp)) await rm(temp, { recursive: true, force: true }) } catch { /* best effort */ }
    throw err
  }
}

export async function dataStatus({ home } = {}) {
  if (!home) throw new Error('home_required: 需要 --home <DSH_HOME>')
  const homeAbs = resolve(home)
  const dataDir = join(homeAbs, 'dsh-crew')
  if (!existsSync(dataDir)) return { home: homeAbs, exists: false, dataDir }
  const real = await assertRealDir(dataDir, 'data_dir_invalid', 'Crew 数据目录不是真实目录')
  const files = await walkRegularFiles(real)
  const out = { home: homeAbs, dataDir: real, exists: true, fileCount: files.length, memories: 0, state: null, bindings: null }
  out.memories = files.filter(f => posixRel(real, f).startsWith('memories/')).length
  try {
    const state = JSON.parse(await readFile(join(real, 'state.json'), 'utf8'))
    out.state = {
      version: state.version,
      rev: Number.isFinite(Number(state._rev)) ? Number(state._rev) : null,
      employees: Array.isArray(state.employees) ? state.employees.length : 0,
      rooms: Array.isArray(state.rooms) ? state.rooms.length : 0,
      tasks: Array.isArray(state.tasks) ? state.tasks.length : 0,
    }
  } catch (err) { out.stateError = String(err && err.message || err) }
  try {
    const bindings = JSON.parse(await readFile(join(real, 'agent-bindings.json'), 'utf8'))
    out.bindings = bindings && bindings.bindings && typeof bindings.bindings === 'object' ? Object.keys(bindings.bindings).length : 0
  } catch { /* optional */ }
  return out
}

function parseArgs(argv) {
  const positional = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--home') flags.home = argv[++i]
    else if (argv[i] === '--out') flags.out = argv[++i]
    else if (argv[i] === '--label') flags.label = argv[++i]
    else if (argv[i] === '--yes') flags.yes = true
    else if (argv[i] === '--json') flags.json = true
    else positional.push(argv[i])
  }
  return { positional, flags }
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2))
  const command = positional[0]
  const home = flags.home || process.env.DSH_HOME
  let out
  if (command === 'backup') {
    out = await backupData({ home, outDir: flags.out, label: flags.label || '' })
    if (flags.json) console.log(JSON.stringify(out, null, 2))
    else console.log(`备份成功：${out.backupDir}\n文件 ${out.fileCount} 个，共 ${out.totalBytes} 字节（含 SHA-256 清单 manifest.json）`)
  } else if (command === 'verify') {
    out = await verifyBackup(positional[1])
    if (flags.json) console.log(JSON.stringify({ ok: true, backupDir: out.backupDir, fileCount: out.fileCount, totalBytes: out.totalBytes, createdAt: out.manifest.createdAt, appVersion: out.manifest.appVersion, label: out.manifest.label || '' }, null, 2))
    else console.log(`校验通过：${out.backupDir}\n文件 ${out.fileCount} 个，共 ${out.totalBytes} 字节；SHA-256 与清单全部一致`)
  } else if (command === 'restore') {
    out = await restoreBackup(positional[1], { home, yes: flags.yes === true })
    if (flags.json) console.log(JSON.stringify(out, null, 2))
    else console.log(`恢复成功：${out.backupDir} -> ${out.target}\n${out.previousBackup ? `恢复前的数据已原样保留在：${out.previousBackup}` : '原数据目录不存在，未产生旧备份'}`)
  } else if (command === 'list') {
    const items = await listBackups({ home })
    if (flags.json) console.log(JSON.stringify(items, null, 2))
    else if (!items.length) console.log('（还没有备份）')
    else for (const item of items) console.log(`${item.error ? '✗ ' : '✓ '}${item.backupDir}${item.error ? ' — ' + item.error : ` — ${item.createdAt} · ${item.fileCount} 文件 · ${item.totalBytes} 字节${item.label ? ' · ' + item.label : ''}`}`)
  } else if (command === 'status') {
    out = await dataStatus({ home })
    console.log(JSON.stringify(out, null, 2))
  } else {
    console.error('用法：node scripts/data-backup.mjs <backup|list|verify|restore|status> ...（详见脚本头部注释）')
    process.exitCode = 2
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch(err => {
    console.error(String(err && err.message || err))
    process.exitCode = 1
  })
}
