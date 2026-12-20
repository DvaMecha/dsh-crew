// E6: deterministic limits and mention parsing for AI-to-AI auto handoff.
// Auto handoff is driven by mentions in an employee's final reply (quoted
// blocks and @all never trigger it). Limits are per human-message chain.
export const DEFAULT_HANDOFF_LIMIT = 6
export const MIN_HANDOFF_LIMIT = 1
export const MAX_HANDOFF_LIMIT = 12
export const MAX_HANDOFF_DEPTH = 4

export function normalizeHandoffLimit(value, fallback = DEFAULT_HANDOFF_LIMIT) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < MIN_HANDOFF_LIMIT || n > MAX_HANDOFF_LIMIT) return fallback
  return n
}

export function roomAutoHandoff(room) {
  return !room || room.autoHandoff !== false
}

export function activeLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .filter(line => !/^\s*>/.test(line))
    .join('\n')
}

// R13: one mention resolver shared by human message routing and AI handoff.
// At every '@' we pick the LONGEST matching member token (stable id or display
// name) and consume it, so "@甲（导入）" never also matches a member named "甲".
// IDs/ASCII tokens require a non-identifier boundary; quoted lines are ignored.
export function resolveMentionedEmployees(text, room, employees) {
  if (!text || !room || !Array.isArray(room.members)) return []
  const members = []
  const seenMembers = new Set()
  for (const m of room.members) {
    const emp = (employees || []).find(e => e.id === m.employeeId)
    if (!emp || seenMembers.has(emp.id)) continue
    seenMembers.add(emp.id)
    const tokens = [...new Set([emp.id, emp.name].filter(t => typeof t === 'string' && t.trim()))]
    if (tokens.length) members.push({ emp, tokens })
  }
  const out = []
  const seen = new Set()
  let pos = 0
  while (pos < text.length) {
    const at = text.indexOf('@', pos)
    if (at < 0) break
    const rest = text.slice(at + 1)
    let best = null
    for (const { emp, tokens } of members) {
      for (const token of tokens) {
        if (!rest.startsWith(token)) continue
        const nextChar = rest.charAt(token.length)
        if (/[A-Za-z0-9_-]$/.test(token) && /^[A-Za-z0-9_-]/.test(nextChar)) continue
        if (!best || token.length > best.token.length) best = { emp, token }
      }
    }
    if (best) {
      if (!seen.has(best.emp.id)) { seen.add(best.emp.id); out.push(best.emp) }
      pos = at + 1 + best.token.length
    } else {
      pos = at + 1
    }
  }
  return out
}

// Resolve mentions from free text against current room members. Mention
// tokens may be @displayName or @memberId. Quoted lines (> ...) are context,
// not intent. @all is deliberately ignored for AI authors (human @all routing
// lives in domain.messageSend / parseHumanMentions).
export function parseHandoffMentions(text, room, employees) {
  const active = activeLines(text)
  if (!active.trim()) return []
  return resolveMentionedEmployees(active, room, employees)
}

// Human message routing: quoted lines are ignored; @all / @所有人 wake all
// available members; otherwise resolve the same longest-token mention set.
export function parseHumanMentions(text, room, employees) {
  const active = activeLines(text)
  const wantsAll = /@(all|所有人)(?=\s|$|[，。,.!?！？:：;；])/i.test(active)
  const mentioned = wantsAll ? [] : resolveMentionedEmployees(active, room, employees)
  return { wantsAll, mentioned }
}
