// E6: deterministic room-context formatting and compression. Compression only
// affects the model-facing delta prompt; the full ordered room log remains
// persisted in state. No extra model call is made to summarize.
import { DEFAULT_HANDOFF_LIMIT, MAX_HANDOFF_DEPTH, normalizeHandoffLimit } from './handoff.js'

export const CONTEXT_BUDGET = {
  maxMessages: 24,
  maxChars: 12000,
  singleMax: 2500,
  summaryMax: 2800,
  recentMaxChars: 8600,
  summaryLineMax: 170,
}

function clip(text, max) {
  const str = String(text == null ? '' : text).replace(/\s+/g, ' ').trim()
  return str.length > max ? `${str.slice(0, max - 1)}…` : str
}

function clock(ts) {
  try {
    return new Date(ts || Date.now()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  } catch { return '' }
}

function truncateMarker(originalLength, kept, messageId) {
  return ` …[已截断 ${Math.max(0, originalLength - kept)} 字符；完整原文见房间日志消息 ${messageId || '?'}]… `
}

// R25: when a single line truly cannot fit, keep BOTH the head and the tail
// (acceptance criteria often live at the end), mark it explicitly, and point to
// the full message id in the persisted room log.
function keepHeadTail(line, maxChars, messageId) {
  if (line.length <= maxChars) return { text: line, truncated: false }
  let marker = truncateMarker(line.length, 0, messageId)
  let keep = maxChars - marker.length
  for (let i = 0; i < 8; i++) {
    const next = truncateMarker(line.length, Math.max(0, keep), messageId)
    if (next === marker) break
    marker = next
    keep = maxChars - marker.length
  }
  if (keep < 40) return { text: `${line.slice(-Math.max(10, maxChars - 1))}…`, truncated: true }
  const headLen = Math.ceil(keep * 0.55)
  const tailLen = keep - headLen
  return { text: `${line.slice(0, headLen)}${marker}${line.slice(line.length - tailLen)}`, truncated: true }
}

export function formatContextLine(message, state, maxChars = Infinity) {
  if (!message) return ''
  const time = clock(message.time)
  const content = String(message.content || '')
  const prefix = message.type === 'user' ? `[${time}] 用户：`
    : message.type === 'assistant' ? (() => {
        const sender = (state.employees || []).find(e => e.id === message.senderId)
        return `[${time}] ${sender ? sender.name : '同事'}（${sender ? sender.title : '同事'}）：`
      })()
    : message.type === 'system' ? `[${time}] [系统] `
    : message.type === 'receipt' ? `[${time}] [房间回执] `
    : ''
  if (!prefix) return ''
  const room = maxChars === Infinity ? Infinity : Math.max(1, maxChars - prefix.length)
  if (content.length <= room) return `${prefix}${content}`
  if (room === Infinity) return `${prefix}${content}`
  return `${prefix}${keepHeadTail(content, room, message.id).text}`
}

function summarizeOlderLines(lines, budget) {
  if (!lines.length) return ''
  const out = []
  let used = 0
  const header = `更早 ${lines.length} 条消息已自动压缩（仅摘要，完整原文保留在房间日志）：`
  out.push(header)
  used += header.length
  let included = 0
  // Keep the most recent older messages first (most relevant), then restore
  // chronological order in the digest.
  const picked = []
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = `- ${clip(lines[i], CONTEXT_BUDGET.summaryLineMax)}`
    if (used + line.length + 1 > budget) break
    picked.push(line)
    used += line.length + 1
    included += 1
  }
  picked.reverse()
  out.push(...picked)
  const skipped = lines.length - included
  if (skipped > 0) out.push(`- …其余 ${skipped} 条更早消息已折叠`)
  return out.join('\n')
}

/**
 * Format the per-employee room delta within a fixed budget.
 * Returns { text, compressed, kept, omitted, total }.
 */
export function buildRoomDeltaContext({ delta, state, budget = CONTEXT_BUDGET }) {
  const messages = Array.isArray(delta) ? delta.filter(Boolean) : []
  // Measure and keep messages in full first. If the complete delta fits the
  // budget, no single message is truncated (even if it exceeds `singleMax`).
  const entries = messages.map(m => ({ msg: m, line: formatContextLine(m, state, Infinity) })).filter(e => Boolean(e.line))
  const lines = entries.map(e => e.line)
  const totalChars = lines.reduce((n, l) => n + l.length + 1, 0)
  if (entries.length <= budget.maxMessages && totalChars <= budget.maxChars) {
    return { text: lines.join('\n'), compressed: false, kept: entries.length, omitted: 0, total: messages.length, truncated: 0 }
  }
  // Long history: keep the newest messages verbatim within the recent budget.
  // Only a newest message that alone exceeds `recentMaxChars` is truncated, and
  // then the head+tail are kept, explicitly marked, and mapped to its log id.
  const recent = []
  let recentChars = 0
  let truncatedRecent = 0
  const maxRecentMessages = Math.max(1, Math.min(budget.maxMessages - 2, 16))
  let cut = entries.length
  for (let i = entries.length - 1; i >= 0; i--) {
    const line = entries[i].line
    if (recent.length >= maxRecentMessages) break
    if (recent.length === 0) {
      const fit = keepHeadTail(line, budget.recentMaxChars, entries[i].msg && entries[i].msg.id)
      recent.push(fit.text)
      recentChars += fit.text.length + 1
      if (fit.truncated) truncatedRecent += 1
      cut = i
      continue
    }
    if (recentChars + line.length + 1 > budget.recentMaxChars) break
    recent.push(line)
    recentChars += line.length + 1
    cut = i
  }
  recent.reverse()
  const older = entries.slice(0, cut).map(e => e.line)
  const summary = summarizeOlderLines(older, budget.summaryMax)
  const recentHeader = truncatedRecent > 0
    ? `【最近房间动态 · 部分消息因单条超长被截断（保留首尾并标注日志 id）】`
    : `【最近房间动态 · 完整保留】`
  const text = summary
    ? `${summary}\n\n${recentHeader}\n${recent.join('\n')}`
    : `${recentHeader}\n${recent.join('\n')}`
  return {
    text,
    compressed: true,
    kept: recent.length,
    omitted: Math.max(0, messages.length - recent.length),
    total: messages.length,
    truncated: truncatedRecent,
  }
}

// Small prompt hint used by tests and UI if needed.
export function handoffPolicyText(room) {
  const enabled = room ? room.autoHandoff !== false : true
  const limit = normalizeHandoffLimit(room && room.handoffLimit, DEFAULT_HANDOFF_LIMIT)
  return enabled
    ? `已开启（每条用户消息链路的自动接棒上限为 ${limit} 轮、含最初点名；若显式点名更多人则以显式人数为准。深度最多 ${MAX_HANDOFF_DEPTH} 次接棒，同一同事同一链路只自动接棒一次）`
    : '已关闭（回复中的 @同事不会自动唤醒对方）'
}
