// Room-level stage summaries for long-lived group chats. The summary is written
// by Crew (never by an employee persona) with the DSH default model or a
// room-pinned model, and archived under .project/summaries/ for AI handoff.
import { CrewError } from './domain.js'
import { resolvePersonaAiStatus } from './persona-ai.js'

export const ROOM_SUMMARY_TIMEOUT_MS = 90000
const MAX_RAW = 30000
const MAX_INPUT_MESSAGES = 120
const MAX_MESSAGE_CHARS = 3000
const MAX_SUMMARY_TOKENS = 8192
const SUMMARY_RETRY_NOTE = '上一次输出不是可解析的总结 JSON。请重新输出：只输出一个 JSON 对象，不要 Markdown 代码块或解释；summary 不超过 400 字，每个数组最多 6 项、每项不超过 100 字。'

function clip(value, max) {
  const s = String(value == null ? '' : value).replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

export function isNewTaskMessage(text) {
  const s = String(text || '').trim()
  if (!s) return false
  return /(?:新任务|新的任务|新阶段|新的阶段|开始新的?任务|下一个任务|更换任务|切换任务|归档当前任务|结束当前任务|开启新任务)/.test(s)
}

export function buildRoomSummaryPrompt({ roomName = '', topic = '', rounds = '', previousSummary = '', messages = [], cursorLost = false } = {}) {
  const system = [
    '你是 DSH Crew 的群聊阶段总结助手。请把给定阶段的群聊记录整理成可供后续 AI 员工恢复工作的结构化摘要。',
    '只输出一个 JSON 对象，不要 Markdown 代码块，不要额外解释。格式：',
    '{"title":"阶段标题","summary":"本阶段概况","requirements":["用户要求/约束（尽量保留关键原话）"],"decisions":["已确认的结论/决策"],"progress":["已完成工作与交付物"],"openItems":["未完成事项（含负责人/任务编号，如有）"],"nextSteps":["下一步建议"],"risks":["未决问题/风险"]}',
    '要求：用户明确说过的要求、约束和关键原话必须保留，不要用自己的话替换；未完成事项和负责人不能丢；不要编造记录中没有的事实；各数组可为空但必须是字符串数组。',
    '输出要精简并控制长度：title 不超过 30 字，summary 不超过 500 字，每个数组最多 8 条、每条不超过 120 字。优先保留用户要求、未完成事项和下一步；不要输出 Markdown 代码块或额外解释。',
    ...(cursorLost ? ['注意：摘要游标已丢失，下面的 messages 只是最新的有限消息窗口（较早记录不可用），不代表完整的阶段历史。请在 summary 中明确说明“较早记录缺失/仅总结最近窗口”，不要编造或推断缺失内容。'] : []),
  ].join('\n')
  const payload = {
    room: { name: roomName, topic },
    rounds,
    cursorLost: Boolean(cursorLost),
    previousSummary: clip(previousSummary, 12000),
    messages: messages.slice(-MAX_INPUT_MESSAGES).map(m => ({
      id: String(m.id || ''),
      role: m.type || 'message',
      sender: m.senderName || m.senderId || '',
      text: clip(m.content || '', MAX_MESSAGE_CHARS),
    })),
  }
  return { system, messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(payload) }] }] }
}

const STRING_FIELDS = ['title', 'summary']
const ARRAY_FIELDS = ['requirements', 'decisions', 'progress', 'openItems', 'nextSteps', 'risks']

function stripTrailingCommasOutsideStrings(text) {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') { inString = true; out += ch; continue }
    if (ch === ',') {
      let j = i + 1
      while (j < text.length && /\s/.test(text[j])) j++
      if (text[j] === '}' || text[j] === ']') continue
    }
    out += ch
  }
  return out
}

function tryParseJsonObject(text) {
  for (const candidate of [text, stripTrailingCommasOutsideStrings(text)]) {
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch { /* try next */ }
  }
  return null
}

function balancedJsonObjects(text) {
  const out = []
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== '{') continue
    let depth = 0
    let inString = false
    let escaped = false
    for (let i = start; i < text.length; i++) {
      const ch = text[i]
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') { inString = true; continue }
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) { out.push(text.slice(start, i + 1)); start = i; break }
      }
    }
  }
  return out
}

function normalizeParsedRoomSummary(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const out = {}
  for (const key of STRING_FIELDS) {
    if (typeof parsed[key] !== 'string') return null
    out[key] = clip(parsed[key], key === 'title' ? 120 : 6000)
  }
  if (!out.title || !out.summary) return null
  for (const key of ARRAY_FIELDS) {
    const arr = Array.isArray(parsed[key]) ? parsed[key] : []
    out[key] = arr.filter(x => typeof x === 'string' && x.trim()).slice(0, 40).map(x => clip(x, 1200))
  }
  return out
}

export function parseRoomSummary(raw) {
  const text = String(raw || '').trim()
  if (!text) return null
  const candidates = []
  for (const match of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) candidates.push(match[1].trim())
  candidates.push(text)
  for (const candidate of candidates) {
    const direct = normalizeParsedRoomSummary(tryParseJsonObject(candidate))
    if (direct) return direct
    for (const objectText of balancedJsonObjects(candidate)) {
      const section = normalizeParsedRoomSummary(tryParseJsonObject(objectText))
      if (section) return section
    }
  }
  return null
}

export function renderRoomSummary(section, meta = {}) {
  const lines = [
    '<!-- dsh-crew:group-summary -->',
    '---',
    `roomId: ${JSON.stringify(String(meta.roomId || ''))}`,
    `roomName: ${JSON.stringify(String(meta.roomName || ''))}`,
    `rounds: ${JSON.stringify(String(meta.rounds || ''))}`,
    `createdAt: ${JSON.stringify(String(meta.createdAt || new Date().toISOString()))}`,
    `model: ${JSON.stringify(String(meta.model || ''))}`,
    '---',
    '',
    `# ${section.title}`,
    '',
    section.summary,
    '',
  ]
  const add = (title, arr) => {
    lines.push(`## ${title}`, '')
    if (!arr || !arr.length) lines.push('- 无')
    else for (const item of arr) lines.push(`- ${item.replace(/\r?\n/g, '\n  ')}`)
    lines.push('')
  }
  add('用户要求与约束', section.requirements)
  add('已确认结论', section.decisions)
  add('已完成工作', section.progress)
  add('未完成事项', section.openItems)
  add('下一步', section.nextSteps)
  add('风险与未决问题', section.risks)
  return lines.join('\n')
}

export async function resolveRoomSummaryModel(ctx, room) {
  const llm = ctx && typeof ctx.get === 'function' ? ctx.get('llm') : ctx && ctx.llm
  if (!llm || typeof llm.stream !== 'function') throw new CrewError('ai_unavailable', '当前 DSH 未提供模型服务（llm）', 503)
  const pinned = room && room.summaryModel && room.summaryModel.provider && room.summaryModel.model ? room.summaryModel : null
  if (pinned) {
    // Fail-closed: a pinned model must exist in the live DSH model catalog.
    // String sanitization alone is never permission to route to an upstream.
    const mc = typeof ctx.get === 'function' ? ctx.get('modelController') : ctx && ctx.modelController
    let catalog = null
    try { catalog = mc && typeof mc.catalog === 'function' ? await mc.catalog() : null } catch { catalog = null }
    let listedModel = null
    if (catalog && Array.isArray(catalog.groups)) {
      const group = catalog.groups.find(g => g && String(g.id) === String(pinned.provider))
      listedModel = group && Array.isArray(group.models) ? group.models.find(m => m && String(m.id) === String(pinned.model)) : null
    }
    if (!listedModel) throw new CrewError('summary_model_unavailable', `群聊总结模型不在当前 DSH 模型目录中：${pinned.provider} / ${pinned.model}`, 503)
    const effort = String(pinned.reasoningEffort || '').trim()
    if (effort) {
      const efforts = listedModel.reasoning && Array.isArray(listedModel.reasoning.efforts) ? listedModel.reasoning.efforts : []
      if (!efforts.some(e => e && String(e.id) === effort)) {
        throw new CrewError('summary_model_unavailable', `群聊总结模型不支持该推理强度：${effort}`, 503)
      }
    }
    try {
      if (typeof llm.resolveModelInfo === 'function') await llm.resolveModelInfo(pinned.provider, pinned.model)
    } catch (err) {
      throw new CrewError('summary_model_unavailable', `群聊总结模型不可用：${pinned.provider} / ${pinned.model}`, 503)
    }
    return { llm, selection: { provider: pinned.provider, model: pinned.model, ...(effort ? { reasoningEffort: effort } : {}) }, label: `${pinned.provider} / ${pinned.model}` }
  }
  const status = await resolvePersonaAiStatus(ctx)
  if (!status.available) throw new CrewError('ai_unavailable', status.reason || 'DSH 默认模型不可用，无法生成群聊总结', 503)
  return { llm, selection: status.model, label: status.model.label || `${status.model.provider} / ${status.model.model}` }
}

export function summaryMessageStart(messages, lastMessageId, fallbackWindow = 40) {
  const all = Array.isArray(messages) ? messages : []
  if (!lastMessageId) return { start: 0, cursorFound: true }
  const idx = all.findIndex(m => m && m.id === lastMessageId)
  if (idx >= 0) return { start: idx + 1, cursorFound: true }
  // The stored cursor may have been removed by log trimming/migration. Do not
  // replay the full history into a new stage: use only the latest bounded window.
  return { start: Math.max(0, all.length - Math.max(1, Number(fallbackWindow) || 40)), cursorFound: false }
}

export async function generateRoomSummary({ ctx, room, messages, previousSummary = '', rounds = '', cursorLost = false, timeoutMs = ROOM_SUMMARY_TIMEOUT_MS, logger = null }) {
  const { llm, selection, label } = await resolveRoomSummaryModel(ctx, room)
  const prompt = buildRoomSummaryPrompt({ roomName: room.name, topic: room.topic, rounds, previousSummary, messages, cursorLost })
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; try { controller.abort() } catch { /* ignore */ } }, Math.max(20, Number(timeoutMs) || ROOM_SUMMARY_TIMEOUT_MS))
    let text = ''
    let finishFailure = null
    let finishKind = ''
    try {
      const options = {
        provider: selection.provider, model: selection.model,
        system: attempt === 0 ? prompt.system : `${prompt.system}\n\n${SUMMARY_RETRY_NOTE}`,
        messages: prompt.messages, maxTokens: MAX_SUMMARY_TOKENS, signal: controller.signal,
      }
      if (selection.reasoningEffort) options.reasoningEffort = selection.reasoningEffort
      for await (const chunk of llm.stream(options)) {
        if (!chunk || typeof chunk !== 'object') continue
        if (chunk.type === 'text-delta') {
          text += String(chunk.text || '')
          if (text.length > MAX_RAW) throw new CrewError('ai_response_too_long', 'AI 生成的群聊总结过长', 502)
        } else if (chunk.type === 'finish' && chunk.reason) {
          finishKind = String(chunk.reason.kind || '')
          if (finishKind === 'error' || finishKind === 'aborted') finishFailure = chunk.reason.failure || { message: '群聊总结生成中止' }
        }
      }
    } catch (err) {
      if (err instanceof CrewError) throw err
      if (timedOut) throw new CrewError('ai_timeout', 'AI 生成群聊总结超时', 504)
      try { logger?.warn?.(`[dsh-crew] room summary stream failed: ${String(err && (err.message || err))}`) } catch { /* ignore */ }
      throw new CrewError('ai_failed', 'AI 生成群聊总结失败，请检查群聊总结模型配置', 502)
    } finally { clearTimeout(timer) }
    if (timedOut) throw new CrewError('ai_timeout', 'AI 生成群聊总结超时', 504)
    if (finishFailure) throw new CrewError('ai_failed', `AI 生成群聊总结失败：${String(finishFailure.message || '')}`, 502)
    const section = parseRoomSummary(text)
    if (section) return { section, model: label }
    try {
      logger?.warn?.(`[dsh-crew] room summary response not parseable (attempt=${attempt + 1}, finish=${finishKind || 'unknown'}, chars=${text.length}): ${text.replace(/\s+/g, ' ').slice(0, 200)}`)
    } catch { /* ignore */ }
    if (attempt === 0) continue
    throw new CrewError('ai_invalid_response', 'AI 没有返回可用的群聊总结', 502)
  }
  throw new CrewError('ai_invalid_response', 'AI 没有返回可用的群聊总结', 502)
}
