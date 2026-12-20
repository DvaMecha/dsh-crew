// E6.5: human-in-the-loop (AI questions + DSH approval requests) limits.
// Permission decisions themselves stay in DSH's approval seam; this module only
// holds Crew's timeout constants/helpers and question answer normalization.
export const DEFAULT_HITL_TIMEOUT_SEC = 120
export const MIN_HITL_TIMEOUT_SEC = 1
export const MAX_HITL_TIMEOUT_SEC = 1800

export const DEFAULT_PERMISSION_PRESET = ''

// 0 means "wait until the user answers (or the turn is cancelled)".
export function normalizeHitlTimeoutSec(value, fallback = DEFAULT_HITL_TIMEOUT_SEC) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < 0 || n > MAX_HITL_TIMEOUT_SEC) return fallback
  return n
}

export function cleanPermissionPreset(value) {
  if (value === undefined || value === null) return ''
  return String(value).trim().slice(0, 80)
}

export function normalizeQuestionAnswers(questions, rawAnswers) {
  const list = Array.isArray(questions) ? questions : []
  const byId = new Map()
  for (const item of Array.isArray(rawAnswers) ? rawAnswers : []) {
    if (item && typeof item === 'object' && item.id !== undefined) byId.set(String(item.id), item)
  }
  return list.map(question => {
    const qid = String(question.id)
    const offered = Array.isArray(question.options) ? question.options.map(o => String(o.label)) : []
    const incoming = byId.get(qid)
    const selected = Array.isArray(incoming && incoming.selected)
      ? [...new Set(incoming.selected.map(String).filter(label => offered.includes(label)))]
      : []
    const custom = incoming && typeof incoming.custom === 'string' && incoming.custom.trim() ? incoming.custom.trim() : undefined
    return custom ? { id: qid, selected, custom } : { id: qid, selected }
  })
}

export function sanitizeHitlQuestions(questions) {
  return (Array.isArray(questions) ? questions : []).map(q => ({
    id: String(q.id),
    question: String(q.question || ''),
    ...(q.detail ? { detail: String(q.detail) } : {}),
    ...(q.header ? { header: String(q.header) } : {}),
    options: (Array.isArray(q.options) ? q.options : []).map(o => ({
      label: String(o && o.label || ''),
      ...(o && o.description ? { description: String(o.description) } : {}),
    })),
    ...(q.multiSelect ? { multiSelect: true } : {}),
    ...(q.intent ? { intent: q.intent } : {}),
  }))
}
