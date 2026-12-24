// Project knowledge format helpers: a dependency-free YAML subset parser for
// frontmatter/project.yaml, a deterministic brief renderer, and the default
// .project/README.md editing rules for new projects.
export const ITEM_KINDS = ['features', 'issues', 'plans', 'decisions', 'tasks', 'docs']
export const SUMMARY_FILE = 'SUMMARY.md'
export const SUMMARY_BEGIN = '<!-- CREW:SUMMARY:BEGIN -->'
export const SUMMARY_END = '<!-- CREW:SUMMARY:END -->'

export const STATUS_BY_KIND = {
  features: ['planned', 'building', 'done', 'dropped'],
  issues: ['open', 'in_progress', 'fixed', 'wontfix', 'dropped'],
  plans: ['draft', 'active', 'done', 'dropped', 'superseded'],
  decisions: ['proposed', 'accepted', 'superseded', 'rejected'],
  tasks: ['todo', 'doing', 'blocked', 'done'],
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
├ issues/           已知问题（发现了、还没处理）+ 临时方案
├ plans/            方案（研究阶段，会被其他进行中的功能影响）
├ decisions/        决策（定了的事，只追加不改写）
├ tasks/            任务卡（与项目任务板对应的小任务）
└ docs/             用户文档与项目资料（不参与结构化状态流转）
\`\`\`

## 给员工和人的编辑规则

1. **谁能改**：员工和人读写同一份目录；人主要写任务，员工负责维护功能、问题、方案与决策记录。
2. **修复一个 issue**：把 \`status\` 改成 \`fixed\`，不要删文件。
3. **发现新问题**：先建 issue（哪怕只有一行），再决定要不要修。
4. **方案失效**：把 \`status\` 改为 \`dropped\`，并在正文写清原因。
5. **决策只追加**：一旦 \`accepted\`，不要改正文；要推翻就新建一条并把旧的标为 \`superseded\`。
5.1 **docs 不参与状态流转**：\`docs/\` 是普通项目文档，没有 \`status\` 字段；不要为它调用 \`project.status\`。
6. **摘要块不手改**：\`SUMMARY.md\` 中 \`CREW:SUMMARY\` 标记之间的内容由工具生成，下次同步会覆盖；不要通过写文件接口改它。
7. **不越界**：只操作当前项目根目录内的 \`.project/\`；相对路径不允许跳出项目根，也不接受符号链接逃逸。
8. **项目知识不带走**：不把这里的业务事实写进员工个人记忆或通用技能包。

## 给 Agent 的约定

- 做业务功能前先读 \`SUMMARY.md\` / \`.project/features\` 与相关 \`decisions\`，不要只凭仓库代码反推业务规则；需要细节时再按需读取具体文件。
- 修改前说明要改哪个文件、为什么；修改后把结论同步回群聊。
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
  if (kind === 'issues') return ['open', 'in_progress', 'blocked'].includes(st)
  if (kind === 'plans') return ['draft', 'active', 'proposed'].includes(st)
  if (kind === 'decisions') return st === 'accepted'
  if (kind === 'tasks') return st !== 'done' && st !== 'dropped'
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
  section('未处理问题', 'issues', it => `- [${it.status || 'open'}] ${it.id || '?'} ${it.title || it.file}${it.severity ? ' · ' + it.severity : ''}${it.module ? ' · ' + it.module : ''} — \`${it.file}\``, 12)
  section('进行中的方案', 'plans', it => `- [${it.status || 'active'}] ${it.id || '?'} ${it.title || it.file} — \`${it.file}\``, 10)
  const decisions = list('decisions').filter(it => activeItems('decisions', it)).slice(-6)
  lines.push('')
  lines.push('## 已定决策（最近）')
  lines.push('')
  if (!decisions.length) lines.push('- 无')
  for (const it of decisions) lines.push(`- ${it.id || '?'} ${it.title || it.file}${it.date ? '（' + it.date + '）' : ''} — \`${it.file}\``)
  const tasks = list('tasks')
  const counts = { todo: 0, doing: 0, blocked: 0, done: 0, other: 0 }
  for (const t of tasks) { if (counts[t.status] != null && t.status !== 'other') counts[t.status] += 1; else counts.other += 1 }
  lines.push('')
  lines.push(`## 任务卡索引（${tasks.length}）`)
  lines.push('')
  lines.push(`- 待办 ${counts.todo} · 进行中 ${counts.doing} · 阻塞 ${counts.blocked} · 已完成 ${counts.done}`)
  const openTasks = tasks.filter(it => activeItems('tasks', it)).slice(0, 12)
  for (const it of openTasks) lines.push(`- [${it.status || 'todo'}] ${it.id || '?'} ${it.title || it.file}${it.assignee ? '（' + it.assignee + '）' : ''} — \`${it.file}\``)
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
