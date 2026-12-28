// E2 project knowledge service. All file operations are confined to a
// workspace's real `.project/` directory and reject traversal or symlink
// escapes. Structured operations are thin, rule-aware wrappers over the same
// file protocol the UI uses (and that employee tools will use later).
import { mkdir, readFile, writeFile, rename, readdir, realpath, lstat, stat, unlink, rm, readlink } from 'node:fs/promises'
import fsp from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { CrewError } from './domain.js'
import {
  ITEM_KINDS, SUMMARY_FILE, STATUS_BY_KIND, DEFAULT_PROJECT_README, defaultProjectYaml,
  parseYaml, splitFrontmatter, replaceFrontmatterFields, renderSummary,
  formatYamlScalar,
  ISSUE_SEVERITIES,
  normalizeIssueStatus, normalizeTaskStatus, normalizePlanStatus, normalizeIssueType,
  normalizeSeverity, normalizeFixResult, normalizeList, parseFixRounds,
  replaceFixRoundsSection, parseTaskChecklist, taskCompletionOf, extractBodySection, normalizeFixText,
  parseIssueProblems, normalizeIssueProblems,
  problemSeverityFromIssue,
  normalizeFeatureStatus, normalizeFeatureVersion, isFeatureArchived,
  featureBodyText, featureSummaryFromBody, parseMarkdownSections,
  activeItems,
  normalizeDecisionLevel, normalizeDecisionScope, normalizeDecisionStatus,
} from './project-format.js'
import {
  PROJECT_README_TEMPLATE, FOLDER_README_TEMPLATES, PROJECT_TEMPLATE_VERSION, PROJECT_GUIDE_KINDS,
  folderGuidePath, isFolderGuidePath, isGeneratedFolderGuide, normalizeProjectTemplateVersion, projectGuideContent,
} from './project-templates.js'

const MAX_READ_BYTES = 1024 * 1024
const MAX_WRITE_BYTES = 512 * 1024
const MAX_FILES = 600
const MAX_SCAN_BYTES = 256 * 1024
const MAX_DEPTH = 6
const ALLOWED_EXT = /\.(md|markdown|ya?ml|json|txt)$/i
const TASK_PRIORITIES = ['low', 'medium', 'high']

let writeSeq = 0
// Per-real-workspace mutation queue shared by every ProjectKnowledge instance in
// this process. Structured ID allocation + file creation + summary refresh run
// inside one critical section; read-only helpers never take this lock.
const workspaceLocks = new Map()
const CROSS_PROCESS_LOCK_TTL_MS = 30_000
const CROSS_PROCESS_LOCK_TIMEOUT_MS = 15_000

function crossProcessLockDir(rootReal) {
  let key = resolve(rootReal).replace(/\\/g, '/')
  if (process.platform === 'win32') key = key.toLowerCase()
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 32)
  return join(tmpdir(), 'dsh-crew-project-locks', `${hash}.lock`)
}

// R02 re-review: the in-process Map above cannot serialize independent Node
// Host processes working in the same workspace. This OS-temp directory lock is
// acquired atomically with mkdir and held across the whole ID allocation +
// create/update + SUMMARY transaction. It lives outside the project tree, so
// uninitialized projects are never created as a side effect of locking.
async function acquireFileLock(rootReal) {
  const lockDir = crossProcessLockDir(rootReal)
  await mkdir(dirname(lockDir), { recursive: true })
  const started = Date.now()
  while (true) {
    try {
      await mkdir(lockDir)
      try {
        await writeFile(join(lockDir, 'owner.json'), JSON.stringify({ pid: process.pid, createdAt: Date.now(), workspace: rootReal }), 'utf8')
      } catch { /* owner metadata is diagnostic only */ }
      let released = false
      return async () => {
        if (released) return
        released = true
        try { await rm(lockDir, { recursive: true, force: true }) } catch { /* best-effort release */ }
      }
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err
      // Recover a lock left behind by a crashed process after a generous TTL.
      try {
        const st = await stat(lockDir)
        if (Date.now() - st.mtimeMs > CROSS_PROCESS_LOCK_TTL_MS) {
          try { await rm(lockDir, { recursive: true, force: true }) } catch { /* another waiter may have won */ }
          continue
        }
      } catch (statErr) {
        if (statErr && statErr.code === 'ENOENT') continue
      }
      if (Date.now() - started > CROSS_PROCESS_LOCK_TIMEOUT_MS) {
        throw new CrewError('project_locked', '项目知识目录正被另一个 Crew 进程写入，请稍后重试', 409)
      }
      await new Promise(resolveWait => setTimeout(resolveWait, 12 + Math.floor(Math.random() * 24)))
    }
  }
}

async function withWorkspaceLock(key, fn) {
  const prev = workspaceLocks.get(key) || Promise.resolve()
  let release
  const gate = new Promise(resolveGate => { release = resolveGate })
  const tail = prev.then(() => gate)
  workspaceLocks.set(key, tail)
  await prev.catch(() => {})
  let releaseFile = null
  try {
    releaseFile = await acquireFileLock(key)
    return await fn()
  } finally {
    if (releaseFile) { try { await releaseFile() } catch { /* ignore */ } }
    release()
    if (workspaceLocks.get(key) === tail) workspaceLocks.delete(key)
  }
}

function isInside(base, target) {
  const rel = relative(base, target)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

// Windows junctions/reparse points are not consistently reported by
// lstat().isSymbolicLink() or Dirent across Node/Windows combinations. Match
// the robust probe used by scripts/fs-safety.mjs: lstat flag + readlink probe;
// callers also verify realpath canonical containment.
async function isLinkOrReparsePoint(abs) {
  let st
  try { st = await lstat(abs) } catch (err) { if (err && err.code === 'ENOENT') return false; throw err }
  if (st.isSymbolicLink()) return true
  try {
    await readlink(abs)
    return true
  } catch (err) {
    if (err && ['EINVAL', 'ENOENT', 'ENOTDIR', 'EISDIR', 'ENOSYS', 'EUNKNOWN'].includes(err.code)) return false
    // Unknown/unexpected readlink errors are fail-closed: treat as a special
    // entry and reject it rather than traversing an unverified directory.
    return true
  }
}

function sameCanonicalPath(a, b) {
  let left = resolve(a)
  let right = resolve(b)
  if (process.platform === 'win32') { left = left.toLowerCase(); right = right.toLowerCase() }
  return left === right
}

function normalizeRel(input) {
  if (typeof input !== 'string') throw new CrewError('invalid_path', '文件路径必须是字符串')
  let s = input.trim().replace(/\\/g, '/')
  if (!s || s.includes('\0')) throw new CrewError('invalid_path', '文件路径不能为空')
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) throw new CrewError('path_escape', '只接受 .project/ 内的相对路径')
  while (s.startsWith('./')) s = s.slice(2)
  if (!s || s.endsWith('/')) throw new CrewError('invalid_path', '文件路径必须指向一个文件')
  const segments = s.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') throw new CrewError('path_escape', '路径不能包含 . / .. 或空片段')
    if (seg.includes(':')) throw new CrewError('invalid_path', '路径片段不能包含冒号')
    if (/[. ]$/.test(seg)) throw new CrewError('invalid_path', '路径片段不能以点或空格结尾')
  }
  return segments.join('/')
}

function today() {
  const d = new Date()
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function slugify(title, fallback) {
  const s = String(title || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return s || fallback
}

function emptyOverview(rootReal) {
  return {
    initialized: false, workspacePath: rootReal,
    manifest: { name: basename(rootReal), description: '', owner: '', stack: [], modules: {}, knowledgeBasePath: '', templateVersion: 0, notes: '' },
    files: [], guideFiles: [], items: Object.fromEntries(ITEM_KINDS.map(k => [k, []])),
    summary: '', summaryFile: false,
    templateVersion: 0, templateLatest: PROJECT_TEMPLATE_VERSION, templateOutdated: false,
    counts: { files: 0, ...Object.fromEntries(ITEM_KINDS.map(k => [k, 0])) },
    generatedAt: Date.now(),
  }
}

function updateProjectYamlFields(text, fields) {
  let out = String(text || '')
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue
    const line = `${key}: ${formatYamlScalar(value)}`
    const re = new RegExp(`^${key}\\s*:.*$`, 'm')
    if (re.test(out)) out = out.replace(re, () => line)
    else out = `${out.trimEnd()}${out.trim() ? '\n' : ''}${line}\n`
  }
  return out.trimEnd() + '\n'
}

export class ProjectKnowledge {
  async resolveWorkspace(workspacePath) {
    if (typeof workspacePath !== 'string' || !workspacePath.trim()) throw new CrewError('workspace_required', '缺少项目工作区路径')
    const abs = resolve(workspacePath.trim())
    let st
    try { st = await stat(abs) } catch (err) {
      if (err.code === 'ENOENT') throw new CrewError('workspace_not_found', `项目工作区不存在：${abs}`, 404)
      throw err
    }
    if (!st.isDirectory()) throw new CrewError('workspace_not_directory', `项目工作区不是目录：${abs}`)
    return realpath(abs)
  }

  async #requireProjectDir(rootReal) {
    const projectDir = join(rootReal, '.project')
    let st
    try { st = await lstat(projectDir) } catch (err) {
      if (err.code === 'ENOENT') throw new CrewError('project_not_initialized', '项目尚未初始化 .project，请先点击「初始化 .project」', 409)
      throw err
    }
    if (st.isSymbolicLink() || !st.isDirectory() || await isLinkOrReparsePoint(projectDir)) throw new CrewError('invalid_project_dir', '.project 必须是项目根目录下的真实目录（不接受符号链接/目录联接）', 409)
    const real = await realpath(projectDir)
    // R27: symlink and Windows junction escapes are the same class of invalid
    // project directory. Keep one stable external error code regardless of
    // which filesystem primitive reports the link type.
    if (!isInside(rootReal, real) || !sameCanonicalPath(real, projectDir)) throw new CrewError('invalid_project_dir', '.project 必须是项目根目录下的真实目录（不接受符号链接/目录联接）', 409)
    return real
  }

  async #resolveSafe(rootReal, relPath) {
    const rel = normalizeRel(relPath)
    const projectDir = await this.#requireProjectDir(rootReal)
    const candidate = join(projectDir, ...rel.split('/'))
    if (!isInside(projectDir, candidate)) throw new CrewError('path_escape', '文件路径超出 .project/ 目录')
    let cur = projectDir
    const segments = rel.split('/')
    for (let i = 0; i < segments.length; i++) {
      cur = join(cur, segments[i])
      let st = null
      try { st = await lstat(cur) } catch (err) { if (err.code === 'ENOENT') break; throw err }
      if (st.isSymbolicLink() || await isLinkOrReparsePoint(cur)) throw new CrewError('symlink_not_allowed', '不接受符号链接/目录联接路径', 400)
      const real = await realpath(cur)
      // A Windows junction may not be reported by Dirent/lstat as a symbolic
      // link in every runtime. Its realpath escaping the real .project tree is
      // still a link escape: keep the stable symlink_not_allowed contract.
      if (!isInside(projectDir, real) || !sameCanonicalPath(real, cur)) throw new CrewError('symlink_not_allowed', '不接受符号链接/目录联接路径（含项目内别名）', 400)
      if (i < segments.length - 1 && !st.isDirectory()) throw new CrewError('invalid_path', '路径中的父级不是目录')
    }
    return { rel, abs: candidate, projectDir }
  }

  // Resolve a top-level item directory (features/issues/plans/decisions/
  // tasks/docs) through the same containment gate before reading any entries.
  // Dirent.isSymbolicLink() alone is insufficient for Windows junctions.
  async #resolveKindDirectory(rootReal, kind) {
    const target = await this.#resolveSafe(rootReal, kind)
    let st = null
    try { st = await lstat(target.abs) } catch (err) { if (err.code === 'ENOENT') return { ...target, exists: false } ; throw err }
    if (st.isSymbolicLink() || await isLinkOrReparsePoint(target.abs)) throw new CrewError('symlink_not_allowed', `.project/${kind} 不接受符号链接或目录联接`, 400)
    if (!st.isDirectory()) throw new CrewError('invalid_path', `.project/${kind} 必须是一个目录`, 400)
    const real = await realpath(target.abs)
    if (!isInside(target.projectDir, real) || !sameCanonicalPath(real, target.abs)) throw new CrewError('symlink_not_allowed', `.project/${kind} 超出项目目录或属于别名（不接受符号链接/目录联接）`, 400)
    return { ...target, exists: true }
  }

  async #writeAtomic(abs, content) {
    await mkdir(dirname(abs), { recursive: true })
    const tmp = `${abs}.tmp-${process.pid}-${++writeSeq}`
    // Use the fs/promises default object for write/rename so tests can inject
    // a deterministic failure into the atomic-replace step (fault injection)
    // without touching the rest of the module's named fs imports.
    try {
      await fsp.writeFile(tmp, content, 'utf8')
      await fsp.rename(tmp, abs)
    } catch (err) {
      try { await unlink(tmp) } catch { /* best-effort temp cleanup */ }
      throw err
    }
  }

  // Authoritative item reader: no display budgets (MAX_FILES / MAX_SCAN_BYTES)
  // and no 600-entry cap. Used for ID allocation, item lookup and SUMMARY so a
  // large entry or the 601st item can never make a new ID collide with it.
  async #allKindFiles(rootReal, kind) {
    const kindDir = await this.#resolveKindDirectory(rootReal, kind)
    if (!kindDir.exists) return []
    const dir = kindDir.abs
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch (err) { if (err.code === 'ENOENT') return []; throw err }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    const out = []
    for (const ent of entries) {
      const abs = join(dir, ent.name)
      let linkLike = false
      try { linkLike = await isLinkOrReparsePoint(abs) } catch (err) { if (err.code === 'ENOENT') continue; throw err }
      if (linkLike) throw new CrewError('symlink_not_allowed', `不接受符号链接/目录联接：${kind}/${ent.name}`, 400)
      if (!ent.isFile() || !/\.(md|markdown)$/i.test(ent.name)) continue
      let fst
      try { fst = await lstat(abs) } catch (err) { if (err.code === 'ENOENT') continue; throw err }
      if (!fst.isFile()) continue
      let text
      try { text = await readFile(abs, 'utf8') } catch (err) { if (err.code === 'ENOENT') continue; throw err }
      // A generated per-folder README.md is the format specification, never a
      // project item. A legacy/user README without the guide marker stays a
      // visible business file until the organizer migrates it.
      if (ent.name.toLowerCase() === 'readme.md' && isGeneratedFolderGuide(text)) continue
      const parsed = splitFrontmatter(text)
      out.push({ rel: `${kind}/${ent.name}`, name: ent.name, abs, data: parsed.data, text })
    }
    return out
  }

  async #scan(rootReal) {
    const projectDir = await this.#requireProjectDir(rootReal).catch(err => {
      if (err instanceof CrewError && err.code === 'project_not_initialized') return null
      throw err
    })
    if (!projectDir) return emptyOverview(rootReal)

    // Validate every kind directory before walking/reading anything: a
    // junctioned features/issues/etc. directory must be rejected without
    // listing its external target.
    for (const kind of ITEM_KINDS) await this.#resolveKindDirectory(rootReal, kind)
    // Also reject a pre-existing .backup alias (internal or external).
    await this.#resolveSafe(rootReal, '.backup')
    // summaries/ is AI-only project memory; validate but never expose it as docs.
    await this.#resolveSafe(rootReal, 'summaries')

    const yamlRead = await this.#readFixedOptional(rootReal, 'project.yaml')
    const manifestRaw = yamlRead.exists && yamlRead.text ? (parseYaml(yamlRead.text) || {}) : {}

    // `files` stays a bounded UI listing budget; structured `items`, counts
    // and the generated summary come from the authoritative kind scan below.
    const files = []
    const guideFiles = []
    const walk = async (dirAbs, relDir, depth) => {
      if (files.length >= MAX_FILES) return
      let entries
      try { entries = await readdir(dirAbs, { withFileTypes: true }) } catch (err) { if (err.code === 'ENOENT') return; throw err }
      entries.sort((a, b) => a.name.localeCompare(b.name))
      for (const ent of entries) {
        if (files.length >= MAX_FILES) return
        if (ent.name.startsWith('.') || ent.name === 'node_modules' || (relDir === '' && ent.name === 'summaries')) continue
        const abs = join(dirAbs, ent.name)
        const rel = relDir ? `${relDir}/${ent.name}` : ent.name
        // Reject every visible symlink/junction/reparse point, internal or
        // external — realpath containment alone would allow an internal alias.
        let linkLike = false
        try { linkLike = await isLinkOrReparsePoint(abs) } catch (err) { if (err.code === 'ENOENT') continue; throw err }
        if (linkLike) throw new CrewError('symlink_not_allowed', `不接受符号链接/目录联接：${rel}`, 400)
        let fst
        try { fst = await lstat(abs) } catch (err) { if (err.code === 'ENOENT') continue; throw err }
        let realAbs = ''
        try { realAbs = await realpath(abs) } catch (err) { if (err.code === 'ENOENT') continue; throw err }
        if (!isInside(projectDir, realAbs) || !sameCanonicalPath(realAbs, abs)) {
          throw new CrewError('symlink_not_allowed', `不接受符号链接/目录联接或别名：${rel}`, 400)
        }
        if (fst.isDirectory()) {
          if (depth < MAX_DEPTH) await walk(abs, rel, depth + 1)
          continue
        }
        if (!fst.isFile()) continue
        const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : ''
        if (isFolderGuidePath(rel)) {
          // Only generated folder guides are system specifications. A legacy
          // user-authored README.md remains visible until整理 migrates it.
          let text = ''
          try { if (fst.size <= MAX_READ_BYTES) text = await readFile(abs, 'utf8') } catch { /* unreadable stays a normal file */ }
          if (isGeneratedFolderGuide(text)) {
            guideFiles.push({ path: rel, size: fst.size, modTime: fst.mtimeMs, kind: 'guide' })
            continue
          }
        }
        const kind = ITEM_KINDS.includes(top) ? top : 'doc'
        files.push({ path: rel, size: fst.size, modTime: fst.mtimeMs, kind, generated: rel === SUMMARY_FILE })
      }
    }
    await walk(projectDir, '', 0)
    files.sort((a, b) => a.path.localeCompare(b.path))

    const items = Object.fromEntries(ITEM_KINDS.map(k => [k, []]))
    for (const kind of ITEM_KINDS) {
      const list = await this.#allKindFiles(rootReal, kind)
      for (const entry of list) {
        const stem = entry.name.replace(/\.(md|markdown)$/i, '')
        const item = { ...entry.data, file: entry.rel, path: entry.rel }
        if (!item.id) item.id = stem
        if (!item.title) item.title = stem
        if (kind !== 'docs' && !item.status) item.status = kind === 'issues' ? 'open' : kind === 'decisions' ? 'proposed' : kind === 'tasks' ? 'todo' : 'planned'
        const parsedBody = kind === 'issues' || kind === 'plans' || kind === 'tasks' || kind === 'features' || kind === 'decisions' ? splitFrontmatter(entry.text).body : ''
        if (kind === 'issues') {
          item.status = normalizeIssueStatus(item.status)
          item.type = normalizeIssueType(item.type)
          item.severity = normalizeSeverity(item.severity)
          item.files = normalizeList(item.files)
          const taskRefs = normalizeList(item.tasks)
          if (item.taskId) {
            for (const ref of normalizeList(item.taskId)) if (!taskRefs.includes(ref)) taskRefs.push(ref)
          }
          item.tasks = taskRefs
          delete item.taskId
          item.fixRounds = parseFixRounds(parsedBody)
          const frontmatterProblems = normalizeIssueProblems(item.problems)
          item.problems = parseIssueProblems(parsedBody)
          if (!item.problems.length) item.problems = frontmatterProblems.length ? frontmatterProblems : normalizeIssueProblems(item.problemList || item.subIssues)
          item.problems = item.problems.map(problem => ({
            ...problem,
            severity: problem.severity || problemSeverityFromIssue(item.severity),
          }))
          item.description = extractBodySection(parsedBody, '现象')
            || parsedBody.replace(/^\s*#\s+.*(?:\r?\n)+/, '').trim()
          item.workaround = extractBodySection(parsedBody, '临时方案')
          item.body = parsedBody
        } else if (kind === 'plans') {
          item.status = normalizePlanStatus(item.status)
          item.tasks = normalizeList(item.tasks)
          item.dependsOn = normalizeList(item.dependsOn)
          item.body = parsedBody
        } else if (kind === 'tasks') {
          item.status = normalizeTaskStatus(item.status)
          item.dependsOn = normalizeList(item.dependsOn)
          item.planId = item.planId ? String(item.planId).trim() : ''
          if (item.progress !== undefined && item.progress !== null && String(item.progress).trim() !== '') {
            const progress = Number(item.progress)
            if (Number.isFinite(progress)) item.progress = Math.max(0, Math.min(100, Math.round(progress)))
          }
          item.checklist = parseTaskChecklist(parsedBody)
          item.body = parsedBody
          item.completion = taskCompletionOf(item)
        } else if (kind === 'features') {
          item.status = normalizeFeatureStatus(item.status)
          item.version = normalizeFeatureVersion(item.version ?? item.release)
          item.modules = normalizeList(item.modules ?? item.module ?? item.tags)
          item.summary = String(item.summary || item.intro || '').trim() || featureSummaryFromBody(parsedBody)
          item.files = normalizeList(item.files ?? item.paths)
          item.related = normalizeList(item.related ?? item.relations ?? item.links ?? item.refs)
          item.supersedes = normalizeList(item.supersedes ?? item.replaces ?? item.previous ?? item.previousVersion)
          item.supersededBy = normalizeList(item.supersededBy ?? item.replacedBy)
          item.archived = isFeatureArchived(item)
          item.body = parsedBody
          item.sections = parseMarkdownSections(parsedBody)
          item.description = extractBodySection(parsedBody, '功能描述') || extractBodySection(parsedBody, '功能说明') || ''
          item.implementation = extractBodySection(parsedBody, '实现方法') || extractBodySection(parsedBody, '实现说明') || ''
          item.relatedContent = extractBodySection(parsedBody, '关联内容') || ''
          item.notes = extractBodySection(parsedBody, '处理说明') || extractBodySection(parsedBody, '处理方式') || extractBodySection(parsedBody, '为什么这么处理') || ''
          if (!item.description && !item.implementation && !item.relatedContent && !item.notes) {
            item.description = featureBodyText(parsedBody)
          }
        } else if (kind === 'decisions') {
          item.status = normalizeDecisionStatus(item.status)
          item.level = normalizeDecisionLevel(item.level ?? item.enforcement ?? item.strength)
          const featureRefs = normalizeList(item.feature ?? item.featureId ?? item.features ?? item.scopeFeature)
          item.feature = featureRefs[0] || ''
          item.scope = normalizeDecisionScope(item.scope ?? item.appliesTo ?? item.target, item.feature)
          if (item.scope === 'global') item.feature = ''
          item.body = parsedBody
          item.content = featureBodyText(parsedBody)
          item.date = String(item.date ?? item.createdAt ?? '')
        }
        if ((kind === 'issues' || kind === 'tasks') && (item.archived === true || item.archived === 'true')) continue
        items[kind].push(item)
      }
    }
    for (const task of items.tasks) {
      task.issueIds = items.issues.filter(issue => issue.tasks.includes(task.id)).map(issue => issue.id)
      const planIds = []
      if (task.planId) planIds.push(task.planId)
      for (const plan of items.plans) {
        if (plan.tasks.includes(task.id) && !planIds.includes(plan.id)) planIds.push(plan.id)
      }
      task.planIds = planIds
    }
    for (const plan of items.plans) {
      const linked = plan.tasks.slice()
      for (const task of items.tasks) {
        if (task.planId === plan.id && !linked.includes(task.id)) linked.push(task.id)
      }
      plan.linkedTaskIds = linked
    }

    const templateVersion = normalizeProjectTemplateVersion(manifestRaw.templateVersion)
    const manifest = {
      name: String(manifestRaw.name || basename(rootReal)),
      description: String(manifestRaw.description || ''),
      owner: String(manifestRaw.owner || ''),
      stack: Array.isArray(manifestRaw.stack) ? manifestRaw.stack.map(String) : [],
      modules: manifestRaw.modules && typeof manifestRaw.modules === 'object' && !Array.isArray(manifestRaw.modules) ? manifestRaw.modules : {},
      knowledgeBasePath: String(manifestRaw.knowledgeBasePath || ''),
      templateVersion,
      notes: typeof manifestRaw.notes === 'string' ? manifestRaw.notes : '',
    }
    const generatedAt = Date.now()
    const summary = renderSummary({ manifest, items, generatedAt })
    const counts = { files: files.length }
    for (const kind of ITEM_KINDS) counts[kind] = items[kind].length
    counts.features = items.features.filter(f => activeItems('features', f)).length
    return {
      initialized: true, workspacePath: rootReal, projectDir, manifest, files, guideFiles, items, summary,
      summaryFile: files.some(f => f.path === SUMMARY_FILE), counts, generatedAt,
      templateVersion, templateLatest: PROJECT_TEMPLATE_VERSION,
      templateOutdated: templateVersion < PROJECT_TEMPLATE_VERSION,
      notes: manifest.notes,
    }
  }

  async overview(workspacePath) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return this.#scan(rootReal)
  }

  async #syncSummaryUnlocked(rootReal) {
    const info = await this.#scan(rootReal)
    if (!info.initialized) throw new CrewError('project_not_initialized', '项目尚未初始化 .project', 409)
    const text = renderSummary({ manifest: info.manifest, items: info.items, generatedAt: Date.now() })
    const summaryTarget = await this.#resolveSafe(rootReal, SUMMARY_FILE)
    await this.#writeAtomic(summaryTarget.abs, text)
    return { path: SUMMARY_FILE, size: Buffer.byteLength(text) }
  }

  async syncSummary(workspacePath) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, () => this.#syncSummaryUnlocked(rootReal))
  }

  async ensureInit(workspacePath, opts = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const projectDir = join(rootReal, '.project')
      let st = null
      try { st = await lstat(projectDir) } catch (err) { if (err.code !== 'ENOENT') throw err }
      if (st) {
        if (st.isSymbolicLink() || !st.isDirectory() || await isLinkOrReparsePoint(projectDir)) throw new CrewError('invalid_project_dir', '.project 必须是项目根目录下的真实目录（不接受符号链接/目录联接）', 409)
      } else {
        await mkdir(projectDir, { recursive: false })
      }
      const pdir = await this.#requireProjectDir(rootReal)
      // A pre-existing .backup is project-owned state; a junction there could
      // alias another project directory (internal or external). Reject it
      // before init writes anything.
      await this.#resolveSafe(rootReal, '.backup')
      // Directory creation follows junctions just like writes do. Preflight
      // every kind directory through #resolveSafe and reject links before
      // creating any folder guide (otherwise .project/<kind> could point
      // outside the workspace even when applyOrganizedDocs is safe).
      const kindPlans = []
      for (const kind of ITEM_KINDS) {
        const target = await this.#resolveSafe(rootReal, kind)
        let kst = null
        try { kst = await lstat(target.abs) } catch (err) { if (err.code !== 'ENOENT') throw err }
        if (kst) {
          if (kst.isSymbolicLink() || !kst.isDirectory() || await isLinkOrReparsePoint(target.abs)) throw new CrewError('symlink_not_allowed', `.project/${kind} 必须是项目内的真实目录（不接受符号链接/目录联接）`, 400)
          const real = await realpath(target.abs)
          if (!isInside(pdir, real) || !sameCanonicalPath(real, target.abs)) throw new CrewError('symlink_not_allowed', `.project/${kind} 超出项目目录或属于别名（不接受符号链接/目录联接）`, 400)
        }
        kindPlans.push({ kind, target, exists: Boolean(kst) })
      }
      for (const plan of kindPlans) {
        if (plan.exists) continue
        await mkdir(plan.target.abs, { recursive: false })
        const real = await realpath(plan.target.abs)
        if (!isInside(pdir, real) || !sameCanonicalPath(real, plan.target.abs)) throw new CrewError('symlink_not_allowed', `.project/${plan.kind} 超出项目目录或属于别名（不接受符号链接/目录联接）`, 400)
      }
      await this.#ensureSummaryDirectory(rootReal)
      const pending = []
      for (const [name, text] of [
        ['README.md', PROJECT_README_TEMPLATE],
        ['project.yaml', defaultProjectYaml(opts.name || basename(rootReal))],
        ...PROJECT_GUIDE_KINDS.map(kind => [folderGuidePath(kind), projectGuideContent(kind)]),
      ]) {
        const target = await this.#resolveSafe(rootReal, name)
        let exists = true
        try {
          const t = await lstat(target.abs)
          if (t.isSymbolicLink() || !t.isFile() || await isLinkOrReparsePoint(target.abs)) throw new CrewError('symlink_not_allowed', `${name} 必须是真实文件`, 400)
        } catch (err) { if (err.code === 'ENOENT') exists = false; else throw err }
        if (!exists) pending.push({ target, text })
      }
      const summaryTarget = await this.#resolveSafe(rootReal, SUMMARY_FILE)
      try {
        const sst = await lstat(summaryTarget.abs)
        if (sst.isSymbolicLink() || !sst.isFile() || await isLinkOrReparsePoint(summaryTarget.abs)) throw new CrewError('symlink_not_allowed', `${SUMMARY_FILE} 必须是真实文件`, 400)
      } catch (err) { if (err.code !== 'ENOENT') throw err }
      for (const { target, text } of pending) await this.#writeAtomic(target.abs, text)
      await this.#syncSummaryUnlocked(rootReal)
      return this.#scan(rootReal)
    })
  }

  async readFile(workspacePath, relPath) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    const target = await this.#resolveSafe(rootReal, relPath)
    let st
    try { st = await lstat(target.abs) } catch (err) { if (err.code === 'ENOENT') throw new CrewError('file_not_found', `文件不存在：${target.rel}`, 404); throw err }
    if (st.isSymbolicLink() || !st.isFile()) throw new CrewError('file_not_found', `不是可读文件：${target.rel}`, 404)
    if (st.size > MAX_READ_BYTES) throw new CrewError('file_too_large', `文件超过读取上限（${Math.round(MAX_READ_BYTES / 1024)}KB）`, 413)
    const content = await readFile(target.abs, 'utf8')
    return { path: target.rel, content, size: st.size, modTime: st.mtimeMs }
  }

  async writeFile(workspacePath, relPath, content, opts = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, () => this.#writeFileUnlocked(rootReal, relPath, content, opts))
  }

  async #writeFileUnlocked(rootReal, relPath, content, opts = {}) {
    const rel = normalizeRel(relPath)
    if (!ALLOWED_EXT.test(rel)) throw new CrewError('file_type_not_allowed', '只允许写入 .md / .markdown / .yaml / .yml / .json / .txt 文件')
    if (rel === SUMMARY_FILE) throw new CrewError('reserved_file', 'SUMMARY.md 由工具生成，不能手改或通过写文件接口覆盖', 403)
    if (typeof content !== 'string') throw new CrewError('invalid_content', '文件内容必须是字符串')
    if (Buffer.byteLength(content, 'utf8') > MAX_WRITE_BYTES) throw new CrewError('content_too_large', `文件内容超过写入上限（${Math.round(MAX_WRITE_BYTES / 1024)}KB）`, 413)
    const target = await this.#resolveSafe(rootReal, rel)

    let existing = null
    let oldText = ''
    try { existing = await lstat(target.abs) } catch (err) { if (err.code !== 'ENOENT') throw err }
    if (existing) {
      if (existing.isSymbolicLink() || !existing.isFile()) throw new CrewError('invalid_path', '目标已存在且不是普通文件')
      if (existing.size > MAX_READ_BYTES) throw new CrewError('file_too_large', '目标文件过大', 413)
      oldText = await readFile(target.abs, 'utf8')
      // Decisions are user-managed rules: manual edits (via the decision
      // editor or manual file write) are allowed. AI-facing tools remain
      // append-only; see crew_append_decision / crew_update_project_status.
    }
    if (isFolderGuidePath(rel) && (!existing || isGeneratedFolderGuide(oldText))) {
      throw new CrewError('reserved_file', '目录 README.md 是系统规范，不能通过普通写文件接口修改；请在项目页使用「整理文档」', 403)
    }
    await this.#writeAtomic(target.abs, content)
    await this.#syncSummaryUnlocked(rootReal)
    const fst = await lstat(target.abs)
    return { path: rel, size: fst.size, modTime: fst.mtimeMs }
  }

  // Create-only write used by ID-allocating structured operations. `wx` makes
  // an existing destination fail with EEXIST instead of being overwritten.
  async #createExclusive(rootReal, relPath, content) {
    const rel = normalizeRel(relPath)
    if (!ALLOWED_EXT.test(rel)) throw new CrewError('file_type_not_allowed', '只允许写入 .md / .markdown / .yaml / .yml / .json / .txt 文件')
    if (typeof content !== 'string') throw new CrewError('invalid_content', '文件内容必须是字符串')
    if (Buffer.byteLength(content, 'utf8') > MAX_WRITE_BYTES) throw new CrewError('content_too_large', `文件内容超过写入上限（${Math.round(MAX_WRITE_BYTES / 1024)}KB）`, 413)
    const target = await this.#resolveSafe(rootReal, rel)
    await mkdir(dirname(target.abs), { recursive: true })
    await writeFile(target.abs, content, { encoding: 'utf8', flag: 'wx' })
    try {
      await this.#syncSummaryUnlocked(rootReal)
    } catch (err) {
      // R02 re-review: a failed structured create must not leave a new file
      // behind while the caller receives an error. Roll back the created file
      // and try to leave SUMMARY consistent with the remaining set.
      try { await unlink(target.abs) } catch { /* best-effort rollback */ }
      try { await this.#syncSummaryUnlocked(rootReal) } catch { /* summary will heal on next sync */ }
      throw err
    }
    const fst = await lstat(target.abs)
    return { path: rel, size: fst.size, modTime: fst.mtimeMs }
  }

  async #listKindFiles(rootReal, kind) {
    return this.#allKindFiles(rootReal, kind)
  }

  async #findItem(rootReal, kind, { id, file }) {
    if (!ITEM_KINDS.includes(kind)) throw new CrewError('invalid_item_kind', `未知的项目条目类型：${kind}`)
    if (file) {
      const rel = normalizeRel(file)
      if (!rel.startsWith(`${kind}/`)) throw new CrewError('invalid_path', `文件必须位于 .project/${kind}/ 下`)
      const target = await this.#resolveSafe(rootReal, rel)
      let st; try { st = await lstat(target.abs) } catch (err) { if (err.code === 'ENOENT') throw new CrewError('item_not_found', `条目文件不存在：${rel}`, 404); throw err }
      if (st.isSymbolicLink() || !st.isFile()) throw new CrewError('item_not_found', `条目文件不存在：${rel}`, 404)
      const text = await readFile(target.abs, 'utf8')
      if (isFolderGuidePath(rel) && isGeneratedFolderGuide(text)) throw new CrewError('reserved_file', '目录 README.md 是系统规范，不属于可编辑的项目条目', 403)
      const data = splitFrontmatter(text).data
      return { rel, name: basename(rel), abs: target.abs, data, text }
    }
    if (!id) throw new CrewError('item_reference_required', '需要提供条目 id 或 file')
    const wantedId = String(id).trim()
    if (!wantedId) throw new CrewError('item_reference_required', '需要提供条目 id 或 file')
    const items = await this.#listKindFiles(rootReal, kind)
    const found = items.find(it => String(it.data.id || '').trim() === wantedId
      || it.name.replace(/\.(md|markdown)$/i, '').trim() === wantedId
      || it.name.startsWith(`${wantedId}-`))
    if (!found) throw new CrewError('item_not_found', `在 .project/${kind}/ 下找不到条目：${wantedId}`, 404)
    return found
  }

  async #nextId(rootReal, kind, prefix) {
    const items = await this.#listKindFiles(rootReal, kind)
    let max = 0
    const re = new RegExp(`^${prefix}-(\\d+)$`)
    for (const it of items) {
      for (const candidate of [String(it.data.id || '').trim(), it.name.replace(/\.(md|markdown)$/i, '').trim().split('-').slice(0, 2).join('-')]) {
        const m = candidate.match(re)
        if (m) max = Math.max(max, Number(m[1]))
      }
    }
    return `${prefix}-${String(max + 1).padStart(3, '0')}`
  }

  async #validateDecisionFeature(rootReal, ref) {
    const key = String(ref || '').trim().replace(/\\/g, '/').replace(/^\.project\//, '').replace(/^\.\//, '')
    if (!key) throw new CrewError('decision_feature_required', '功能级决策需要指定关联功能 id 或文件', 400)
    const features = await this.#listKindFiles(rootReal, 'features')
    const hit = features.find(f => {
      const id = String(f.data.id || '').trim()
      const rel = f.rel.replace(/\\/g, '/')
      return id === key || rel === key || rel === `features/${key}` || f.name === key
        || f.name.replace(/\.(md|markdown)$/i, '') === key || f.name.startsWith(`${key}-`)
    })
    if (!hit) throw new CrewError('decision_feature_not_found', `找不到关联功能：${String(ref)}`, 400)
    return String(hit.data.id || hit.name.replace(/\.(md|markdown)$/i, ''))
  }

  async updateStatus(workspacePath, payload = {}) {
    const kind = payload.kind
    if (!ITEM_KINDS.includes(kind)) throw new CrewError('invalid_item_kind', `未知的项目条目类型：${kind}`)
    const allowed = STATUS_BY_KIND[kind]
    if (!Array.isArray(allowed)) throw new CrewError('status_not_supported', `${kind} 不支持状态流转`)
    const rawStatus = String(payload.status || '')
    const status = kind === 'issues' ? normalizeIssueStatus(rawStatus, '')
      : kind === 'tasks' ? normalizeTaskStatus(rawStatus, '')
        : kind === 'plans' ? normalizePlanStatus(rawStatus, '')
          : kind === 'features' ? normalizeFeatureStatus(rawStatus, '') : rawStatus
    if (!allowed.includes(status)) throw new CrewError('invalid_status', `${kind} 不支持状态 ${status}（允许：${allowed.join(' / ')}）`)
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const item = await this.#findItem(rootReal, kind, { id: payload.id, file: payload.file })
      const oldStatus = String(item.data.status || '')
      const id = String(item.data.id || String(payload.id || '').trim()).trim()
      if (oldStatus === status) return { kind, id, file: item.rel, oldStatus, status, changed: false }
      const nextText = replaceFrontmatterFields(item.text, { status })
      await this.#writeFileUnlocked(rootReal, item.rel, nextText)
      return { kind, id, file: item.rel, oldStatus, status, changed: true }
    })
  }

  async createIssue(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      await this.#requireProjectDir(rootReal)
      const title = String(payload.title || '').trim()
      if (!title) throw new CrewError('title_required', '请填写 issue 标题')
      if (title.length > 200) throw new CrewError('title_too_long', '标题过长（最多 200 字）')
      const type = payload.type === undefined ? 'bug' : normalizeIssueType(payload.type, '')
      if (!type) throw new CrewError('invalid_issue_type', `issue 类型无效：${String(payload.type)}（允许：bug / optimization / security / performance / other）`)
      const severity = payload.severity === undefined ? 'medium' : normalizeSeverity(payload.severity, '')
      if (!severity) throw new CrewError('invalid_severity', `严重程度无效：${String(payload.severity)}（允许：low / medium / high / critical）`)
      const status = payload.status === undefined ? 'open' : normalizeIssueStatus(payload.status, '')
      if (!status) throw new CrewError('invalid_status', `issue 不支持状态 ${String(payload.status)}（允许：${STATUS_BY_KIND.issues.join(' / ')}）`)
      const files = normalizeList(payload.files)
      const taskRefs = normalizeList(payload.tasks)
      for (const ref of normalizeList(payload.taskId)) if (!taskRefs.includes(ref)) taskRefs.push(ref)
      const moduleName = String(payload.module || '').trim()
      const body = `# ${title}\n\n## 现象\n\n${String(payload.description || '').trim() || '待补充'}\n\n## 临时方案\n\n${String(payload.workaround || '').trim() || '暂无'}\n\n## 修复记录\n\n暂无。\n`
      for (let attempt = 0; attempt < 50; attempt++) {
        const id = await this.#nextId(rootReal, 'issues', 'I')
        const rel = `issues/${id}-${slugify(title, 'issue')}.md`
        const text = replaceFrontmatterFields(body, {
          id, title, status, type, severity,
          ...(moduleName ? { module: moduleName } : {}),
          ...(files.length ? { files } : {}),
          ...(taskRefs.length ? { tasks: taskRefs } : {}),
          createdAt: today(),
        })
        try {
          await this.#createExclusive(rootReal, rel, text)
          return { id, file: rel, status, type, severity, files, tasks: taskRefs }
        } catch (err) {
          if (err && err.code === 'EEXIST') continue
          throw err
        }
      }
      throw new CrewError('id_allocation_failed', '无法分配唯一的 Issue 编号，请重试', 409)
    })
  }

  async updateIssue(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const item = await this.#findItem(rootReal, 'issues', { id: payload.id, file: payload.file })
      const id = String(item.data.id || String(payload.id || '').trim())
      const fields = {}
      if (payload.title !== undefined) {
        const title = String(payload.title || '').trim()
        if (!title) throw new CrewError('title_required', '请填写 issue 标题')
        if (title.length > 200) throw new CrewError('title_too_long', '标题过长（最多 200 字）')
        fields.title = title
      }
      if (payload.status !== undefined) {
        const status = normalizeIssueStatus(payload.status, '')
        if (!status) throw new CrewError('invalid_status', `issue 不支持状态 ${String(payload.status)}（允许：${STATUS_BY_KIND.issues.join(' / ')}）`)
        fields.status = status
      }
      if (payload.type !== undefined) {
        const type = normalizeIssueType(payload.type, '')
        if (!type) throw new CrewError('invalid_issue_type', `issue 类型无效：${String(payload.type)}（允许：bug / optimization / security / performance / other）`)
        fields.type = type
      }
      if (payload.severity !== undefined) {
        const rawSeverity = String(payload.severity || '')
        const severity = normalizeSeverity(rawSeverity, '')
        if (!severity || !ISSUE_SEVERITIES.includes(severity)) throw new CrewError('invalid_severity', `严重程度无效：${rawSeverity}（允许：low / medium / high / critical）`)
        fields.severity = severity
      }
      if (payload.module !== undefined) fields.module = String(payload.module || '').trim()
      if (payload.files !== undefined) fields.files = normalizeList(payload.files)
      if (payload.tasks !== undefined || payload.taskId !== undefined) {
        const taskRefs = normalizeList(payload.tasks)
        for (const ref of normalizeList(payload.taskId)) if (!taskRefs.includes(ref)) taskRefs.push(ref)
        fields.tasks = taskRefs
      }
      let nextText = item.text
      if (fields.title) nextText = nextText.replace(/^#\s+.*$/m, `# ${fields.title}`)
      nextText = replaceFrontmatterFields(nextText, fields)
      await this.#writeFileUnlocked(rootReal, item.rel, nextText)
      return {
        id, file: item.rel,
        status: fields.status || normalizeIssueStatus(item.data.status),
        type: fields.type || normalizeIssueType(item.data.type),
        severity: fields.severity || normalizeSeverity(item.data.severity),
        files: fields.files || normalizeList(item.data.files),
        tasks: fields.tasks || normalizeList(item.data.tasks),
      }
    })
  }

  async recordIssueFix(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const item = await this.#findItem(rootReal, 'issues', { id: payload.id, file: payload.file })
      const summary = normalizeFixText(payload.summary || payload.description || '')
      if (!summary) throw new CrewError('summary_required', '请填写本轮修复摘要')
      if (summary.length > 4000) throw new CrewError('summary_too_long', '修复摘要过长（最多 4000 字）')
      const result = normalizeFixResult(payload.result, 'pending')
      const rawStatus = payload.status !== undefined && String(payload.status).trim()
        ? String(payload.status)
        : result === 'failed' ? 'open' : result === 'passed' ? 'fixed' : 'testing'
      const status = normalizeIssueStatus(rawStatus, '')
      if (!status) throw new CrewError('invalid_status', `issue 不支持状态 ${rawStatus}`)
      const files = normalizeList(payload.files)
      const note = normalizeFixText(payload.note || '')
      const parsed = splitFrontmatter(item.text)
      const rounds = parseFixRounds(parsed.body)
      const nextNumber = rounds.reduce((max, round) => Math.max(max, Number(round.round) || 0), 0) + 1
      const round = { round: nextNumber, date: today(), summary, files, result, note, status }
      rounds.push(round)
      const fm = item.text.match(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)([\s\S]*)$/)
      const front = fm ? fm[1] : '---\n---\n\n'
      const body = replaceFixRoundsSection(parsed.body, rounds)
      const allFiles = normalizeList([...normalizeList(item.data.files), ...files])
      let nextText = `${front}${body}`
      nextText = replaceFrontmatterFields(nextText, { status, ...(allFiles.length ? { files: allFiles } : {}) })
      await this.#writeFileUnlocked(rootReal, item.rel, nextText)
      return {
        id: String(item.data.id || String(payload.id || '').trim()), file: item.rel,
        round: nextNumber, status, result, summary, files, note,
      }
    })
  }

  async resolveIssueTest(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const item = await this.#findItem(rootReal, 'issues', { id: payload.id, file: payload.file })
      const currentStatus = normalizeIssueStatus(item.data.status)
      if (currentStatus !== 'testing') {
        throw new CrewError('invalid_issue_state', '只有状态为「送测」的 issue 才能登记测试结果', 409)
      }
      let result = ''
      if (payload.result !== undefined) result = normalizeFixResult(payload.result, '')
      else if (payload.passed === true) result = 'passed'
      else if (payload.passed === false) result = 'failed'
      if (result !== 'passed' && result !== 'failed') {
        throw new CrewError('invalid_result', '测试结果必须是 passed / failed（通过或未通过）')
      }
      const status = result === 'passed' ? 'fixed' : 'open'
      const note = payload.note !== undefined ? String(payload.note || '').trim() : undefined
      const parsed = splitFrontmatter(item.text)
      const rounds = parseFixRounds(parsed.body)
      let body = parsed.body
      let lastRound = null
      if (rounds.length) {
        lastRound = rounds[rounds.length - 1]
        lastRound.result = result
        if (note !== undefined) lastRound.note = note
        lastRound.status = status
        body = replaceFixRoundsSection(body, rounds)
      }
      const fm = item.text.match(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)([\s\S]*)$/)
      const front = fm ? fm[1] : '---\n---\n\n'
      const nextText = replaceFrontmatterFields(`${front}${body}`, { status })
      await this.#writeFileUnlocked(rootReal, item.rel, nextText)
      return {
        id: String(item.data.id || String(payload.id || '').trim()), file: item.rel,
        status, result, round: lastRound ? lastRound.round : null,
      }
    })
  }

  async updatePlan(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const item = await this.#findItem(rootReal, 'plans', { id: payload.id, file: payload.file })
      const oldTitle = String(item.data.title || '')
      const fields = {}
      if (payload.title !== undefined) {
        const title = String(payload.title || '').trim()
        if (!title) throw new CrewError('title_required', '请填写方案标题')
        if (title.length > 200) throw new CrewError('title_too_long', '标题过长（最多 200 字）')
        fields.title = title
      }
      if (payload.status !== undefined) {
        const status = normalizePlanStatus(payload.status, '')
        if (!status) throw new CrewError('invalid_status', `方案不支持状态 ${String(payload.status)}`)
        fields.status = status
      }
      if (payload.tasks !== undefined) fields.tasks = normalizeList(payload.tasks)
      if (payload.dependsOn !== undefined) fields.dependsOn = normalizeList(payload.dependsOn)
      if (payload.module !== undefined) fields.module = String(payload.module || '').trim()
      let nextText = item.text
      const nextTitle = fields.title || oldTitle
      if (payload.description !== undefined) {
        const fm = item.text.match(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)([\s\S]*)$/)
        const front = fm ? fm[1] : '---\n---\n\n'
        nextText = `${front}# ${nextTitle}\n\n${String(payload.description || '').trim()}\n`
      } else if (fields.title) {
        nextText = nextText.replace(/^#\s+.*$/m, `# ${fields.title}`)
      }
      nextText = replaceFrontmatterFields(nextText, fields)
      await this.#writeFileUnlocked(rootReal, item.rel, nextText)
      if (payload.tasks !== undefined) {
        const planId = String(item.data.id || String(payload.id || '').trim())
        const nextTasks = normalizeList(fields.tasks)
        const taskFiles = await this.#listKindFiles(rootReal, 'tasks')
        for (const taskFile of taskFiles) {
          const linkedPlanId = String(taskFile.data.planId || '').trim()
          const taskId = String(taskFile.data.id || taskFile.name.replace(/\.(md|markdown)$/i, '')).trim()
          if (linkedPlanId === planId && !nextTasks.includes(taskId)) {
            await this.#writeAtomic(taskFile.abs, replaceFrontmatterFields(taskFile.text, { planId: null }))
          }
        }
      }
      return {
        id: String(item.data.id || String(payload.id || '').trim()), file: item.rel,
        status: fields.status || normalizePlanStatus(item.data.status),
        tasks: fields.tasks || normalizeList(item.data.tasks),
        dependsOn: fields.dependsOn || normalizeList(item.data.dependsOn),
      }
    })
  }

  async createPlan(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      await this.#requireProjectDir(rootReal)
      const title = String(payload.title || '').trim()
      if (!title) throw new CrewError('title_required', '新建方案需要标题')
      if (title.length > 200) throw new CrewError('title_too_long', '标题过长（最多 200 字）')
      const status = payload.status === undefined ? 'draft' : normalizePlanStatus(payload.status, '')
      if (!STATUS_BY_KIND.plans.includes(status)) throw new CrewError('invalid_status', `方案不支持状态 ${String(payload.status)}`)
      const tasks = normalizeList(payload.tasks)
      const dependsOn = normalizeList(payload.dependsOn)
      const moduleName = String(payload.module || '').trim()
      const slug = String(payload.slug || '').trim().replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || slugify(title, 'plan')
      const body = `# ${title}\n\n${String(payload.description || payload.body || '').trim() || '（待补充方案说明）'}\n`
      for (let attempt = 0; attempt < 50; attempt++) {
        const id = await this.#nextId(rootReal, 'plans', 'P')
        const rel = `plans/${id}-${slug}.md`
        const text = replaceFrontmatterFields(body, {
          id, title, status,
          ...(moduleName ? { module: moduleName } : {}),
          ...(tasks.length ? { tasks } : {}),
          ...(dependsOn.length ? { dependsOn } : {}),
          createdAt: today(),
        })
        try {
          await this.#createExclusive(rootReal, rel, text)
          return { id, file: rel, status, tasks, dependsOn, created: true }
        } catch (err) {
          if (err && err.code === 'EEXIST') continue
          throw err
        }
      }
      throw new CrewError('id_allocation_failed', '无法分配唯一的方案编号，请重试', 409)
    })
  }

  async deleteItem(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const rawKind = String(payload.kind || '')
      const kind = ({ issue: 'issues', plan: 'plans', task: 'tasks' })[rawKind] || rawKind
      if (!['issues', 'plans', 'tasks'].includes(kind)) {
        throw new CrewError('delete_not_supported', '只能手动删除 issues / plans / tasks 条目', 400)
      }
      const item = await this.#findItem(rootReal, kind, { id: payload.id, file: payload.file })
      const deletedId = String(item.data.id || String(payload.id || '').trim()).trim()
      const clean = async (file, fields) => {
        const next = replaceFrontmatterFields(file.text, fields)
        if (next !== file.text) await this.#writeAtomic(file.abs, next)
      }
      if (kind === 'tasks') {
        for (const plan of await this.#listKindFiles(rootReal, 'plans')) {
          const tasks = normalizeList(plan.data.tasks)
          if (tasks.includes(deletedId)) await clean(plan, { tasks: tasks.filter(id => id !== deletedId) })
        }
        for (const issue of await this.#listKindFiles(rootReal, 'issues')) {
          const tasks = normalizeList(issue.data.tasks)
          if (tasks.includes(deletedId)) await clean(issue, { tasks: tasks.filter(id => id !== deletedId) })
        }
        for (const other of await this.#listKindFiles(rootReal, 'tasks')) {
          if (other.rel === item.rel) continue
          const deps = normalizeList(other.data.dependsOn)
          if (deps.includes(deletedId)) await clean(other, { dependsOn: deps.filter(id => id !== deletedId) })
        }
      } else if (kind === 'plans') {
        for (const task of await this.#listKindFiles(rootReal, 'tasks')) {
          if (String(task.data.planId || '').trim() === deletedId) await clean(task, { planId: null })
        }
        for (const other of await this.#listKindFiles(rootReal, 'plans')) {
          if (other.rel === item.rel) continue
          const deps = normalizeList(other.data.dependsOn)
          if (deps.includes(deletedId)) await clean(other, { dependsOn: deps.filter(id => id !== deletedId) })
        }
      }
      await unlink(item.abs)
      await this.#syncSummaryUnlocked(rootReal)
      return { kind, id: String(item.data.id || String(payload.id || '').trim()), file: item.rel, deleted: true }
    })
  }

  async archiveItem(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const rawKind = String(payload.kind || '')
      const kind = ({ issue: 'issues', task: 'tasks' })[rawKind] || rawKind
      if (!['issues', 'tasks'].includes(kind)) {
        throw new CrewError('archive_not_supported', '只能归档 issues / tasks 条目', 400)
      }
      const item = await this.#findItem(rootReal, kind, { id: payload.id, file: payload.file })
      const id = String(item.data.id || String(payload.id || '').trim()).trim()
      const nextText = replaceFrontmatterFields(item.text, { archived: true, archivedAt: today() })
      await this.#writeFileUnlocked(rootReal, item.rel, nextText)
      return { kind, id, file: item.rel, archived: true }
    })
  }

  async appendDecision(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      await this.#requireProjectDir(rootReal)
      const title = String(payload.title || '').trim()
      if (!title) throw new CrewError('title_required', '请填写决策标题')
      if (title.length > 200) throw new CrewError('title_too_long', '标题过长（最多 200 字）')
      const status = payload.status === undefined ? 'accepted' : String(payload.status)
      if (!['proposed', 'accepted'].includes(status)) throw new CrewError('invalid_status', '新决策状态只能是 proposed 或 accepted')
      const levelInput = payload.level ?? payload.enforcement ?? payload.strength
      const level = levelInput === undefined ? 'standard' : normalizeDecisionLevel(levelInput, '')
      if (!level) throw new CrewError('invalid_decision_level', `决策执行力度无效：${String(levelInput)}（允许：strict 严格执行 / standard 规范 / advisory 建议）`)
      let featureRef = normalizeList(payload.feature ?? payload.featureId ?? payload.features)[0] || ''
      const scopeInput = payload.scope ?? payload.appliesTo ?? payload.target
      const scopeExplicit = scopeInput !== undefined && scopeInput !== null && String(scopeInput).trim() !== ''
      const scope = scopeExplicit ? normalizeDecisionScope(scopeInput, featureRef, '') : normalizeDecisionScope('', featureRef)
      if (!scope) throw new CrewError('invalid_decision_scope', `决策适用范围无效：${String(scopeInput)}（允许：global 全局 / feature 特定功能）`)
      if (scope === 'feature') featureRef = await this.#validateDecisionFeature(rootReal, featureRef)
      else featureRef = ''

      let old = null
      const supersedes = payload.supersedes ? String(payload.supersedes).trim() : ''
      if (supersedes) old = await this.#findItem(rootReal, 'decisions', { id: supersedes })

      const rawBody = String(payload.body || '').trim()
      const body = rawBody
        ? (rawBody.startsWith('#') ? rawBody : `# ${title}\n\n${rawBody}`)
        : `# ${title}\n\n（待补充背景、决定与后果）`
      for (let attempt = 0; attempt < 50; attempt++) {
        const id = await this.#nextId(rootReal, 'decisions', 'D')
        const rel = `decisions/${id}-${slugify(title, 'decision')}.md`
        const text = replaceFrontmatterFields(`${body}\n`, {
          id, title, status, date: today(),
          level, scope,
          ...(scope === 'feature' ? { feature: featureRef } : {}),
          ...(supersedes ? { supersedes } : {}),
        })
        try {
          await this.#createExclusive(rootReal, rel, text)
        } catch (err) {
          if (err && err.code === 'EEXIST') continue
          throw err
        }
        let superseded = null
        if (old) {
          const oldId = String(old.data.id || supersedes)
          if (String(old.data.status || '') !== 'superseded') {
            await this.#writeFileUnlocked(rootReal, old.rel, replaceFrontmatterFields(old.text, { status: 'superseded' }))
          }
          superseded = oldId
        }
        return { id, file: rel, status, level, scope, feature: featureRef, supersedes: superseded }
      }
      throw new CrewError('id_allocation_failed', '无法分配唯一的决策编号，请重试', 409)
    })
  }

  // Manual user edit of a decision rule (title, body, enforcement level and
  // scope). AI tools deliberately do not expose this method; only the human
  // decision editor invokes project.updateDecision.
  async updateDecision(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const hasOwn = key => Object.prototype.hasOwnProperty.call(payload || {}, key)
      const item = await this.#findItem(rootReal, 'decisions', { id: payload.id, file: payload.file })
      const oldTitle = String(item.data.title || '').trim() || item.name.replace(/\.(md|markdown)$/i, '')
      const title = hasOwn('title') ? String(payload.title || '').trim() : oldTitle
      if (!title) throw new CrewError('title_required', '请填写决策标题')
      if (title.length > 200) throw new CrewError('title_too_long', '标题过长（最多 200 字）')
      let status
      if (hasOwn('status')) {
        status = normalizeDecisionStatus(payload.status, '')
        if (!status) throw new CrewError('invalid_status', `决策状态无效：${String(payload.status)}（允许：accepted / proposed / superseded / rejected）`)
      } else {
        status = normalizeDecisionStatus(item.data.status)
      }
      let level
      if (hasOwn('level')) {
        level = normalizeDecisionLevel(payload.level, '')
        if (!level) throw new CrewError('invalid_decision_level', `决策执行力度无效：${String(payload.level)}（允许：strict 严格执行 / standard 规范 / advisory 建议）`)
      } else {
        level = normalizeDecisionLevel(item.data.level ?? item.data.enforcement ?? item.data.strength)
      }
      const oldFeatureRef = normalizeList(item.data.feature ?? item.data.featureId ?? item.data.features)[0] || ''
      let featureRef = hasOwn('feature') ? (normalizeList(payload.feature ?? payload.featureId)[0] || '') : oldFeatureRef
      const scopeInput = hasOwn('scope') ? payload.scope : (item.data.scope ?? item.data.appliesTo ?? item.data.target)
      const scopeExplicit = scopeInput !== undefined && scopeInput !== null && String(scopeInput).trim() !== ''
      const scope = scopeExplicit ? normalizeDecisionScope(scopeInput, featureRef, '') : normalizeDecisionScope('', featureRef)
      if (!scope) throw new CrewError('invalid_decision_scope', `决策适用范围无效：${String(scopeInput)}（允许：global 全局 / feature 特定功能）`)
      if (scope === 'feature') featureRef = await this.#validateDecisionFeature(rootReal, featureRef)
      else featureRef = ''

      const existingBody = splitFrontmatter(item.text).body
      let bodyText
      if (hasOwn('body')) {
        const raw = String(payload.body || '').trim()
        bodyText = raw ? (/^\s*#\s+/.test(raw) ? raw : `# ${title}\n\n${raw}`) : `# ${title}\n\n（待补充规则内容）`
      } else {
        const trimmed = existingBody.replace(/^\r?\n/, '')
        bodyText = title !== oldTitle && /^\s*#\s+.*$/m.test(trimmed)
          ? trimmed.replace(/^\s*#\s+.*$/m, `# ${title}`)
          : trimmed
      }
      const fields = {
        title, status, level, scope,
        feature: scope === 'feature' ? featureRef : null,
        date: item.data.date ?? today(),
        updatedAt: today(),
      }
      const withFrontmatter = replaceFrontmatterFields(item.text, fields)
      const frontMatch = withFrontmatter.match(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)/)
      const nextText = frontMatch
        ? `${frontMatch[1]}${/^\r?\n/.test(bodyText) ? '' : '\n'}${bodyText}`
        : bodyText
      await this.#writeFileUnlocked(rootReal, item.rel, nextText)
      const id = String(item.data.id || payload.id || '').trim() || item.name.replace(/\.(md|markdown)$/i, '')
      return { id, file: item.rel, updated: true, status, level, scope, feature: featureRef }
    })
  }

  // Manual deletion of a decision. AI tools never expose this operation.
  async deleteDecision(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const item = await this.#findItem(rootReal, 'decisions', { id: payload.id, file: payload.file })
      await unlink(item.abs)
      await this.#syncSummaryUnlocked(rootReal)
      return { id: String(item.data.id || payload.id || '').trim(), file: item.rel, deleted: true }
    })
  }

  async upsertTask(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      await this.#requireProjectDir(rootReal)
      const hasStatus = payload.status !== undefined
      const status = hasStatus ? normalizeTaskStatus(payload.status, '') : 'todo'
      if (!STATUS_BY_KIND.tasks.includes(status)) throw new CrewError('invalid_status', `任务状态无效（允许：${STATUS_BY_KIND.tasks.join(' / ')}）`)
      const hasPriority = payload.priority !== undefined
      const priority = hasPriority ? String(payload.priority) : 'medium'
      if (!TASK_PRIORITIES.includes(priority)) throw new CrewError('invalid_priority', '任务优先级只能是 low / medium / high')
      let progress
      if (payload.progress !== undefined) {
        if (payload.progress === null || String(payload.progress).trim() === '') progress = null
        else {
          const n = Number(payload.progress)
          if (!Number.isFinite(n) || n < 0 || n > 100) throw new CrewError('invalid_progress', '任务进度必须是 0–100 的数字')
          progress = Math.round(n)
        }
      }

      // R02 re-review: explicit IDs are normalized ONCE before validation,
      // lookup and allocation. " T-001 " and "T-001" denote the same task.
      const requestedId = payload.id !== undefined && payload.id !== null ? String(payload.id).trim() : ''
      if (requestedId && (!/^[A-Za-z0-9_-]{1,80}$/.test(requestedId) || /[\\/]/.test(requestedId))) {
        throw new CrewError('invalid_id', '任务 id 只能包含字母、数字、下划线和连字符（1-80 字符）')
      }
      let existing = null
      if (requestedId) {
        try { existing = await this.#findItem(rootReal, 'tasks', { id: requestedId }) } catch (err) { if (!(err instanceof CrewError) || err.code !== 'item_not_found') throw err }
      }
      if (existing) {
        const oldTitle = String(existing.data.title || '')
        const nextTitle = payload.title !== undefined && String(payload.title).trim() ? String(payload.title).trim() : oldTitle
        const fmMatch = existing.text.match(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)([\s\S]*)$/)
        let front = fmMatch ? fmMatch[1] : `---\n---\n\n`
        let body = fmMatch ? fmMatch[2] : existing.text
        if (payload.description !== undefined) body = `# ${nextTitle}\n\n${String(payload.description || '').trim()}\n`
        else if (nextTitle !== oldTitle) body = body.replace(/^#\s+.*$/m, `# ${nextTitle}`)
        let text = front + body
        // R20: defaults are for new tasks only. Updates merge explicitly
        // supplied fields and leave status/priority/assignee untouched otherwise.
        const fields = { title: nextTitle }
        if (hasStatus) fields.status = status
        if (hasPriority) fields.priority = priority
        if (payload.assignee !== undefined) fields.assignee = String(payload.assignee || '')
        if (payload.roomId !== undefined) fields.roomId = String(payload.roomId || '')
        if (payload.planId !== undefined) fields.planId = String(payload.planId || '').trim()
        if (payload.dependsOn !== undefined) fields.dependsOn = normalizeList(payload.dependsOn)
        if (payload.progress !== undefined) fields.progress = progress
        text = replaceFrontmatterFields(text, fields)
        await this.#writeFileUnlocked(rootReal, existing.rel, text)
        const savedId = String(existing.data.id || requestedId).trim()
        // Moving a task to another plan (or detaching it) also drops the
        // reverse link from any other plan's explicit tasks list, otherwise
        // the overview would keep showing it under the old plan as well.
        if (payload.planId !== undefined) {
          const previousPlanId = String(existing.data.planId || '').trim()
          const nextPlanId = String(payload.planId || '').trim()
          if (nextPlanId !== previousPlanId) {
            for (const plan of await this.#listKindFiles(rootReal, 'plans')) {
              const planId = String(plan.data.id || '').trim()
              const planTasks = normalizeList(plan.data.tasks)
              if (planId !== nextPlanId && planTasks.includes(savedId)) {
                await this.#writeAtomic(plan.abs, replaceFrontmatterFields(plan.text, { tasks: planTasks.filter(id => id !== savedId) }))
              }
            }
          }
        }
        return { id: savedId, file: existing.rel, created: false }
      }

      const title = String(payload.title || '').trim()
      if (!title) throw new CrewError('title_required', '新建任务需要标题')
      if (title.length > 200) throw new CrewError('title_too_long', '标题过长（最多 200 字）')
      const body = `# ${title}\n\n${String(payload.description || '').trim() || '（待补充说明与验收标准）'}\n`
      for (let attempt = 0; attempt < 50; attempt++) {
        const id = requestedId || await this.#nextId(rootReal, 'tasks', 'T')
        const rel = `tasks/${id}-${slugify(title, 'task')}.md`
        const text = replaceFrontmatterFields(body, {
          id, title, status, priority,
          ...(payload.assignee !== undefined ? { assignee: String(payload.assignee || '') } : {}),
          ...(payload.roomId !== undefined ? { roomId: String(payload.roomId || '') } : {}),
          ...(payload.createdBy !== undefined ? { createdBy: String(payload.createdBy || '') } : {}),
          ...(payload.planId !== undefined ? { planId: String(payload.planId || '').trim() } : {}),
          ...(payload.dependsOn !== undefined ? { dependsOn: normalizeList(payload.dependsOn) } : {}),
          ...(payload.progress !== undefined && progress !== null ? { progress } : {}),
          createdAt: today(),
        })
        try {
          await this.#createExclusive(rootReal, rel, text)
          return { id, file: rel, created: true }
        } catch (err) {
          if (err && err.code === 'EEXIST') {
            if (requestedId) throw new CrewError('item_exists', `已存在同 id 或同路径的任务文件：${id}`, 409)
            continue
          }
          throw err
        }
      }
      throw new CrewError('id_allocation_failed', '无法分配唯一的任务编号，请重试', 409)
    })
  }

  async createDoc(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      await this.#requireProjectDir(rootReal)
      const kind = ['features', 'plans', 'docs'].includes(String(payload.kind || 'docs')) ? String(payload.kind || 'docs') : 'docs'
      const title = String(payload.title || '').trim()
      if (!title) throw new CrewError('title_required', '新建文档需要标题')
      if (title.length > 200) throw new CrewError('title_too_long', '标题过长（最多 200 字）')
      const slug = String(payload.slug || '').trim().replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'doc'
      const prefix = kind === 'features' ? 'F' : kind === 'plans' ? 'P' : 'D'
      const planStatus = kind === 'plans' ? (payload.status === undefined ? 'draft' : normalizePlanStatus(payload.status, '')) : ''
      if (kind === 'plans' && !STATUS_BY_KIND.plans.includes(planStatus)) throw new CrewError('invalid_status', `方案不支持状态 ${String(payload.status)}`)
      const planTasks = kind === 'plans' ? normalizeList(payload.tasks) : []
      const planDependsOn = kind === 'plans' ? normalizeList(payload.dependsOn) : []
      const moduleName = String(payload.module || '').trim()
      for (let attempt = 0; attempt < 50; attempt++) {
        const id = await this.#nextId(rootReal, kind, prefix)
        const rel = `${kind}/${id}-${slug}.md`
        const text = replaceFrontmatterFields(`# ${title}\n\n${String(payload.description || '').trim() || '（待补充）'}\n`, {
          id, title, ...(kind === 'docs' ? {} : { status: kind === 'features' ? 'planned' : planStatus }),
          ...(kind === 'plans' && planTasks.length ? { tasks: planTasks } : {}),
          ...(kind === 'plans' && planDependsOn.length ? { dependsOn: planDependsOn } : {}),
          ...(kind === 'plans' && moduleName ? { module: moduleName } : {}),
          ...(kind === 'plans' ? { createdAt: today() } : {}),
        })
        try {
          await this.#createExclusive(rootReal, rel, text)
          return { id, file: rel, created: true }
        } catch (err) {
          if (err && err.code === 'EEXIST') continue
          throw err
        }
      }
      throw new CrewError('id_allocation_failed', '无法分配唯一的文档编号，请重试', 409)
    })
  }

  // Create or update a structured feature block ("功能块") and, when a new
  // version supersedes older feature(s), archive those old versions and point
  // them at the new one. Never touches anything outside .project/features/.
  async saveFeature(workspacePath, payload = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      await this.#requireProjectDir(rootReal)
      const hasOwn = key => Object.prototype.hasOwnProperty.call(payload || {}, key)
      const existing = (payload.id || payload.file)
        ? await this.#findItem(rootReal, 'features', { id: payload.id, file: payload.file })
        : null
      const existingBody = existing ? splitFrontmatter(existing.text).body : ''
      const title = String((hasOwn('title') ? payload.title : existing && existing.data.title) || '').trim()
      if (!title) throw new CrewError('title_required', '功能块需要标题')
      if (title.length > 200) throw new CrewError('title_too_long', '标题过长（最多 200 字）')
      let status
      if (hasOwn('status')) {
        status = normalizeFeatureStatus(payload.status, '')
        if (!status) throw new CrewError('invalid_status', `功能不支持状态 ${String(payload.status)}（允许：${STATUS_BY_KIND.features.join(' / ')}）`)
      } else {
        status = existing ? normalizeFeatureStatus(existing.data.status, 'planned') : 'done'
      }
      const version = hasOwn('version')
        ? normalizeFeatureVersion(payload.version)
        : normalizeFeatureVersion(existing ? (existing.data.version ?? existing.data.release) : '1')
      const modules = hasOwn('modules')
        ? normalizeList(payload.modules)
        : hasOwn('module') ? normalizeList(payload.module)
          : existing ? normalizeList(existing.data.modules ?? existing.data.module ?? existing.data.tags) : []
      const files = hasOwn('files')
        ? normalizeList(payload.files)
        : existing ? normalizeList(existing.data.files ?? existing.data.paths) : []
      const related = hasOwn('related')
        ? normalizeList(payload.related)
        : existing ? normalizeList(existing.data.related ?? existing.data.relations ?? existing.data.links ?? existing.data.refs) : []
      const supersedes = hasOwn('supersedes')
        ? normalizeList(payload.supersedes)
        : existing ? normalizeList(existing.data.supersedes ?? existing.data.replaces ?? existing.data.previous ?? existing.data.previousVersion) : []

      const sectionAliases = {
        description: ['功能描述', '功能说明', '描述'],
        implementation: ['实现方法', '实现说明', '实现'],
        relatedContent: ['关联内容', '关联'],
        notes: ['处理说明', '处理方式', '为什么这么处理', '说明'],
      }
      const readExistingSection = key => {
        for (const heading of sectionAliases[key]) {
          const text = extractBodySection(existingBody, heading)
          if (text) return text
        }
        return ''
      }
      const sectionTouched = Object.keys(sectionAliases).some(key => hasOwn(key))
      const canonicalHeadings = new Set(Object.values(sectionAliases).flat())
      const existingSections = parseMarkdownSections(existingBody)
      const hasCanonicalSection = existingSections.some(s => canonicalHeadings.has(s.title))
      const extraSections = hasCanonicalSection ? existingSections.filter(s => !canonicalHeadings.has(s.title)) : []
      const legacyBody = existing ? featureBodyText(existingBody) : ''
      const description = hasOwn('description')
        ? String(payload.description || '').trim()
        : existing ? (readExistingSection('description') || legacyBody) : ''
      const implementation = hasOwn('implementation')
        ? String(payload.implementation || '').trim()
        : existing ? readExistingSection('implementation') : ''
      const relatedContent = hasOwn('relatedContent')
        ? String(payload.relatedContent || '').trim()
        : existing ? readExistingSection('relatedContent') : ''
      const notes = hasOwn('notes')
        ? String(payload.notes || '').trim()
        : existing ? readExistingSection('notes') : ''
      let summary = hasOwn('summary')
        ? String(payload.summary || '').trim().slice(0, 4000)
        : existing ? (String(existing.data.summary || existing.data.intro || '').trim() || featureSummaryFromBody(existingBody)) : ''
      if (!summary) summary = featureSummaryFromBody(description)

      const featureFiles = await this.#listKindFiles(rootReal, 'features')
      const normRef = value => String(value || '').trim().replace(/\\/g, '/').replace(/^\.project\//, '').replace(/^\.\//, '')
      const existingId = existing ? String(existing.data.id || '').trim() : ''
      const existingFile = existing ? normRef(existing.rel) : ''
      const archiveTargets = []
      for (const ref of supersedes) {
        const key = normRef(ref)
        if (!key) continue
        if (existing && (key === existingId || key === existingFile || key === existing.name || key === existing.name.replace(/\.(md|markdown)$/i, ''))) {
          throw new CrewError('feature_supersedes_self', '功能块不能取代自己', 400)
        }
        const hit = featureFiles.find(f => {
          if (existing && f.rel === existing.rel) return false
          const id = String(f.data.id || '').trim()
          const rel = normRef(f.rel)
          return id === key || rel === key || rel === `features/${key}` || f.name === key
            || f.name.replace(/\.(md|markdown)$/i, '') === key || f.name.startsWith(`${key}-`)
        })
        if (!hit) throw new CrewError('feature_supersedes_not_found', `找不到被取代的旧版本功能：${String(ref)}`, 400)
        if (!archiveTargets.some(t => t.rel === hit.rel)) archiveTargets.push(hit)
      }

      let bodyText
      if (existing && !sectionTouched) {
        bodyText = existingBody
        if (String(existing.data.title || '').trim() !== title) {
          if (/^\s*#\s+.*$/m.test(bodyText)) bodyText = bodyText.replace(/^\s*#\s+.*$/m, `# ${title}`)
          else bodyText = `# ${title}\n\n${featureBodyText(bodyText)}`.trimEnd() + '\n'
        }
      } else {
        const parts = [`# ${title}`]
        if (description) parts.push('## 功能描述', description)
        if (implementation) parts.push('## 实现方法', implementation)
        if (relatedContent) parts.push('## 关联内容', relatedContent)
        if (notes) parts.push('## 处理说明', notes)
        for (const section of extraSections) parts.push(`## ${section.title}`, section.content)
        if (parts.length === 1) parts.push('', '（待补充功能描述）')
        bodyText = `${parts.join('\n\n')}\n`
      }

      const fields = {
        title, status, version, modules, summary, files,
        related: related.length ? related : null,
        supersedes: supersedes.length ? supersedes : null,
        updatedAt: today(),
      }
      let savedId = existingId
      let savedFile = existing ? existing.rel : ''
      let created = false
      const archived = archiveTargets.map(t => String(t.data.id || t.rel))
      // Transactional commit: every overwritten/created file is recorded so a
      // failure in any later archive write or in the final SUMMARY sync rolls
      // the whole operation back to the pre-call state.
      const rollback = []
      try {
        if (existing) {
          if (!savedId) savedId = existing.name.replace(/\.(md|markdown)$/i, '')
          const withFrontmatter = replaceFrontmatterFields(existing.text, fields)
          const frontMatch = withFrontmatter.match(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)/)
          const nextText = frontMatch
            ? `${frontMatch[1]}${/^\r?\n/.test(bodyText) ? '' : '\n'}${bodyText}`
            : bodyText
          rollback.push({ kind: 'restore', abs: existing.abs, text: existing.text })
          await this.#writeAtomic(existing.abs, nextText)
        } else {
          const createFields = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== undefined))
          for (let attempt = 0; attempt < 50; attempt++) {
            savedId = await this.#nextId(rootReal, 'features', 'F')
            savedFile = `features/${savedId}-${slugify(title, 'feature')}.md`
            const text = replaceFrontmatterFields(bodyText, { id: savedId, ...createFields, createdAt: today() })
            const resolved = await this.#resolveSafe(rootReal, savedFile)
            await mkdir(dirname(resolved.abs), { recursive: true })
            try {
              await writeFile(resolved.abs, text, { encoding: 'utf8', flag: 'wx' })
              rollback.push({ kind: 'delete', abs: resolved.abs })
              created = true
              break
            } catch (err) {
              if (err && err.code === 'EEXIST') continue
              throw err
            }
          }
          if (!created) throw new CrewError('id_allocation_failed', '无法分配唯一的功能编号，请重试', 409)
        }
        for (const target of archiveTargets) {
          rollback.push({ kind: 'restore', abs: target.abs, text: target.text })
          await this.#writeAtomic(target.abs, replaceFrontmatterFields(target.text, {
            archived: true, archivedAt: today(), supersededBy: savedId,
          }))
        }
        await this.#syncSummaryUnlocked(rootReal)
      } catch (err) {
        const rollbackFailures = []
        for (const entry of rollback.slice().reverse()) {
          try {
            if (entry.kind === 'delete') await unlink(entry.abs)
            else await this.#writeAtomic(entry.abs, entry.text)
          } catch (rollbackErr) { rollbackFailures.push(rollbackErr) }
        }
        if (rollbackFailures.length) {
          try { err.rollbackFailures = rollbackFailures.map(e => String(e && e.message || e)) } catch { /* ignore */ }
        }
        try { await this.#syncSummaryUnlocked(rootReal) } catch { /* summary heals on next sync */ }
        throw err
      }
      return { id: savedId, file: savedFile, created, status, version, modules, summary, supersedes, archived }
    })
  }

  async #readFixedOptional(rootReal, rel) {
    try {
      const target = await this.#resolveSafe(rootReal, rel)
      const st = await lstat(target.abs)
      if (st.isSymbolicLink()) throw new CrewError('symlink_not_allowed', `不接受符号链接：${rel}`, 400)
      if (!st.isFile()) throw new CrewError('invalid_path', `不是普通文件：${rel}`, 400)
      if (st.size > MAX_READ_BYTES) return { exists: true, text: '' }
      return { exists: true, text: await readFile(target.abs, 'utf8') }
    } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'project_not_initialized')) return { exists: false, text: '' }
      throw err
    }
  }

  async #collectOrganizeState(rootReal) {
    const info = await this.#scan(rootReal)
    if (!info.initialized) throw new CrewError('project_not_initialized', '项目尚未初始化 .project，请先点击「初始化 .project」', 409)
    const projectDir = join(rootReal, '.project')
    const readme = await this.#readFixedOptional(rootReal, 'README.md')
    const yaml = await this.#readFixedOptional(rootReal, 'project.yaml')
    const guides = {}
    const hashes = {}
    // Include existence in the preview fingerprint: a missing file and an
    // existing empty file must not hash identically.
    const hash = (exists, text) => createHash('sha256').update(exists ? 'file\0' : 'missing\0').update(String(text || '')).digest('hex')
    hashes['README.md'] = hash(readme.exists, readme.text)
    hashes['project.yaml'] = hash(yaml.exists, yaml.text)
    for (const kind of PROJECT_GUIDE_KINDS) {
      const rel = folderGuidePath(kind)
      const found = await this.#readFixedOptional(rootReal, rel)
      guides[kind] = { path: rel, exists: found.exists, text: found.text, generatedGuide: isGeneratedFolderGuide(found.text) }
      hashes[rel] = hash(found.exists, found.text)
    }
    return {
      info, projectDir, rootReadme: readme.text, projectYaml: yaml.text,
      yamlExists: yaml.exists, readmeExists: readme.exists, guides, hashes,
    }
  }

  async inspectOrganizeDocs(workspacePath) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    const state = await this.#collectOrganizeState(rootReal)
    return {
      workspacePath: rootReal, name: state.info.manifest.name,
      templateVersion: state.info.manifest.templateVersion, templateLatest: PROJECT_TEMPLATE_VERSION,
      templateOutdated: state.info.manifest.templateVersion < PROJECT_TEMPLATE_VERSION,
      notes: state.info.manifest.notes || '',
      rootReadme: state.rootReadme, projectYaml: state.projectYaml,
      guides: Object.fromEntries(PROJECT_GUIDE_KINDS.map(kind => [kind, {
        path: state.guides[kind].path,
        exists: state.guides[kind].exists,
        generatedGuide: state.guides[kind].generatedGuide,
        current: state.guides[kind].exists && state.guides[kind].text === projectGuideContent(kind),
        legacyUserFile: state.guides[kind].exists && !state.guides[kind].generatedGuide,
      }])),
      hashes: state.hashes,
    }
  }

  async setProjectNotes(workspacePath, notes) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const state = await this.#collectOrganizeState(rootReal)
      if (typeof notes !== 'string') throw new CrewError('invalid_notes', '项目笔记必须是字符串')
      if (notes.length > 60000) throw new CrewError('notes_too_long', '项目笔记过长（最多 60000 字）', 413)
      let yamlText = state.yamlExists ? state.projectYaml : defaultProjectYaml(state.info.manifest.name)
      yamlText = updateProjectYamlFields(yamlText, { notes })
      const yamlTarget = await this.#resolveSafe(rootReal, 'project.yaml')
      await this.#writeAtomic(yamlTarget.abs, yamlText)
      await this.#syncSummaryUnlocked(rootReal)
      return this.#scan(rootReal)
    })
  }

  async setManifestName(workspacePath, name) {
    const clean = String(name || '').trim().slice(0, 120)
    if (!clean) throw new CrewError('project_name_required', '请填写项目名称')
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      let pdir
      try { pdir = await this.#requireProjectDir(rootReal) } catch (err) {
        if (err instanceof CrewError && err.code === 'project_not_initialized') return { updated: false, initialized: false, name: clean }
        throw err
      }
      const yaml = await this.#readFixedOptional(rootReal, 'project.yaml')
      if (!yaml.exists) return { updated: false, initialized: true, name: clean }
      const parsed = parseYaml(yaml.text) || {}
      const previous = String(parsed.name || '')
      const next = updateProjectYamlFields(yaml.text, { name: clean })
      if (next !== yaml.text) {
        const yamlTarget = await this.#resolveSafe(rootReal, 'project.yaml')
        await this.#writeAtomic(yamlTarget.abs, next)
        try { await this.#syncSummaryUnlocked(rootReal) } catch { /* summary heals on next sync */ }
      }
      return { updated: true, initialized: true, previous, name: clean }
    })
  }

  async #ensureSummaryDirectory(rootReal) {
    const target = await this.#resolveSafe(rootReal, 'summaries')
    let st = null
    try { st = await lstat(target.abs) } catch (err) { if (err.code !== 'ENOENT') throw err }
    if (st) {
      if (st.isSymbolicLink() || await isLinkOrReparsePoint(target.abs) || !st.isDirectory()) {
        throw new CrewError('symlink_not_allowed', '.project/summaries 必须是项目内的真实目录（不接受符号链接/目录联接）', 400)
      }
    } else {
      await mkdir(target.abs, { recursive: false })
    }
    const real = await realpath(target.abs)
    if (!isInside(target.projectDir, real) || !sameCanonicalPath(real, target.abs)) {
      throw new CrewError('symlink_not_allowed', '.project/summaries 超出项目目录或属于别名', 400)
    }
    return target
  }

  // AI-only room history storage. These files are deliberately hidden from
  // project UI counts/docs but remain readable through readFile and the model
  // handoff prompt.
  async writeGroupSummary(workspacePath, payload = {}) {
    const filename = String(payload.filename || '')
    if (!/^[A-Za-z0-9._-]+\.md$/.test(filename)) throw new CrewError('invalid_filename', '群聊总结文件名无效')
    const content = String(payload.content || '')
    if (!content.trim()) throw new CrewError('invalid_content', '群聊总结内容不能为空')
    if (Buffer.byteLength(content, 'utf8') > MAX_WRITE_BYTES) throw new CrewError('content_too_large', '群聊总结内容过大', 413)
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const info = await this.#scan(rootReal)
      if (!info.initialized) throw new CrewError('project_not_initialized', '项目尚未初始化 .project，无法归档群聊总结', 409)
      await this.#ensureSummaryDirectory(rootReal)
      const rel = `summaries/${filename}`
      const target = await this.#resolveSafe(rootReal, rel)
      let exists = false
      try { await lstat(target.abs); exists = true } catch (err) { if (err.code !== 'ENOENT') throw err }
      if (exists) throw new CrewError('item_exists', `群聊总结已存在：${rel}`, 409)
      await this.#writeAtomic(target.abs, content)
      return { path: rel, size: Buffer.byteLength(content, 'utf8') }
    })
  }

  // Compensating cleanup for a summary that finished writing after the
  // maintenance task was invalidated by a state reset. Only Crew-owned
  // summaries/<file>.md paths are accepted; links and traversal stay rejected
  // through the same safe resolution as writeGroupSummary.
  async removeGroupSummary(workspacePath, relPath) {
    const rel = String(relPath || '')
    if (!/^summaries\/[A-Za-z0-9._-]+\.md$/.test(rel)) throw new CrewError('invalid_summary_path', '群聊总结路径无效，拒绝清理')
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const target = await this.#resolveSafe(rootReal, rel)
      let st = null
      try { st = await lstat(target.abs) } catch (err) { if (err.code === 'ENOENT') return { path: rel, removed: false }; throw err }
      if (st.isSymbolicLink() || await isLinkOrReparsePoint(target.abs) || !st.isFile()) {
        throw new CrewError('symlink_not_allowed', '群聊总结归档不是项目内的普通文件，拒绝清理', 400)
      }
      await unlink(target.abs)
      return { path: rel, removed: true }
    })
  }

  async applyOrganizedDocs(workspacePath, plan = {}) {
    const rootReal = await this.resolveWorkspace(workspacePath)
    return withWorkspaceLock(rootReal, async () => {
      const state = await this.#collectOrganizeState(rootReal)
      const expected = plan && plan.expectedHashes && typeof plan.expectedHashes === 'object' && !Array.isArray(plan.expectedHashes)
        ? plan.expectedHashes : null
      if (!expected) throw new CrewError('organize_preview_required', '请先生成整理预览并确认后再应用', 400)
      const actualKeys = Object.keys(state.hashes).sort()
      const expectedKeys = Object.keys(expected).sort()
      if (expectedKeys.length !== actualKeys.length || expectedKeys.some((key, i) => key !== actualKeys[i])) {
        throw new CrewError('organize_preview_invalid', '整理预览校验信息不完整或已失效，请重新点击「整理文档」生成预览', 409)
      }
      for (const key of actualKeys) {
        if (typeof expected[key] !== 'string' || expected[key] !== state.hashes[key]) {
          throw new CrewError('organize_preview_stale', '项目文档在预览后已发生变化，请重新点击「整理文档」生成预览', 409)
        }
      }
      const notes = typeof plan.notes === 'string' ? plan.notes : state.info.manifest.notes || ''
      if (notes.length > 60000) throw new CrewError('notes_too_long', '项目笔记过长（最多 60000 字）', 413)

      // Preflight every path before creating the backup or touching any file.
      // #resolveSafe validates all existing ancestors and rejects symlinks or
      // Windows junctions; the final component is checked separately so we
      // never follow or replace a linked README/project.yaml.
      const resolveTarget = async rel => {
        const target = await this.#resolveSafe(rootReal, rel)
        let st = null
        try { st = await lstat(target.abs) } catch (err) { if (err.code !== 'ENOENT') throw err }
        if (st) {
          if (st.isSymbolicLink() || await isLinkOrReparsePoint(target.abs)) throw new CrewError('symlink_not_allowed', `不接受符号链接/目录联接：${rel}`, 400)
          if (!st.isFile()) throw new CrewError('invalid_path', `目标不是普通文件：${rel}`, 400)
        }
        return { ...target, exists: Boolean(st) }
      }
      const readmeTarget = await resolveTarget('README.md')
      const yamlTarget = await resolveTarget('project.yaml')
      const summaryTarget = await resolveTarget(SUMMARY_FILE)
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '') + `-${++writeSeq}`
      const guidePlans = []
      for (const kind of PROJECT_GUIDE_KINDS) {
        const rel = folderGuidePath(kind)
        const target = await resolveTarget(rel)
        const guide = state.guides[kind]
        let move = null
        if (guide.exists && !guide.generatedGuide) {
          for (let n = 0; n < 100; n++) {
            const targetRel = `${kind}/README-user-${stamp}${n ? `-${n}` : ''}.md`
            const candidate = await this.#resolveSafe(rootReal, targetRel)
            let exists = true
            try { await lstat(candidate.abs) } catch (err) { if (err.code === 'ENOENT') exists = false; else throw err }
            if (!exists) { move = { from: rel, to: targetRel, fromAbs: target.abs, toAbs: candidate.abs }; break }
          }
          if (!move) throw new CrewError('organize_move_target_unavailable', '找不到可用的旧 README 重命名目标，请重试', 409)
        }
        guidePlans.push({ kind, rel, target, text: projectGuideContent(kind), move })
      }

      const backupBaseTarget = await this.#resolveSafe(rootReal, '.backup')
      let backupBaseSt = null
      try { backupBaseSt = await lstat(backupBaseTarget.abs) } catch (err) { if (err.code !== 'ENOENT') throw err }
      if (backupBaseSt && (backupBaseSt.isSymbolicLink() || await isLinkOrReparsePoint(backupBaseTarget.abs) || !backupBaseSt.isDirectory())) {
        throw new CrewError(backupBaseSt.isSymbolicLink() || await isLinkOrReparsePoint(backupBaseTarget.abs) ? 'symlink_not_allowed' : 'invalid_path', '.project/.backup 必须是项目内真实目录，不能是符号链接/目录联接或文件', 400)
      }
      const backupBaseCreated = !backupBaseSt
      let backupTarget = null
      for (let n = 0; n < 100; n++) {
        const rel = `.backup/organize-${stamp}${n ? `-${n}` : ''}`
        const candidate = await this.#resolveSafe(rootReal, rel)
        let exists = true
        try { await lstat(candidate.abs) } catch (err) { if (err.code === 'ENOENT') exists = false; else throw err }
        if (!exists) { backupTarget = { ...candidate, rel }; break }
      }
      if (!backupTarget) throw new CrewError('organize_backup_target_unavailable', '找不到可用的备份目录，请重试', 409)

      const yamlBase = state.yamlExists ? state.projectYaml : defaultProjectYaml(state.info.manifest.name)
      const yamlNext = updateProjectYamlFields(yamlBase, {
        templateVersion: PROJECT_TEMPLATE_VERSION,
        notes,
        ...(plan && typeof plan.name === 'string' && plan.name.trim() ? { name: plan.name.trim().slice(0, 120) } : {}),
      })
      const backupEntries = []
      if (state.readmeExists) backupEntries.push(['README.md', state.rootReadme])
      if (state.yamlExists) backupEntries.push(['project.yaml', state.projectYaml])
      for (const kind of PROJECT_GUIDE_KINDS) {
        if (state.guides[kind].exists) backupEntries.push([state.guides[kind].path, state.guides[kind].text])
      }

      // Rollback journal: snapshot every project file the migration may
      // replace, create, delete or move. On any failure every snapshot is
      // restored and the backup subtree created by this attempt is removed.
      const journal = new Map()
      const remember = async abs => {
        if (journal.has(abs)) return
        let exists = false
        let content = ''
        try {
          const st = await lstat(abs)
          if (st.isSymbolicLink() || await isLinkOrReparsePoint(abs) || !st.isFile()) throw new CrewError('symlink_not_allowed', '目标不是可恢复的普通文件', 400)
          exists = true
          content = await readFile(abs, 'utf8')
        } catch (err) {
          if (err.code !== 'ENOENT') throw err
        }
        journal.set(abs, { exists, content })
      }
      let backupBaseMade = false
      let backupDirMade = false
      try {
        if (!backupBaseSt) {
          await mkdir(backupBaseTarget.abs, { recursive: false })
          backupBaseMade = true
          const baseReal = await realpath(backupBaseTarget.abs)
          if (!isInside(state.projectDir, baseReal)) throw new CrewError('symlink_not_allowed', '备份目录超出项目目录（不接受符号链接/目录联接）', 400)
        }
        await mkdir(backupTarget.abs, { recursive: false })
        backupDirMade = true
        const backupReal = await realpath(backupTarget.abs)
        if (!isInside(state.projectDir, backupReal)) throw new CrewError('symlink_not_allowed', '备份目录超出项目目录（不接受符号链接/目录联接）', 400)

        for (const [rel, text] of backupEntries) {
          const target = await this.#resolveSafe(rootReal, `${backupTarget.rel}/${rel}`)
          await mkdir(dirname(target.abs), { recursive: true })
          await this.#writeAtomic(target.abs, text)
        }

        for (const guide of guidePlans) {
          if (!guide.move) continue
          await remember(guide.move.fromAbs)
          await remember(guide.move.toAbs)
          await rename(guide.move.fromAbs, guide.move.toAbs)
        }
        for (const guide of guidePlans) {
          await remember(guide.target.abs)
          await this.#writeAtomic(guide.target.abs, guide.text)
        }
        await remember(readmeTarget.abs)
        await this.#writeAtomic(readmeTarget.abs, PROJECT_README_TEMPLATE)
        await remember(yamlTarget.abs)
        await this.#writeAtomic(yamlTarget.abs, yamlNext)

        await remember(summaryTarget.abs)
        await this.#syncSummaryUnlocked(rootReal)
        return {
          overview: await this.#scan(rootReal),
          backupDir: `.project/${backupTarget.rel}`,
          movedLegacyFiles: guidePlans.filter(g => g.move).map(g => ({ from: g.move.from, to: g.move.to })),
          templateVersion: PROJECT_TEMPLATE_VERSION,
          notes,
        }
      } catch (err) {
        const rollbackFailures = []
        for (const [abs, snap] of journal) {
          try {
            if (snap.exists) {
              await mkdir(dirname(abs), { recursive: true })
              await fsp.writeFile(abs, snap.content, 'utf8')
            } else {
              try { await fsp.unlink(abs) } catch (e) { if (e.code !== 'ENOENT') throw e }
            }
          } catch (e) {
            rollbackFailures.push(`${abs}: ${String(e && e.message || e)}`)
          }
        }
        if (!rollbackFailures.length && (backupDirMade || backupBaseMade)) {
          try {
            if (backupDirMade) await fsp.rm(backupTarget.abs, { recursive: true, force: true })
            if (backupBaseMade) {
              try { await fsp.rmdir(backupBaseTarget.abs) } catch { /* .backup has other contents */ }
            }
          } catch (e) {
            rollbackFailures.push(`backup cleanup: ${String(e && e.message || e)}`)
          }
        }
        if (rollbackFailures.length) {
          try { err.rollbackFailures = rollbackFailures } catch { /* ignore */ }
        }
        throw err
      }
    })
  }

  async execute(command, payload = {}) {
    switch (command) {
      case 'project.overview': return this.overview(payload.path)
      case 'project.init': return this.ensureInit(payload.path, { name: payload.name })
      case 'project.write': {
        const file = await this.writeFile(payload.path, payload.file, payload.content)
        return { file, overview: await this.overview(payload.path) }
      }
      case 'project.saveFeature': {
        const result = await this.saveFeature(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.status': {
        const result = await this.updateStatus(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.createIssue': {
        const result = await this.createIssue(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.updateIssue': {
        const result = await this.updateIssue(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.recordIssueFix': {
        const result = await this.recordIssueFix(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.resolveIssueTest': {
        const result = await this.resolveIssueTest(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.createPlan': {
        const result = await this.createPlan(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.updatePlan': {
        const result = await this.updatePlan(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.deleteItem':
      case 'project.delete':
      case 'project.removeItem': {
        const result = await this.deleteItem(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.archiveItem':
      case 'project.archive': {
        const result = await this.archiveItem(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.appendDecision': {
        const result = await this.appendDecision(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.updateDecision': {
        const result = await this.updateDecision(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.deleteDecision': {
        const result = await this.deleteDecision(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.upsertTask': {
        const result = await this.upsertTask(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.createDoc': {
        const result = await this.createDoc(payload.path, payload)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.syncSummary': {
        const result = await this.syncSummary(payload.path)
        return { result, overview: await this.overview(payload.path) }
      }
      case 'project.setNotes': {
        const overview = await this.setProjectNotes(payload.path, payload.notes)
        return { result: { notes: overview.manifest.notes || '' }, overview }
      }
      default: throw new CrewError('unknown_project_command', `未知的项目命令：${String(command)}`)
    }
  }
}
