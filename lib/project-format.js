// Project knowledge format helpers: a dependency-free YAML subset parser for
// frontmatter/project.yaml, a deterministic brief renderer, and the default
// .project/README.md editing rules for new projects.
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

export const DEFAULT_PROJECT_README = `# .project

由 DSH Crew 管理的项目知识目录。**这是真相源，不是缓存** —— 直接编辑这些文件是安全的。

## 目录

\`\`\`
.project/
├ project.yaml      项目骨架：名称、模块、负责人、工作区
├ README.md         本文件：项目知识的编辑规则
├ SUMMARY.md        工具生成的摘要（不要手改）
├ features/         业务功能（跨前后端，两端影响面各写一段）
├ issues/           问题清单：类型、严重程度、修复状态与逐轮修复记录
├ plans/            方案拓扑：关联任务与前置依赖
├ decisions/        决策（定了的事，只追加不改写）
├ tasks/            任务看板：未开始 / 开发中 / 测试中 / 已完成
└ docs/             用户文档与项目资料（不参与结构化状态流转）
\`\`\`

## 给员工和人的编辑规则

1. **谁能改**：员工和人读写同一份目录；界面上的问题、方案、任务都支持 AI 自动创建，也保留了手动新建和删除入口。
2. **issue 必须有结构化字段**：frontmatter 至少包含 \`id\`、\`title\`、\`status\`、\`type\`、\`severity\`；可选 \`module\`、\`files\`（涉及文件列表）、\`tasks\`（关联任务 id 列表）。\`type\` 使用 \`bug\` / \`optimization\` / \`security\` / \`performance\` / \`other\`；\`severity\` 使用 \`low\` / \`medium\` / \`high\` / \`critical\`。
3. **issue 修复状态**：只使用以下六种（frontmatter 写英文值，界面显示中文）：\`open\` 待修复、\`scheduled\` 已排期、\`on_hold\` 挂起、\`fixing\` 修复中、\`testing\` 送测、\`fixed\` 已修复。新建默认 \`open\`（待修复）。
4. **逐轮修复摘要**：问题每修一轮，都在正文 \`## 修复记录\` 下追加一个 \`### 第 N 轮 · YYYY-MM-DD\`，写明 \`- 摘要：\`、\`- 涉及文件：\`、\`- 结果：待验证/已通过/未通过（可附 \`· 备注\`）。不要覆盖上一轮记录；反复修改就保留多轮摘要，详情弹窗会逐轮展示。
5. **送测与退回**：开发完成并送测时，记录本轮摘要，把 \`status\` 设为 \`testing\`（送测）。送测未通过时把 \`status\` 改回 \`open\`（待修复），并把上一轮结果记为「未通过」；修复后开启下一轮，不要复用旧摘要。送测通过把 \`status\` 设为 \`fixed\`（已修复）。
5.1 **一份审核文档包含多个问题时的状态表**：在正文加入 \`## 问题状态\` 表格，每个子问题一行，状态取值为「待修复 / 已排期 / 挂起 / 修复中 / 送测 / 已修复」（也可写英文 \`open\` / \`scheduled\` / \`on_hold\` / \`fixing\` / \`testing\` / \`fixed\`）；严重程度取值为「阻断 / 严重 / 中等 / 一般」：

   \`\`\`markdown
   ## 问题状态

   | 问题 | 状态 | 严重程度 |
   | --- | --- | --- |
   | P1 普通会话选择器不显示 | 已修复 | 阻断 |
   | P2 版本元数据不一致 | 送测 | 严重 |
   | P3 枚举校验不足 | 待修复 | 中等 |
   \`\`\`

   界面信息块会把每个子问题显示为一格固定 40px 宽的进度条，从左向右按表格顺序排列：**已修复的格统一显示绿色**，**未修复的格按严重程度着色**（阻断=红色、严重=橘红、中等=橙色、一般=浅黄）。**复查或测试完成后，直接修改对应行的状态单元格**（例如把「送测」改成「已修复」或把「待修复」改成「送测」），保存文件后刷新项目概览即可生效；同时把 frontmatter 的总 \`status\` 同步为整份文档的最新状态。没有状态表时，进度条回退为 issue 总状态的单格，颜色按 issue 的总严重程度显示。
6. **代码审核先看 issue 状态**：审核代码前先查看相关 issue 的修复状态与修复轮次。只审核本轮已经进入「送测」或「已修复」的修改；尚未开始本轮修改的 issue（待修复 / 已排期 / 挂起 / 修复中）不要重复审核，也不要把上一轮已审核过的修复当成新改动再审一次。
7. **方案 plan 的格式**：frontmatter 使用 \`id\`、\`title\`、\`status\`（\`draft\` / \`active\` / \`done\` / \`dropped\` / \`superseded\`），并用 \`tasks: [T-001, T-002]\` 关联任务、\`dependsOn: [P-001]\` 表示前置方案。任务也可以用 \`planId\` 反向关联方案。方案以拓扑图展示，节点上显示关联任务的完成情况。
8. **任务 task 的格式**：frontmatter 使用 \`id\`、\`title\`、\`status\`、\`priority\`、\`assignee\`，可选 \`planId\`、\`dependsOn\`、\`progress\`（0–100）。状态只用四种：\`todo\` 未开始、\`doing\` 开发中、\`testing\` 测试中、\`done\` 已完成。正文里的 \`- [ ]\` / \`- [x]\` 清单会用于计算任务完成度；没有显式 \`progress\` 时按清单或状态估算。任务卡进度条按完成度从橙色过渡到绿色。
9. **测试中发现问题**：测试阶段发现缺陷或优化项时，新建 issue 并用 \`tasks: [当前任务 id]\` 关联任务（界面在任务卡上提供「新建问题」入口）；任务卡会显示关联 issue 的状态。
10. **方案失效**：把 \`status\` 改为 \`dropped\`，并在正文写清原因。
11. **决策只追加**：一旦 \`accepted\`，不要改正文；要推翻就新建一条并把旧的标为 \`superseded\`。
12. **docs 不参与状态流转**：\`docs/\` 是普通项目文档，没有 \`status\` 字段；不要为它调用 \`project.status\`。
13. **摘要块不手改**：\`SUMMARY.md\` 中 \`CREW:SUMMARY\` 标记之间的内容由工具生成，下次同步会覆盖；不要通过写文件接口改它。
14. **不越界**：只操作当前项目根目录内的 \`.project/\`；相对路径不允许跳出项目根，也不接受符号链接逃逸。
15. **项目知识不带走**：不把这里的业务事实写进员工个人记忆或通用技能包。
16. **删除**：issues / plans / tasks 都可以手动删除（界面卡片与详情里都有删除入口，AI 可用删除工具）；decisions 仍然只追加，不删除。
17. **归档**：issues 和 tasks 可以点「归档」而不是删除：工具在 frontmatter 写入 \`archived: true\`（以及 \`archivedAt\`），文件保留但不再出现在问题列表、任务看板、拓扑图和摘要计数里；需要恢复时把 \`archived\` 删除或改为 \`false\`。plans 仍使用删除/状态 \`dropped\`。

## 给 Agent 的约定

- 做业务功能前先读 \`SUMMARY.md\` / \`.project/features\` 与相关 \`decisions\`，不要只凭仓库代码反推业务规则；需要细节时再按需读取具体文件。
- 修改前说明要改哪个文件、为什么；修改后把结论同步回群聊。
- 修复 issue 时用结构化工具记录轮次摘要（不要只改 status）；审核前先确认 issue 状态，未开始本轮修改的不要重复审核。
- 员工跨项目时，只带自己的人设、记忆与技能包；进入新项目后从该项目自己的 \`.project/\` 重新读起。
`

export function defaultProjectYaml(name) {
  return `name: ${formatYamlScalar(name || '未命名项目')}\ndescription: 由 DSH Crew 初始化的项目知识目录\n`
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
  if (/^[\s]|[\s]$|[:#\[\]{},&*!|>'"%@`]|^[-?]/.test(s) || /^(true|false|null|~)$/.test(s)) return JSON.stringify(s)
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
  if (kind === 'features') return ['planned', 'building', 'active'].includes(st)
  if (kind === 'issues') return normalizeIssueStatus(st) !== 'fixed'
  if (kind === 'plans') return ['draft', 'active', 'proposed'].includes(st)
  if (kind === 'decisions') return st === 'accepted'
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
  if (m.owner) lines.push(`- 负责人：${m.owner}`)
  if (Array.isArray(m.stack) && m.stack.length) lines.push(`- 技术栈：${m.stack.join(' · ')}`)
  if (m.knowledgeBasePath) lines.push(`- 资料库目录：\`${m.knowledgeBasePath}/\``)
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
  section('在飞功能', 'features', it => `- [${it.status || 'planned'}] ${it.id || '?'} ${it.title || it.file}${it.owner ? '（' + it.owner + '）' : ''} — \`${it.file}\``, 12)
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
  for (const it of decisions) lines.push(`- ${it.id || '?'} ${it.title || it.file}${it.date ? '（' + it.date + '）' : ''} — \`${it.file}\``)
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
    const files = list(kind).map(it => `\`${it.file}\``).join('、') || '无'
    lines.push(`- ${kind}/：${files}`)
  }
  lines.push(SUMMARY_END)
  return lines.join('\n') + '\n'
}
