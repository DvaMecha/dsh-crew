// Crew built-in reference packs, skill-tag helpers and custom skill validation.
// Employees no longer get a manual pack assignment: they self-select from the
// live DSH skill library (ctx.skills) and these Crew packs using role + tags.
export const MAX_SKILL_TAGS = 10
export const CUSTOM_SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function cleanSkillTags(value) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').slice(0, 32)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= MAX_SKILL_TAGS) break
  }
  return out
}

export function normalizeCustomSkills(value) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const name = String(item.name || '').trim().toLowerCase()
    if (!CUSTOM_SKILL_NAME_RE.test(name) || seen.has(name)) continue
    const description = String(item.description || '').trim().slice(0, 500)
    const body = String(item.body ?? item.content ?? '').trim().slice(0, 200000)
    if (!description || !body) continue
    seen.add(name)
    const now = Date.now()
    out.push({
      name,
      description,
      whenToUse: String(item.whenToUse || '').trim().slice(0, 1000),
      tags: cleanSkillTags(item.tags),
      version: String(item.version || '1.0.0').trim().slice(0, 20) || '1.0.0',
      body,
      createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : now,
      updatedAt: Number.isFinite(Number(item.updatedAt)) ? Number(item.updatedAt) : now,
    })
  }
  return out
}

export const SKILL_LIBRARY = [
  {
    id: 'software-development', name: 'software-development', description: '工程实现、代码评审与调试',
    version: '1.0.0',
    whenToUse: '需要写代码、做代码评审、排查工程缺陷或设计验证方案时。',
    tags: ['开发', '代码', '工程', '评审', '调试'],
    body: '# software-development\n\n工程实现工作法：\n1. 先读项目 .project 的口径与验收，再动手。\n2. 每次改动保持最小范围，写清验证证据（命令、输出、测试）。\n3. 评审时优先看边界、错误路径、并发与数据安全，而不只看主流程。\n4. 不确定的假设要标出来并做探针验证。',
  },
  {
    id: 'research', name: 'research', description: '资料检索、阅读与结构化整理',
    version: '1.0.0',
    whenToUse: '需要查资料、阅读长文档、对比多个来源并整理结论时。',
    tags: ['研究', '资料', '检索', '阅读', '整理'],
    body: '# research\n\n研究整理工作法：\n1. 先列问题清单，再收集证据，区分事实与推断。\n2. 每条结论附来源（文件、路径、行号或链接）。\n3. 输出结构化摘要：结论、依据、风险、待确认项。\n4. 不把整本资料塞进结论，只给指针与关键片段。',
  },
  {
    id: 'pmaster', name: 'pmaster', description: '产品方法、需求分析与方案拆解',
    version: '1.0.0',
    whenToUse: '需要分析需求、拆解功能点、写验收标准、评估范围或推进项目管理时。',
    tags: ['产品', '需求', '需求分析', '项目管理', '方案'],
    body: '# pmaster\n\n产品分析工作法：\n1. 先问用户是谁、要完成什么任务、成功如何衡量。\n2. 把需求拆成可独立验收的功能点，每个功能点写验收标准。\n3. 明确 MVP 边界与不做清单，避免范围膨胀。\n4. 把决策与风险同步到项目 .project 和任务卡。',
  },
  {
    id: 'data-analysis', name: 'data-analysis', description: '数据口径、指标定义与分析核对',
    version: '1.0.0',
    whenToUse: '需要定义指标、核对数据口径、分析数据异常或输出报表结论时。',
    tags: ['数据', '数据分析', '指标', '口径', '报表'],
    body: '# data-analysis\n\n数据分析工作法：\n1. 先确认业务问题、指标定义、统计范围与时间窗口。\n2. 每个结论附数据来源、计算过程与可复核的证据，区分事实、推断与假设。\n3. 发现异常先核对口径与数据质量，再定位原因。\n4. 输出结论、依据、风险与后续行动，避免只给数字不给解释。',
  },
  {
    id: 'productivity', name: 'productivity', description: '任务拆解、计划与推进',
    version: '1.0.0',
    whenToUse: '需要拆任务、排计划、推进多步骤工作或同步阻塞项时。',
    tags: ['任务', '计划', '推进', '项目管理'],
    body: '# productivity\n\n推进工作法：\n1. 任务必须可执行、可分配、可验收。\n2. 阻塞项立即暴露并指定下一步动作。\n3. 完成后更新任务卡状态并在群聊同步结论。',
  },
]

export function getSkill(name) {
  return SKILL_LIBRARY.find(s => s.id === name || s.name === name) || null
}

// Built-in summaries for search/viewer UIs without exposing mutable objects.
export function builtinSkillSummaries() {
  return SKILL_LIBRARY.map(s => ({
    name: s.name, description: s.description, whenToUse: s.whenToUse || '',
    tags: [...(s.tags || [])], version: s.version || '1.0.0', source: 'builtin', provider: 'dsh-crew',
  }))
}

export function customSkillSummaries(customSkills) {
  return normalizeCustomSkills(customSkills).map(s => ({
    name: s.name, description: s.description, whenToUse: s.whenToUse || '',
    tags: [...s.tags], version: s.version, source: 'custom', provider: 'dsh-crew',
  }))
}

// Split user-provided query into words; Chinese phrases without spaces remain
// whole tokens and match by substring. Commas / enumeration marks also split.
export function skillQueryTokens(query) {
  return [...new Set(String(query || '').toLowerCase().split(/[\s,，、;；/|]+/).map(s => s.trim()).filter(Boolean))]
}

// Rank entries (DSH summaries + Crew built-in/custom packs) for an employee.
// `query` is the current task/search intent; `tags`/`title` describe the
// employee so an empty query still produces useful recommendations.
export function searchSkillEntries(entries, { query = '', tags = [], title = '', limit = 12 } = {}) {
  const list = Array.isArray(entries) ? entries.filter(e => e && typeof e.name === 'string') : []
  const queryTokens = skillQueryTokens(query)
  const contextTokens = [...new Set([...skillQueryTokens(tags.join(' ')), ...skillQueryTokens(title)])]
  const max = Math.max(1, Math.min(50, Number.isInteger(Number(limit)) ? Number(limit) : 12))
  const scored = []
  for (const entry of list) {
    const name = String(entry.name || '').toLowerCase()
    const desc = String(entry.description || '').toLowerCase()
    const when = String(entry.whenToUse || '').toLowerCase()
    const entryTags = Array.isArray(entry.tags) ? entry.tags.map(t => String(t).toLowerCase()) : []
    const haystack = `${name} ${desc} ${when} ${entryTags.join(' ')}`
    let score = 0
    let queryHit = false
    for (const token of queryTokens) {
      if (!token) continue
      if (name.includes(token)) { score += 8; queryHit = true }
      else if (entryTags.some(t => t.includes(token) || token.includes(t))) { score += 5; queryHit = true }
      else if (desc.includes(token)) { score += 3; queryHit = true }
      else if (when.includes(token)) { score += 2; queryHit = true }
      else if (haystack.includes(token)) { score += 1; queryHit = true }
    }
    for (const token of contextTokens) {
      if (!token) continue
      if (entryTags.some(t => t.includes(token) || token.includes(t))) score += 2
      else if (name.includes(token)) score += 1
      else if (desc.includes(token) || when.includes(token)) score += 0.5
    }
    scored.push({ entry, score, queryHit })
  }
  scored.sort((a, b) => b.score - a.score || String(a.entry.name).localeCompare(String(b.entry.name)))
  return scored.slice(0, max).map(x => ({ ...x.entry, _score: x.score, _queryHit: x.queryHit }))
}
