// Project documentation organizer AI helper. It uses the live DSH default
// model (same resolver as employee persona assist) and only extracts verbatim
// project-specific text from an old README; applying the template/backup is
// done deterministically by ProjectKnowledge after user confirmation.
import { CrewError } from './domain.js'
import { resolvePersonaAiStatus } from './persona-ai.js'

export const PROJECT_AI_TIMEOUT_MS = 120000
export const PROJECT_AI_MAX_TOKENS = 5000
const PROJECT_AI_MAX_INPUT = 80000
const PROJECT_AI_MAX_RAW_RESPONSE = 60000
export const PROJECT_NOTES_MAX_CHARS = 60000

function getService(ctx, name) {
  if (!ctx) return null
  try { return typeof ctx.get === 'function' ? ctx.get(name) : ctx[name] } catch { return null }
}

function clipText(value, max) {
  const text = String(value == null ? '' : value).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  return text.length > max ? text.slice(0, max - 1) + '…' : text
}

export function buildProjectOrganizePrompt({ oldReadme = '', newTemplate = '', existingNotes = '' } = {}) {
  const system = [
    '你是 DSH Crew 的项目文档整理助手。旧 .project/README.md 属于系统规范模板，但用户可能在其中添加了项目自身的说明、约定、背景或资料。',
    '请根据下面的最新系统 README 模板，从旧 README 中识别出**不属于系统模板、由用户自己添加的项目级内容**。',
    '只输出一个 JSON 对象：{"customContent":"..."}，不要 Markdown 代码围栏，不要额外解释。',
    '要求：',
    '1. customContent 必须是旧 README 中对应文字的**原话摘录**，逐字保留，不改写、不总结、不扩写、不纠正错别字；可以合并多个用户段落，用空行分隔，按原顺序排列。',
    '2. 不要包含系统模板自带的内容（目录树、通用规则、各目录规范、模板标记等）；不要输出“用户添加的内容如下”之类的说明。',
    '3. 已存在于现有项目笔记 existingNotes 中的内容不要重复。',
    '4. 如果旧 README 没有用户添加的项目级内容，customContent 返回空字符串。',
    '5. 不要输出与代码、工具调用或项目文档整理无关的内容。',
  ].join('\n')
  const payload = {
    oldReadme: clipText(oldReadme, PROJECT_AI_MAX_INPUT),
    newTemplate: clipText(newTemplate, 30000),
    existingNotes: clipText(existingNotes, PROJECT_NOTES_MAX_CHARS),
  }
  return {
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(payload) }] }],
  }
}

export function parseProjectOrganizeSuggestion(raw) {
  let text = String(raw || '').trim()
  if (!text) return null
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed
  try { parsed = JSON.parse(text.slice(start, end + 1)) } catch { return null }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (typeof parsed.customContent !== 'string') return null
  return { customContent: parsed.customContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim() }
}

function validateVerbatim(content, oldReadme) {
  if (!content) return ''
  if (content.length > PROJECT_NOTES_MAX_CHARS) throw new CrewError('ai_response_too_long', '识别出的项目笔记过长（最多 60000 字）', 413)
  const source = String(oldReadme || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!source.includes(content)) {
    throw new CrewError('ai_invalid_response', 'AI 没有返回旧 README 的原话摘录，已取消整理；请重试或手动编辑旧 README 备份', 502)
  }
  return content
}

// One-shot streaming call using DSH's live default model. No hard-coded model
// or provider fallback: if no default model can be resolved the organizer is
// unavailable, mirroring the requirement that without a default model there is
// no one to do the migration.
export async function generateProjectOrganizeSuggestion({ ctx, oldReadme = '', newTemplate = '', existingNotes = '', signal, timeoutMs = PROJECT_AI_TIMEOUT_MS, logger = null } = {}) {
  const status = await resolvePersonaAiStatus(ctx)
  if (!status.available) throw new CrewError('ai_unavailable', status.reason || 'DSH 默认模型不可用，无法整理文档', 503)
  const llm = getService(ctx, 'llm')
  if (!llm || typeof llm.stream !== 'function') throw new CrewError('ai_unavailable', '当前 DSH 未提供默认模型服务', 503)
  const prompt = buildProjectOrganizePrompt({ oldReadme, newTemplate, existingNotes })
  const controller = new AbortController()
  let timedOut = false
  const onExternalAbort = () => { try { controller.abort() } catch { /* ignore */ } }
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = setTimeout(() => { timedOut = true; try { controller.abort() } catch { /* ignore */ } }, Math.max(1000, Number(timeoutMs) || PROJECT_AI_TIMEOUT_MS))
  let text = ''
  let finishFailure = null
  try {
    const options = {
      provider: status.model.provider, model: status.model.model,
      system: prompt.system, messages: prompt.messages,
      maxTokens: PROJECT_AI_MAX_TOKENS, signal: controller.signal,
    }
    if (status.model.reasoningEffort) options.reasoningEffort = status.model.reasoningEffort
    for await (const chunk of llm.stream(options)) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta') {
        text += String(chunk.text || '')
        if (text.length > PROJECT_AI_MAX_RAW_RESPONSE) throw new CrewError('ai_response_too_long', 'AI 返回内容过长，请重试', 502)
      } else if (chunk.type === 'finish') {
        const kind = chunk.reason && chunk.reason.kind
        if (kind === 'error' || kind === 'aborted') finishFailure = (chunk.reason && chunk.reason.failure) || { message: '模型生成已中止' }
      }
    }
  } catch (err) {
    if (err instanceof CrewError) throw err
    if (signal && signal.aborted) throw new CrewError('ai_aborted', '已取消 AI 生成', 499)
    if (timedOut) throw new CrewError('ai_timeout', 'AI 整理文档超时，请稍后重试', 504)
    try { logger?.warn?.(`[dsh-crew] project organize ai stream failed: ${String(err && (err.message || err))}`) } catch { /* ignore */ }
    throw new CrewError('ai_failed', 'AI 整理文档失败，请检查 DSH 默认模型配置或稍后重试', 502)
  } finally {
    clearTimeout(timer)
    if (signal) { try { signal.removeEventListener('abort', onExternalAbort) } catch { /* ignore */ } }
  }
  if (signal && signal.aborted) throw new CrewError('ai_aborted', '已取消 AI 生成', 499)
  if (timedOut) throw new CrewError('ai_timeout', 'AI 整理文档超时，请稍后重试', 504)
  if (finishFailure) {
    try { logger?.warn?.(`[dsh-crew] project organize ai finish failure: ${String(finishFailure.message || finishFailure.code || 'unknown')}`) } catch { /* ignore */ }
    throw new CrewError('ai_failed', 'AI 整理文档失败，请检查 DSH 默认模型配置或稍后重试', 502)
  }
  const parsed = parseProjectOrganizeSuggestion(text)
  if (!parsed) throw new CrewError('ai_invalid_response', 'AI 没有返回可用的整理结果，请重试', 502)
  const customContent = validateVerbatim(parsed.customContent, oldReadme)
  return { suggestion: { customContent }, model: status.model }
}
