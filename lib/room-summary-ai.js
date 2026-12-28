// Room-level stage summaries for long-lived group chats. The summary is written
// by Crew (never by an employee persona) with the DSH default model or a
// room-pinned model, and archived under .project/summaries/ for AI handoff.
import { CrewError } from './domain.js'
import { resolvePersonaAiStatus } from './persona-ai.js'

export const ROOM_SUMMARY_TIMEOUT_MS = 90000
const MAX_RAW = 30000
const MAX_INPUT_MESSAGES = 120
const MAX_MESSAGE_CHARS = 3000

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

export function parseRoomSummary(raw) {
  let text = String(raw || '').trim()
  if (!text) return null
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed
  try { parsed = JSON.parse(text.slice(start, end + 1)) } catch { return null }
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
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; try { controller.abort() } catch { /* ignore */ } }, Math.max(20, Number(timeoutMs) || ROOM_SUMMARY_TIMEOUT_MS))
  let text = ''
  let finishFailure = null
  try {
    const options = { provider: selection.provider, model: selection.model, system: prompt.system, messages: prompt.messages, maxTokens: 3500, signal: controller.signal }
    if (selection.reasoningEffort) options.reasoningEffort = selection.reasoningEffort
    for await (const chunk of llm.stream(options)) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta') {
        text += String(chunk.text || '')
        if (text.length > MAX_RAW) throw new CrewError('ai_response_too_long', 'AI 生成的群聊总结过长', 502)
      } else if (chunk.type === 'finish' && chunk.reason && (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted')) {
        finishFailure = chunk.reason.failure || { message: '群聊总结生成中止' }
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
  if (!section) throw new CrewError('ai_invalid_response', 'AI 没有返回可用的群聊总结', 502)
  return { section, model: label }
}
