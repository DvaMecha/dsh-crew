#!/usr/bin/env node
// E7: convert a copied Ravendell Studio legacy employee snapshot into a
// whitelisted Crew import bundle (and optionally import it into a Crew Host).
//
// Only employee-facing files are read: SOUL.md, MEMORY.md / memories/MEMORY.md,
// a single avatar image, and display metadata from digital-employees.json.
// config.yaml, auth.json, .env, credentials, USER.md, skills and sessions are
// never read. RS system profiles (default, qingque) are skipped by default.
//
// Usage:
//   node scripts/import-rs.mjs --input <copied-rs-dir> --dry-run
//   node scripts/import-rs.mjs --input <copied-rs-dir> --out <bundle.json>
//   node scripts/import-rs.mjs --input <copied-rs-dir> --api http://127.0.0.1:12748 --token <web-token>
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RS_BUNDLE_FORMAT, previewImportPayload, safeAvatarDataUrl } from '../src/host/employee-format.js'

const RS_SYSTEM_PROFILES = new Set(['default', 'qingque'])
const PROFILE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i
const MAX_AVATAR_BYTES = 1_450_000
const AVATAR_FILES = [['avatar.bin', null], ['avatar.jpg', 'image/jpeg'], ['avatar.jpeg', 'image/jpeg'], ['avatar.png', 'image/png'], ['avatar.webp', 'image/webp']]

function usage() {
  return [
    'Usage: node scripts/import-rs.mjs --input <dir> [options]',
    '',
    'Options:',
    '  --input <dir>       Copied RS data snapshot: root/employees/<profile>/{SOUL.md,MEMORY.md,avatar.*},',
    '                      or root/profiles/<profile>/..., or a single profile directory with SOUL.md.',
    '  --out <file>        Write the whitelisted RS bundle JSON (safe to inspect / upload in Crew UI).',
    '  --api <base-url>    Also POST the bundle to a running Crew Host (/dsh-crew/api/command).',
    '  --token <token>     Web token for --api (the ?token=... part of the Crew instance URL).',
    '  --dry-run           Only print a preview (default when neither --out nor --api is given).',
    '  --include-system    Include RS locked system profiles (default and qingque). Off by default.',
    '  --no-avatars        Do not read or include avatar images.',
    '',
    'This tool never reads RS config/auth/.env/USER.md/skills/sessions. Use it against a COPY of RS data.',
  ].join('\n')
}

function parseArgs(argv) {
  const opts = { input: '', out: '', api: '', token: '', dryRun: false, includeSystem: false, avatars: true }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--help' || a === '-h') opts.help = true
    else if (a === '--dry-run') opts.dryRun = true
    else if (a === '--include-system') opts.includeSystem = true
    else if (a === '--no-avatars') opts.avatars = false
    else if (a === '--input' || a === '--out' || a === '--api' || a === '--token') {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} requires a value`)
      opts[a.slice(2)] = v
    } else throw new Error(`Unknown option: ${a}`)
  }
  return opts
}

function isDir(p) {
  try { return statSync(p).isDirectory() } catch { return false }
}

function readJsonMaybe(file) {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null } catch { return null }
}

function loadMetadata(roots) {
  const map = {}
  for (const root of roots) {
    if (!root) continue
    const parsed = readJsonMaybe(join(root, 'digital-employees.json'))
    const employees = parsed && parsed.employees
    if (employees && typeof employees === 'object' && !Array.isArray(employees)) {
      for (const [slug, value] of Object.entries(employees)) {
        if (value && typeof value === 'object') map[slug] = value
      }
    }
  }
  return map
}

export function discoverRsProfiles(input, { includeSystem = false } = {}) {
  const root = resolve(input)
  if (!isDir(root)) throw new Error(`RS snapshot directory not found: ${input}`)
  const profiles = []
  const skipped = []
  function scanDir(dir, slugHint, metaRoot) {
    const slug = String(slugHint || basename(dir)).trim()
    if (!PROFILE_NAME.test(slug)) { skipped.push(`[${slug || basename(dir)}] invalid_profile_name`); return }
    if (RS_SYSTEM_PROFILES.has(slug.toLowerCase()) && !includeSystem) { skipped.push(`[${slug}] RS system profile skipped`); return }
    if (!existsSync(join(dir, 'SOUL.md'))) return
    profiles.push({ slug, dir, metaRoot })
  }
  if (existsSync(join(root, 'SOUL.md'))) {
    scanDir(root, basename(root), dirname(root))
  } else if (isDir(join(root, 'employees'))) {
    const base = join(root, 'employees')
    for (const name of readdirSync(base).filter(n => !n.startsWith('.'))) {
      if (isDir(join(base, name))) scanDir(join(base, name), name, root)
    }
  } else if (isDir(join(root, 'profiles'))) {
    const base = join(root, 'profiles')
    for (const name of readdirSync(base).filter(n => !n.startsWith('.'))) {
      if (isDir(join(base, name))) scanDir(join(base, name), name, root)
    }
  } else {
    for (const name of readdirSync(root).filter(n => !n.startsWith('.'))) {
      if (isDir(join(root, name))) scanDir(join(root, name), name, root)
    }
  }
  return { root, profiles: profiles.sort((a, b) => a.slug.localeCompare(b.slug)), skipped }
}

function detectImageMime(bytes, fallback) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif'
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return fallback || null
}

export function readRsSnapshot(input, { includeSystem = false, avatars = true } = {}) {
  const { root, profiles, skipped: discoveredSkipped } = discoverRsProfiles(input, { includeSystem })
  const skipped = [...discoveredSkipped]
  const metadata = loadMetadata([root, join(root, 'employees'), join(root, 'profiles'), dirname(root)])
  const employees = []
  for (const { slug, dir } of profiles) {
    let soul = ''
    try { soul = readFileSync(join(dir, 'SOUL.md'), 'utf8').replace(/^\uFEFF/, '') } catch { skipped.push(`[${slug}] SOUL.md unreadable`); continue }
    let memory = ''
    const memoryCandidates = [join(dir, 'MEMORY.md'), join(dir, 'memories', 'MEMORY.md')]
    for (const file of memoryCandidates) {
      if (existsSync(file)) { try { memory = readFileSync(file, 'utf8').replace(/^\uFEFF/, '') } catch { skipped.push(`[${slug}] MEMORY.md unreadable`) }; break }
    }
    const record = {
      profile: slug,
      displayName: slug,
      title: '',
      accent: '',
      styleSummary: '',
      soul,
      memory,
      ...(metadata[slug] && typeof metadata[slug] === 'object' ? {
        displayName: String(metadata[slug].displayName || slug),
        title: String(metadata[slug].title || ''),
        accent: String(metadata[slug].accent || ''),
        styleSummary: String(metadata[slug].styleSummary || ''),
      } : {}),
    }
    if (avatars) {
      for (const [file, fallbackMime] of AVATAR_FILES) {
        const p = join(dir, file)
        if (!existsSync(p)) continue
        try {
          const bytes = readFileSync(p)
          if (bytes.length > MAX_AVATAR_BYTES) { skipped.push(`[${slug}] avatar too large (${bytes.length} bytes > ${MAX_AVATAR_BYTES})`); break }
          const mime = detectImageMime(bytes, fallbackMime)
          if (!mime) { skipped.push(`[${slug}] avatar is not a recognized image`); break }
          const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`
          if (safeAvatarDataUrl(dataUrl)) record.avatarDataUrl = dataUrl
          else skipped.push(`[${slug}] avatar exceeds data URL limit`)
        } catch { skipped.push(`[${slug}] avatar unreadable`) }
        break
      }
    }
    employees.push(record)
  }
  const bundle = {
    format: RS_BUNDLE_FORMAT,
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    source: { app: 'ravendell-studio', adapter: 'dsh-crew/import-rs' },
    employees,
  }
  return { bundle, skipped, profileCount: profiles.length }
}

async function importToHost(apiBase, token, bundle) {
  const base = String(apiBase).replace(/\/+$/, '')
  if (!token) throw new Error('--api requires --token')
  const login = await fetch(`${base}/?token=${encodeURIComponent(token)}`, { redirect: 'manual' })
  const setCookies = typeof login.headers.getSetCookie === 'function' ? login.headers.getSetCookie() : [login.headers.get('set-cookie')]
  const cookie = setCookies.filter(Boolean).map(c => c.split(';')[0]).join('; ')
  if (!cookie) throw new Error(`No session cookie from ${base} (is the token current?)`)
  const res = await fetch(`${base}/dsh-crew/api/command`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ command: 'library.importPackage', payload: { payload: bundle } }),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data || data.ok !== true) {
    throw new Error(`Host import failed (HTTP ${res.status}): ${data && data.error ? data.error.message : 'unknown error'}`)
  }
  return data.result || data
}

function printSummary(input, bundle, skipped, extra) {
  const preview = previewImportPayload(bundle)
  const skippedAll = [...skipped, ...preview.skipped]
  const rows = preview.items.map((it, i) => {
    const raw = bundle.employees[i] || {}
    return `  ${i + 1}. ${it.name}${it.handle ? ` (${it.handle})` : ''} · ${it.title} · 记忆 ${it.memoryUsed}/${it.memoryCapacity} 字符 · 头像 ${it.hasAvatar ? '有' : '无'} · 模型 ${it.modelBound ? '已绑定' : '未绑定'}`
  })
  console.log(`RS snapshot: ${input}`)
  console.log(`format: ${preview.format} · employees: ${preview.count}/${preview.rawCount}`)
  for (const row of rows) console.log(row)
  if (preview.warnings.length) { console.log(`提醒（${preview.warnings.length}）：`); for (const w of preview.warnings) console.log(`  - ${w}`) }
  if (skippedAll.length) { console.log(`跳过（${skippedAll.length}）：`); for (const s of skippedAll) console.log(`  - ${s}`) }
  if (extra) console.log(extra)
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) { console.log(usage()); return }
  if (!opts.input) { console.error(usage()); process.exitCode = 2; return }
  // R01: a dry run is strictly read-only. Refuse ambiguous combinations before
  // reading the snapshot or touching the filesystem/network.
  if (opts.dryRun && (opts.out || opts.api)) throw new Error('--dry-run cannot be combined with --out or --api')
  if (opts.api && !opts.token) throw new Error('--api requires --token')
  if (!opts.out && !opts.api) opts.dryRun = true
  const { bundle, skipped } = readRsSnapshot(opts.input, { includeSystem: opts.includeSystem, avatars: opts.avatars })
  if (!bundle.employees.length) {
    printSummary(opts.input, bundle, skipped)
    console.error('没有发现可导入的 RS 员工（需要 <profile>/SOUL.md）。')
    process.exitCode = 1
    return
  }
  const extra = []
  if (!opts.dryRun && opts.out) {
    const outFile = resolve(opts.out)
    mkdirSync(dirname(outFile), { recursive: true })
    const tmp = `${outFile}.tmp-${process.pid}`
    writeFileSync(tmp, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8')
    renameSync(tmp, outFile)
    extra.push(`已写出 bundle：${outFile}`)
  }
  printSummary(opts.input, bundle, skipped, extra.join(' · '))
  if (!opts.dryRun && opts.api) {
    const result = await importToHost(opts.api, opts.token, bundle)
    console.log(`已导入 Host：${JSON.stringify({ imported: result.imported, names: result.names, warnings: result.warnings || [], skipped: result.skipped || [] })}`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch(err => { console.error(`import-rs failed: ${err && err.message ? err.message : err}`); process.exitCode = 1 })
}
