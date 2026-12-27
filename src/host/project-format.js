// Project knowledge format helpers: a dependency-free YAML subset parser for
// frontmatter/project.yaml, a deterministic brief renderer, and the default
// .project/README.md editing rules for new projects.
import { PROJECT_README_TEMPLATE, PROJECT_TEMPLATE_VERSION } from './project-templates.js'
export const ITEM_KINDS = ['features', 'issues', 'plans', 'decisions', 'tasks', 'docs']
export const SUMMARY_FILE = 'SUMMARY.md'
export const SUMMARY_BEGIN = '<!-- CREW:SUMMARY:BEGIN -->'
export const SUMMARY_END = '<!-- CREW:SUMMARY:END -->'

export const STATUS_BY_KIND = {
  features: ['planned', 'building', 'done', 'dropped'],
  issues: ['open', 'scheduled', 'on_hold', 'fixing', 'testing', 'fixed'],
  plans: ['draft', 'active', 'done', 'dropped', 'superseded'],
  decisions: ['proposed', 'accepted', 'superseded', 'rejected'],
  tasks: ['todo', 'doing', 'testing', 'done'],
}

export const ISSUE_STATUSES = STATUS_BY_KIND.issues
export const ISSUE_STATUS_LABELS = {
  open: '待修复',
  scheduled: '已排期',
  on_hold: '挂起',
  fixing: '修复中',
  testing: '送测',
  fixed: '已修复',
}
const ISSUE_STATUS_ALIASES = {
  '待修复': 'open', todo: 'open', new: 'open', reopened: 'open',
  '已排期': 'scheduled', scheduled: 'scheduled', planned: 'scheduled',
  '挂起': 'on_hold', hold: 'on_hold', 'on-hold': 'on_hold', blocked: 'on_hold', wontfix: 'on_hold', dropped: 'on_hold',
  '修复中': 'fixing', in_progress: 'fixing', 'in-progress': 'fixing', doing: 'fixing', fixing: 'fixing',
  '送测': 'testing', in_test: 'testing', submitted: 'testing', review: 'testing', testing: 'testing',
  '已修复': 'fixed', done: 'fixed', fixed: 'fixed', resolved: 'fixed', closed: 'fixed',
}

export const ISSUE_TYPES = ['bug', 'optimization', 'security', 'performance', 'other']
export const ISSUE_TYPE_LABELS = {
  bug: 'Bug',
  optimization: '优化',
  security: '安全',
  performance: '性能',
  other: '其他',
}
const ISSUE_TYPE_ALIASES = {
  bug: 'bug', '缺陷': 'bug', '问题': 'bug',
  optimization: 'optimization', '优化': 'optimization', improve: 'optimization', enhancement: 'optimization',
  security: 'security', '安全': 'security',
  performance: 'performance', '性能': 'performance',
  other: 'other', '其他': 'other', '其它': 'other',
}

export const ISSUE_SEVERITIES = ['low', 'medium', 'high', 'critical']
export const ISSUE_SEVERITY_LABELS = { low: '低', medium: '中', high: '高', critical: '严重' }
const ISSUE_SEVERITY_ALIASES = {
  '低': 'low', low: 'low', minor: 'low',
  '中': 'medium', medium: 'medium', normal: 'medium',
  '高': 'high', high: 'high', major: 'high',
  '严重': 'critical', critical: 'critical', blocker: 'critical', urgent: 'critical',
}

export const PROBLEM_SEVERITIES = ['blocker', 'critical', 'medium', 'low']
export const PROBLEM_SEVERITY_LABELS = { blocker: '阻断', critical: '严重', medium: '中等', low: '一般' }
const PROBLEM_SEVERITY_ALIASES = {
  blocker: 'blocker', '阻断': 'blocker', '阻断级': 'blocker', p0: 'blocker',
  critical: 'critical', '严重': 'critical', '高': 'critical', high: 'critical', p1: 'critical',
  medium: 'medium', '中等': 'medium', '中': 'medium', p2: 'medium',
  low: 'low', '一般': 'low', '低': 'low', normal: 'low', p3: 'low',
}

export const PLAN_STATUS_LABELS = {
  draft: '草案', active: '进行中', done: '已完成', dropped: '已放弃', superseded: '已被取代',
}
export const DECISION_LEVELS = ['strict', 'standard', 'advisory']
export const DECISION_LEVEL_LABELS = { strict: '严格执行', standard: '规范', advisory: '建议' }
const DECISION_LEVEL_ALIASES = {
  '严格执行': 'strict', strict: 'strict', must: 'strict', required: 'strict',
  '规范': 'standard', standard: 'standard', norm: 'standard', normal: 'standard', default: 'standard',
  '建议': 'advisory', advisory: 'advisory', suggestion: 'advisory', suggest: 'advisory', recommended: 'advisory',
}
export const DECISION_SCOPES = ['global', 'feature']
export const DECISION_SCOPE_LABELS = { global: '全局', feature: '功能' }
const DECISION_SCOPE_ALIASES = {
  '全局': 'global', '全局规则': 'global', global: 'global', all: 'global',
  '功能': 'feature', '特定功能': 'feature', '功能规则': 'feature', feature: 'feature', 'feature-specific': 'feature',
}
export const DECISION_STATUS_LABELS = { accepted: '已生效', proposed: '提议中', superseded: '已被取代', rejected: '已拒绝' }
const DECISION_STATUS_ALIASES = {
  '已生效': 'accepted', '生效中': 'accepted', '已采纳': 'accepted', accepted: 'accepted', active: 'accepted',
  '提议中': 'proposed', '待定': 'proposed', proposed: 'proposed', draft: 'proposed', pending: 'proposed',
  '已被取代': 'superseded', superseded: 'superseded', replaced: 'superseded',
  '已拒绝': 'rejected', rejected: 'rejected',
}
export const FEATURE_STATUS_LABELS = {
  planned: '规划中', building: '实现中', done: '已实现', dropped: '已放弃',
}
const FEATURE_STATUS_ALIASES = {
  '规划中': 'planned', plan: 'planned', todo: 'planned', pending: 'planned',
  '实现中': 'building', building: 'building', doing: 'building', active: 'building', in_progress: 'building', 'in-progress': 'building',
  '已实现': 'done', '已完成': 'done', done: 'done', completed: 'done', fixed: 'done',
  '已放弃': 'dropped', dropped: 'dropped', canceled: 'dropped', cancelled: 'dropped',
}
export const TASK_STATUSES = STATUS_BY_KIND.tasks
export const TASK_STATUS_LABELS = { todo: '未开始', doing: '开发中', testing: '测试中', done: '已完成' }
const TASK_STATUS_ALIASES = {
  '未开始': 'todo', todo: 'todo', pending: 'todo', blocked: 'todo',
  '开发中': 'doing', doing: 'doing', in_progress: 'doing', 'in-progress': 'doing',
  '测试中': 'testing', testing: 'testing', qa: 'testing', review: 'testing',
  '已完成': 'done', done: 'done', completed: 'done',
}
export const FIX_RESULT_LABELS = { pending: '待验证', passed: '已通过', failed: '未通过' }
const FIX_RESULT_ALIASES = {
  '待验证': 'pending', pending: 'pending', '待测': 'pending',
  '已通过': 'passed', passed: 'passed', pass: 'passed', '通过': 'passed',
  '未通过': 'failed', failed: 'failed', fail: 'failed', '不通过': 'failed',
}

function normalizedFrom(value, allowed, aliases, fallback) {
  const raw = String(value ?? '').trim()
  if (!raw) return fallback
  const lower = raw.toLowerCase()
  if (allowed.includes(lower)) return lower
  const hit = aliases[raw] || aliases[lower]
  return hit && allowed.includes(hit) ? hit : fallback
}

export function normalizeIssueStatus(value, fallback = 'open') {
  return normalizedFrom(value, ISSUE_STATUSES, ISSUE_STATUS_ALIASES, fallback)
}
export function normalizeTaskStatus(value, fallback = 'todo') {
  return normalizedFrom(value, TASK_STATUSES, TASK_STATUS_ALIASES, fallback)
}
export function normalizePlanStatus(value, fallback = 'draft') {
  return normalizedFrom(value, STATUS_BY_KIND.plans, {}, fallback)
}
export function normalizeDecisionLevel(value, fallback = 'standard') {
  return normalizedFrom(value, DECISION_LEVELS, DECISION_LEVEL_ALIASES, fallback)
}
export function normalizeDecisionScope(value, featureRef = '', fallback = 'global') {
  const raw = String(value == null ? '' : value).trim()
  if (!raw) return String(featureRef || '').trim() ? 'feature' : fallback
  return normalizedFrom(raw, DECISION_SCOPES, DECISION_SCOPE_ALIASES, fallback)
}
export function normalizeDecisionStatus(value, fallback = 'accepted') {
  return normalizedFrom(value, ['accepted', 'proposed', 'superseded', 'rejected'], DECISION_STATUS_ALIASES, fallback)
}
export function normalizeFeatureStatus(value, fallback = 'planned') {
  return normalizedFrom(value, STATUS_BY_KIND.features, FEATURE_STATUS_ALIASES, fallback)
}
export function normalizeFeatureVersion(value) {
  const raw = String(value == null ? '' : value).trim().replace(/^v(?=\d)/i, '')
  return raw || '1'
}
export function isFeatureArchived(item) {
  const v = item && item.archived
  return v === true || String(v).toLowerCase() === 'true'
}
// Legacy feature files have a plain H1 + prose body; strip only the H1 so the
// prose stays readable in the feature block.
export function featureBodyText(body) {
  return String(body ?? '').replace(/\r\n/g, '\n').replace(/^\s*#\s+.*(?:\n+|$)/, '').trim()
}
export function featureSummaryFromBody(body) {
  const lines = featureBodyText(body).split('\n').map(line => line.trim())
  const picked = []
  for (const line of lines) {
    if (!line) { if (picked.length) break; continue }
    if (/^#{1,6}\s/.test(line)) { if (picked.length) break; continue }
    picked.push(line.replace(/^[-*]\s+/, '').replace(/^\d+[.)]\s+/, '').replace(/[*_`]/g, ''))
    if (picked.join(' ').length >= 180) break
  }
  return picked.join(' ').slice(0, 240).trim()
}
export function parseMarkdownSections(body) {
  const lines = String(body ?? '').replace(/\r\n/g, '\n').split('\n')
  const sections = []
  let current = null
  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*$/)
    if (heading) {
      if (current) sections.push({ title: current.title, content: current.lines.join('\n').trim() })
      current = { title: heading[1].trim(), lines: [] }
      continue
    }
    if (current) current.lines.push(line)
  }
  if (current) sections.push({ title: current.title, content: current.lines.join('\n').trim() })
  return sections
}
export function normalizeIssueType(value, fallback = 'bug') {
  return normalizedFrom(value, ISSUE_TYPES, ISSUE_TYPE_ALIASES, fallback)
}
export function normalizeSeverity(value, fallback = 'medium') {
  return normalizedFrom(value, ISSUE_SEVERITIES, ISSUE_SEVERITY_ALIASES, fallback)
}
export function normalizeProblemSeverity(value, fallback = 'medium') {
  return normalizedFrom(value, PROBLEM_SEVERITIES, PROBLEM_SEVERITY_ALIASES, fallback)
}
export function problemSeverityFromIssue(issueSeverity) {
  const severity = normalizeSeverity(issueSeverity)
  if (severity === 'critical') return 'blocker'
  if (severity === 'high') return 'critical'
  if (severity === 'medium') return 'medium'
  return 'low'
}
export function normalizeFixResult(value, fallback = 'pending') {
  const allowed = Object.keys(FIX_RESULT_LABELS)
  return normalizedFrom(value, allowed, FIX_RESULT_ALIASES, fallback)
}

export function normalizeList(value) {
  if (value == null) return []
  const parts = Array.isArray(value)
    ? value.flatMap(v => normalizeList(v))
    : String(value).split(/[,，、;；\n]+/)
  const out = []
  for (const part of parts) {
    const s = String(part ?? '').trim().replace(/^`+|`+$/g, '').trim()
    if (s && !out.includes(s)) out.push(s)
  }
  return out
}

// Fix-round summaries and notes live in single Markdown bullet fields
// (`- 摘要：…` / `- 备注：…`). Fold line breaks to spaces so multi-line input
// survives the next overview parse instead of being cut at its first line.
export function normalizeFixText(value) {
  return String(value ?? '').replace(/\r\n?/g, '\n').replace(/\s*\n+\s*/g, ' ').trim()
}

export function extractBodySection(body, heading) {
  const lines = String(body ?? '').replace(/\r\n/g, '\n').split('\n')
  const wanted = String(heading || '').trim().toLowerCase()
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^##\s+(.+?)\s*$/)
    if (!m) continue
    if (start >= 0) return lines.slice(start, i).join('\n').trim()
    if (m[1].toLowerCase() === wanted) start = i + 1
  }
  return start >= 0 ? lines.slice(start).join('\n').trim() : ''
}

export function parseTaskChecklist(body) {
  let done = 0
  let total = 0
  for (const line of String(body ?? '').split(/\r?\n/)) {
    const m = line.match(/^\s*[-*]\s+\[([ xX])\]\s+/)
    if (!m) continue
    total += 1
    if (m[1].toLowerCase() === 'x') done += 1
  }
  return { done, total }
}

export function taskCompletionOf(task) {
  if (task && task.progress !== undefined && task.progress !== null && String(task.progress).trim() !== '') {
    const value = Number(task.progress)
    if (Number.isFinite(value)) return Math.max(0, Math.min(100, Math.round(value)))
  }
  const status = normalizeTaskStatus(task && task.status)
  if (status === 'done') return 100
  const list = parseTaskChecklist(task && task.body)
  if (list.total > 0) return Math.round((list.done / list.total) * 100)
  return status === 'testing' ? 80 : status === 'doing' ? 50 : 0
}

export function parseFixRounds(body) {
  const lines = String(body ?? '').replace(/\r\n/g, '\n').split('\n')
  const rounds = []
  let current = null
  const flush = () => {
    if (!current) return
    current.resultLabel = FIX_RESULT_LABELS[current.result] || '待验证'
    rounds.push(current)
    current = null
  }
  for (const line of lines) {
    const heading = line.match(/^###\s*第\s*(\d+)\s*轮(?:\s*[·|—-]\s*(.*))?\s*$/)
    if (heading) {
      flush()
      const rest = String(heading[2] || '')
      const date = rest.match(/\d{4}-\d{2}-\d{2}/)
      current = {
        round: Number(heading[1]), date: date ? date[0] : '',
        summary: '', files: [], result: 'pending', resultLabel: '待验证', note: '',
      }
      continue
    }
    if (!current) continue
    if (/^#{1,2}\s+/.test(line)) { flush(); continue }
    const bullet = line.match(/^\s*[-*]?\s*(修复摘要|摘要|涉及文件|文件|结果|备注|说明|状态)\s*[：:]\s*(.*)$/)
    if (!bullet) continue
    const key = bullet[1]
    const value = bullet[2].trim()
    if (key === '摘要' || key === '修复摘要') current.summary = value
    else if (key === '涉及文件' || key === '文件') current.files = normalizeList(value)
    else if (key === '结果') {
      const noteMatch = value.match(/^(.+?)\s*(?:·|—|--)\s*(.+)$/)
      current.result = normalizeFixResult(noteMatch ? noteMatch[1] : value, 'pending')
      if (noteMatch) current.note = noteMatch[2].trim()
    } else if (key === '备注' || key === '说明') current.note = value
    else if (key === '状态') current.status = normalizeIssueStatus(value, '')
  }
  flush()
  return rounds
}

export function normalizeIssueProblems(raw) {
  const list = Array.isArray(raw) ? raw : []
  const out = []
  for (const entry of list) {
    if (typeof entry === 'string') {
      const parts = entry.split(/[|｜]/).map(s => s.trim())
      if (parts.length < 2) continue
      const status = normalizeIssueStatus(parts[1], '')
      const severity = parts[2] ? normalizeProblemSeverity(parts[2], '') : ''
      if (parts[0] && status) out.push({ title: parts[0], status, ...(severity ? { severity } : {}) })
      continue
    }
    if (!entry || typeof entry !== 'object') continue
    const title = String(entry.title || entry.name || entry.id || '').trim()
    const status = normalizeIssueStatus(entry.status, '')
    const severity = entry.severity === undefined ? '' : normalizeProblemSeverity(entry.severity, '')
    if (title && status) out.push({ title, status, ...(severity ? { severity } : {}) })
  }
  return out
}

export function parseIssueProblems(body) {
  const lines = String(body ?? '').replace(/\r\n/g, '\n').split('\n')
  const out = []
  let inSection = false
  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*$/)
    if (heading) {
      inSection = ['问题状态', '子问题状态', '问题修复状态'].includes(heading[1].trim())
      continue
    }
    if (!inSection) continue
    const trimmed = line.trim()
    if (!trimmed) continue
    if (trimmed.startsWith('|')) {
      const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
      if (cells.length < 2) continue
      if (cells.some(cell => /^-{2,}$/.test(cell.replace(/:/g, '')))) continue
      if (/^(问题|子问题|编号|问题摘要)$/.test(cells[0]) && /^状态$/.test(cells[1])) continue
      const status = normalizeIssueStatus(cells[1], '')
      const severity = cells[2] ? normalizeProblemSeverity(cells[2], '') : ''
      if (cells[0] && status) out.push({ title: cells[0], status, ...(severity ? { severity } : {}) })
      continue
    }
    const item = trimmed.match(/^[-*]\s+(.+?)\s*[：|｜]\s*(.+)$/)
    if (item) {
      const status = normalizeIssueStatus(item[2], '')
      if (status) out.push({ title: item[1].trim(), status })
    }
  }
  return out
}

export function renderFixRounds(rounds) {
  const list = Array.isArray(rounds) ? rounds : []
  const lines = ['## 修复记录', '']
  for (let i = 0; i < list.length; i++) {
    const round = list[i] || {}
    const number = Number.isInteger(Number(round.round)) ? Number(round.round) : i + 1
    lines.push(`### 第 ${number} 轮${round.date ? ` · ${round.date}` : ''}`)
    lines.push('')
    lines.push(`- 摘要：${normalizeFixText(round.summary) || '（未填写）'}`)
    const files = normalizeList(round.files)
    lines.push(`- 涉及文件：${files.length ? files.map(f => `\`${f}\``).join('、') : '（未记录）'}`)
    const result = normalizeFixResult(round.result, 'pending')
    const note = normalizeFixText(round.note)
    lines.push(`- 结果：${FIX_RESULT_LABELS[result]}${note ? ` · ${note}` : ''}`)
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

export function replaceFixRoundsSection(body, rounds) {
  const src = String(body ?? '').replace(/\r\n/g, '\n')
  const lines = src.split('\n')
  let start = -1
  let end = lines.length
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s+修复记录\s*$/.test(lines[i])) { start = i; continue }
    if (start >= 0 && i > start && /^##\s+/.test(lines[i])) { end = i; break }
  }
  const section = renderFixRounds(rounds)
  if (start >= 0) {
    const before = lines.slice(0, start)
    const after = lines.slice(end)
    return `${[...before, ...section.split('\n'), ...(after.length ? ['', ...after] : [])].join('\n').trimEnd()}\n`
  }
  return `${`${src.trimEnd()}\n\n${section}`.trimEnd()}\n`
}

export const DEFAULT_PROJECT_README = PROJECT_README_TEMPLATE

export function defaultProjectYaml(name, opts = {}) {
  const lines = [
    `name: ${formatYamlScalar(name || '未命名项目')}`,
    `description: ${formatYamlScalar(opts.description === undefined ? '由 DSH Crew 初始化的项目知识目录' : opts.description)}`,
    `templateVersion: ${Number.isInteger(Number(opts.templateVersion)) && Number(opts.templateVersion) >= 0 ? Number(opts.templateVersion) : PROJECT_TEMPLATE_VERSION}`,
    `notes: ${formatYamlScalar(typeof opts.notes === 'string' ? opts.notes : '')}`,
  ];
  return lines.join('\n') + '\n';
}

// ── tiny YAML subset ────────────────────────────────────────────────────────
function stripComment(text) {
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === quote && text[i - 1] !== '\\') quote = null
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(0, i).trimEnd()
  }
  return text.trimEnd()
}

export function parseYamlScalar(raw) {
  const s = String(raw == null ? '' : raw).trim()
  if (!s) return ''
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try { return JSON.parse(s) } catch { return s.slice(1, -1) }
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return s.slice(1, -1).replace(/''/g, "'")
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim()
    if (!inner) return []
    const out = []
    let cur = ''; let quote = null
    for (const ch of inner) {
      if (quote) { cur += ch; if (ch === quote) quote = null; continue }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue }
      if (ch === ',') { out.push(parseYamlScalar(cur)); cur = ''; continue }
      cur += ch
    }
    if (cur.trim()) out.push(parseYamlScalar(cur))
    return out
  }
  if (s === 'true') return true
  if (s === 'false') return false
  if (s === 'null' || s === '~') return null
  return s
}

export function parseYaml(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
    .map(raw => { const m = raw.match(/^( *)(.*)$/); return { indent: m[1].length, text: stripComment(m[2]) } })
    .filter(l => l.text.trim() !== '' && !l.text.trim().startsWith('#'))
  if (!lines.length) return {}
  let i = 0
  function isSeq(item) { return item.text === '-' || item.text.startsWith('- ') }
  function parseNode(indent) {
    if (i >= lines.length) return null
    return isSeq(lines[i]) ? parseSeq(lines[i].indent) : parseMap(lines[i].indent)
  }
  function parseMap(indent) {
    const obj = {}
    while (i < lines.length && lines[i].indent === indent && !isSeq(lines[i])) {
      const line = lines[i]
      const colon = line.text.indexOf(':')
      if (colon < 0) { i++; continue }
      const key = line.text.slice(0, colon).trim()
      const rest = line.text.slice(colon + 1).trim()
      i++
      if (rest !== '') obj[key] = parseYamlScalar(rest)
      else if (i < lines.length && lines[i].indent > indent) obj[key] = parseNode(lines[i].indent)
      else obj[key] = null
    }
    return obj
  }
  function parseSeq(indent) {
    const arr = []
    while (i < lines.length && lines[i].indent === indent && isSeq(lines[i])) {
      const line = lines[i]
      const rest = line.text === '-' ? '' : line.text.slice(2).trim()
      i++
      if (rest === '') {
        if (i < lines.length && lines[i].indent > indent) arr.push(parseNode(lines[i].indent))
        else arr.push(null)
        continue
      }
      const colon = rest.indexOf(':')
      if (colon > 0 && !/^["']/.test(rest)) {
        const obj = {}
        const key = rest.slice(0, colon).trim()
        const val = rest.slice(colon + 1).trim()
        if (val !== '') obj[key] = parseYamlScalar(val)
        else if (i < lines.length && lines[i].indent > indent && isSeq(lines[i])) obj[key] = parseNode(lines[i].indent)
        else if (i < lines.length && lines[i].indent > indent) obj[key] = parseNode(lines[i].indent)
        else obj[key] = null
        if (i < lines.length && lines[i].indent > indent && !isSeq(lines[i])) Object.assign(obj, parseMap(lines[i].indent))
        arr.push(obj)
      } else {
        arr.push(parseYamlScalar(rest))
      }
    }
    return arr
  }
  const out = parseNode(lines[0].indent)
  return out && typeof out === 'object' && !Array.isArray(out) ? out : {}
}

export function splitFrontmatter(text) {
  const m = String(text ?? '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!m) return { data: {}, body: String(text ?? ''), hasFrontmatter: false }
  const parsed = parseYaml(m[1])
  return { data: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}, body: m[2], hasFrontmatter: true }
}

export function formatYamlScalar(value) {
  if (value == null) return ''
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (Array.isArray(value)) return `[${value.map(formatYamlScalar).join(', ')}]`
  const s = String(value)
  if (s === '') return '""'
  if (/[\r\n\t]/.test(s) || /^[\s]|[\s]$|[:#\[\]{},&*!|>'"%@`]|^[-?]/.test(s) || /^(true|false|null|~)$/.test(s)) return JSON.stringify(s)
  return s
}

export function replaceFrontmatterFields(text, fields) {
  const src = String(text ?? '')
  const m = src.match(/^(---\r?\n)([\s\S]*?)(\r?\n---\r?\n?)([\s\S]*)$/)
  if (!m) {
    const added = Object.entries(fields).map(([k, v]) => `${k}: ${formatYamlScalar(v)}`).join('\n')
    return `---\n${added}\n---\n\n${src}`
  }
  let front = m[2]
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue
    if (value === null) {
      front = front.replace(new RegExp(`^${key}:.*\\r?\\n?`, 'm'), '')
      continue
    }
    const line = `${key}: ${formatYamlScalar(value)}`
    const re = new RegExp(`^${key}:.*$`, 'm')
    if (re.test(front)) front = front.replace(re, () => line)
    else front = `${front}\n${line}`
  }
  return `${m[1]}${front}${m[3]}${m[4]}`
}

// ── brief / summary ─────────────────────────────────────────────────────────
export function activeItems(kind, item) {
  const st = String(item.status || '').toLowerCase()
  if (kind === 'features') return !isFeatureArchived(item) && ['planned', 'building', 'done'].includes(normalizeFeatureStatus(st))
  if (kind === 'issues') return normalizeIssueStatus(st) !== 'fixed'
  if (kind === 'plans') return ['draft', 'active', 'proposed'].includes(st)
  if (kind === 'decisions') return normalizeDecisionStatus(st) === 'accepted'
  if (kind === 'tasks') return normalizeTaskStatus(st) !== 'done'
  return true
}

export function renderSummary({ manifest, items, generatedAt = new Date() }) {
  const m = manifest || {}
  const its = items || {}
  const list = kind => Array.isArray(its[kind]) ? its[kind] : []
  const lines = []
  lines.push(SUMMARY_BEGIN)
  lines.push('# 项目摘要')
  lines.push('')
  lines.push(`> 由 dsh-crew 工具生成于 ${new Date(generatedAt).toISOString()}，请勿手改；下次同步会覆盖本块。`)
  lines.push('> 真相源是 `.project/` 下的原始文件；本文件只是供员工按需读取的派生摘要与索引。')
  lines.push('')
  lines.push('## 项目')
  lines.push('')
  lines.push(`- 名称：${m.name || '未命名项目'}`)
  if (m.description) lines.push(`- 描述：${m.description}`)
  if (Number.isInteger(Number(m.templateVersion)) && Number(m.templateVersion) > 0) lines.push(`- 知识模板版本：${Number(m.templateVersion)}`)
  if (m.owner) lines.push(`- 负责人：${m.owner}`)
  if (Array.isArray(m.stack) && m.stack.length) lines.push(`- 技术栈：${m.stack.join(' · ')}`)
  if (m.knowledgeBasePath) lines.push(`- 资料库目录：\`${m.knowledgeBasePath}/\``)
  const projectNotes = typeof m.notes === 'string' ? m.notes.trim() : ''
  if (projectNotes) {
    lines.push('')
    lines.push('## 项目笔记')
    lines.push('')
    lines.push(projectNotes)
  }
  const modules = m.modules && typeof m.modules === 'object' && !Array.isArray(m.modules) ? Object.entries(m.modules) : []
  if (modules.length) {
    lines.push('')
    lines.push('## 模块')
    lines.push('')
    for (const [name, spec] of modules) {
      const info = spec && typeof spec === 'object' ? spec : {}
      const bits = [
        info.owner ? `负责人 ${info.owner}` : '',
        Array.isArray(info.paths) && info.paths.length ? `路径 ${info.paths.join(', ')}` : '',
        info.note || '',
      ].filter(Boolean)
      lines.push(`- **${name}**${bits.length ? ' — ' + bits.join('，') : ''}`)
    }
  }
  const section = (title, kind, formatter, limit) => {
    const active = list(kind).filter(it => activeItems(kind, it))
    lines.push('')
    lines.push(`## ${title}（${active.length}）`)
    lines.push('')
    if (!active.length) { lines.push('- 无'); return }
    for (const it of active.slice(0, limit)) lines.push(formatter(it))
    if (active.length > limit) lines.push(`- …另有 ${active.length - limit} 条，见 \`.project/${kind}/\``)
  }
  {
    const featureList = list('features').filter(it => activeItems('features', it))
    lines.push('')
    lines.push(`## 功能（${featureList.length}）`)
    lines.push('')
    if (!featureList.length) lines.push('- 无')
    for (const it of featureList.slice(0, 20)) {
      const status = normalizeFeatureStatus(it.status)
      const modules = normalizeList(it.modules ?? it.module ?? it.tags)
      const bits = [`v${normalizeFeatureVersion(it.version ?? it.release)}`, modules.length ? `模块 ${modules.join(' / ')}` : '']
        .filter(Boolean).join(' · ')
      lines.push(`- [${FEATURE_STATUS_LABELS[status] || '规划中'}] ${it.id || '?'} ${it.title || it.file}${bits ? ` · ${bits}` : ''}${it.owner ? `（${it.owner}）` : ''} — \`${it.file}\``)
    }
    if (featureList.length > 20) lines.push(`- …另有 ${featureList.length - 20} 条，见 \`.project/features/\``)
  }
  section('未处理问题', 'issues', it => {
    const status = normalizeIssueStatus(it.status)
    const rounds = Array.isArray(it.fixRounds) ? it.fixRounds.length : 0
    return `- [${ISSUE_STATUS_LABELS[status]}] ${it.id || '?'} ${it.title || it.file} · ${ISSUE_TYPE_LABELS[normalizeIssueType(it.type)]} · ${ISSUE_SEVERITY_LABELS[normalizeSeverity(it.severity)]}${rounds ? ` · 修复记录 ${rounds} 轮` : ''}${it.module ? ' · ' + it.module : ''} — \`${it.file}\``
  }, 12)
  section('进行中的方案', 'plans', it => `- [${it.status || 'active'}] ${it.id || '?'} ${it.title || it.file} — \`${it.file}\``, 10)
  const decisions = list('decisions').filter(it => activeItems('decisions', it)).slice(-6)
  lines.push('')
  lines.push('## 已定决策（最近）')
  lines.push('')
  if (!decisions.length) lines.push('- 无')
  for (const it of decisions) {
    const level = normalizeDecisionLevel(it.level ?? it.enforcement ?? it.strength)
    const featureRef = normalizeList(it.feature ?? it.featureId ?? it.features)[0] || ''
    const scope = normalizeDecisionScope(it.scope ?? it.appliesTo, featureRef)
    const scopeText = scope === 'feature' ? ` · 功能 ${featureRef || '未指定'}` : ''
    lines.push(`- [${DECISION_LEVEL_LABELS[level]}] ${it.id || '?'} ${it.title || it.file}${scopeText}${it.date ? '（' + it.date + '）' : ''} — \`${it.file}\``)
  }
  const tasks = list('tasks')
  const counts = { todo: 0, doing: 0, testing: 0, done: 0, other: 0 }
  for (const t of tasks) { if (counts[t.status] != null && t.status !== 'other') counts[t.status] += 1; else counts.other += 1 }
  lines.push('')
  lines.push(`## 任务卡索引（${tasks.length}）`)
  lines.push('')
  lines.push(`- 未开始 ${counts.todo} · 开发中 ${counts.doing} · 测试中 ${counts.testing} · 已完成 ${counts.done}`)
  const openTasks = tasks.filter(it => activeItems('tasks', it)).slice(0, 12)
  for (const it of openTasks) {
    const status = normalizeTaskStatus(it.status)
    const done = Number.isFinite(Number(it.completion)) ? Number(it.completion) : taskCompletionOf(it)
    lines.push(`- [${TASK_STATUS_LABELS[status]}] ${it.id || '?'} ${it.title || it.file} · ${done}%${it.assignee ? '（' + it.assignee + '）' : ''} — \`${it.file}\``)
  }
  if (!openTasks.length) lines.push('- 当前没有未完成任务卡')
  lines.push('')
  lines.push('## 文件索引')
  lines.push('')
  for (const kind of ITEM_KINDS) {
    const files = list(kind)
      .filter(it => !(kind === 'features' && isFeatureArchived(it)))
      .map(it => `\`${it.file}\``).join('、') || '无'
    lines.push(`- ${kind}/：${files}`)
  }
  lines.push(SUMMARY_END)
  return lines.join('\n') + '\n'
}
