// E8: one-click reset for an ISOLATED development DSH_HOME under <repo>/.dev.
// It refuses any path outside .dev, never follows symlinks/junctions, and keeps
// profiles/, .credentials.yaml and dsh-crew-backups/ so login/backups survive.
// Usage: node scripts/reset-dev-data.mjs --home .dev/review2-home --yes [--dry-run]
import { existsSync } from 'node:fs'
import { lstat, readdir, realpath, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isLinkOrJunction, pathKey } from './fs-safety.mjs'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const RESETTABLE_DIRS = ['dsh-crew', 'crew-workspaces', 'sessions', 'storages']

function inside(parent, child) {
  const rel = relative(parent, child)
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel)
}
async function assertSafeDevHome(home, repoRoot = REPO_ROOT) {
  if (!home) throw new Error('home_required: 需要 --home <repo>/.dev/<隔离 home>')
  const repoAbs = resolve(repoRoot)
  const devRoot = join(repoAbs, '.dev')
  let devStat
  try { devStat = await lstat(devRoot) } catch { throw new Error('dev_root_missing: 找不到仓库 .dev 目录，拒绝重置') }
  if (devStat.isSymbolicLink() || !devStat.isDirectory() || await isLinkOrJunction(devRoot)) throw new Error('dev_root_invalid: .dev 是符号链接/目录联接或不是目录，拒绝重置')
  const realDev = await realpath(devRoot)
  if (pathKey(realDev) !== pathKey(devRoot)) throw new Error('dev_root_invalid: .dev 的物理路径与仓库内 .dev 不一致，拒绝重置')
  const homeAbs = resolve(home)
  if (pathKey(homeAbs) === pathKey(devRoot) || pathKey(homeAbs) === pathKey(repoAbs)) throw new Error('home_invalid: 不能把仓库根或 .dev 根当作隔离 home 重置')
  if (!inside(devRoot, homeAbs)) throw new Error('home_outside_dev: 仅允许重置仓库 .dev/ 下的隔离开发 home（拒绝日常 DSH_HOME）')
  if (existsSync(homeAbs)) {
    const st = await lstat(homeAbs)
    if (st.isSymbolicLink() || !st.isDirectory() || await isLinkOrJunction(homeAbs)) throw new Error('home_invalid: 隔离 home 是符号链接/目录联接或不是目录')
    const realHome = await realpath(homeAbs)
    if (!inside(realDev, realHome)) throw new Error('home_escape: 隔离 home 的真实路径逃出了仓库 .dev/')
    return { homeAbs, realDev, realHome }
  } else {
    // nearest existing ancestor must still be physically inside .dev
    let parent = dirname(homeAbs)
    while (!existsSync(parent)) {
      const up = dirname(parent)
      if (up === parent) break
      parent = up
    }
    const realParent = await realpath(parent)
    const candidate = join(realParent, relative(parent, homeAbs))
    if (!inside(realDev, candidate)) throw new Error('home_escape: 隔离 home 的真实路径逃出了仓库 .dev/')
    return { homeAbs, realDev, realHome: candidate }
  }
}

export async function resetDevData({ home, dryRun = false, repoRoot = REPO_ROOT } = {}) {
  const { homeAbs, realHome } = await assertSafeDevHome(home, repoRoot)
  const removed = []
  const skipped = []
  if (existsSync(homeAbs)) {
    for (const name of RESETTABLE_DIRS) {
      const target = join(homeAbs, name)
      let st
      try { st = await lstat(target) } catch (err) { if (err && err.code === 'ENOENT') continue; throw err }
      const linkLike = st.isSymbolicLink() || await isLinkOrJunction(target)
      let physicalElsewhere = false
      if (!linkLike && st.isDirectory()) {
        try {
          const realTarget = await realpath(target)
          physicalElsewhere = pathKey(realTarget) !== pathKey(join(realHome, name))
        } catch (err) {
          if (!err || err.code !== 'ENOENT') throw err
          // A directory entry that disappeared during inspection is special/skip.
          physicalElsewhere = true
        }
      }
      if (linkLike || physicalElsewhere || (!st.isDirectory() && !st.isFile())) {
        skipped.push({ path: target, reason: 'symlink_or_special' })
        continue
      }
      if (!dryRun) {
        if (st.isDirectory()) {
          await rm(target, { recursive: true, force: false })
        } else {
          await rm(target, { force: false })
        }
      }
      removed.push(target)
    }
  }
  return { home: homeAbs, dryRun, removed, skipped, kept: ['profiles', '.credentials.yaml', 'dsh-crew-backups'] }
}

function parseArgs(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--home') flags.home = argv[++i]
    else if (argv[i] === '--yes') flags.yes = true
    else if (argv[i] === '--dry-run') flags.dryRun = true
  }
  return flags
}

async function main() {
  const flags = parseArgs(process.argv.slice(2))
  if (!flags.dryRun && !flags.yes) {
    console.error('reset-dev-data: 会删除隔离开发数据，必须显式传 --yes（可先 --dry-run 预览）')
    process.exitCode = 1
    return
  }
  const out = await resetDevData({ home: flags.home, dryRun: flags.dryRun === true })
  if (!out.removed.length) console.log(`无需重置：${out.home} 下没有 Crew/工作区/会话数据（保留 profiles、凭据与备份）`)
  else console.log(`${out.dryRun ? '[dry-run] 将会删除' : '已重置'}：\n${out.removed.map(p => '  - ' + p).join('\n')}\n保留：profiles/、.credentials.yaml、dsh-crew-backups/`)
  if (out.skipped.length) console.log(`跳过（符号链接/特殊文件，不跟随不删除）：\n${out.skipped.map(s => '  - ' + s.path).join('\n')}`)
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch(err => { console.error(String(err && err.message || err)); process.exitCode = 1 })
}
