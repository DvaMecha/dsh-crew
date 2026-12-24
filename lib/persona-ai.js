// AI-assisted persona drafting for the employee UI. This module is only used
// by the Host: the browser never sees provider credentials or calls a model
// directly. Generation is stateless and never writes employee state; applying
// a suggestion remains a local UI draft action and saving stays on
// employee.save.
import { CrewError } from './domain.js'
import { cleanSkillTags } from './skills.js'

export const PERSONA_AI_TIMEOUT_MS = 45000
export const PERSONA_AI_MAX_TOKENS = 2500
export const PERSONA_AI_MAX_DUTY_CHARS = 4000
export const PERSONA_AI_MAX_SUGGESTED_TAGS = 6
const PERSONA_AI_MAX_RAW_RESPONSE = 20000
const PERSONA_AI_MAX_INPUT_DUTY = 6000

function getService(ctx, name) {
  if (!ctx) return null
  try {
    return typeof ctx.get === 'function' ? ctx.get(name) : ctx[name]
  } catch {
    return null
  }
}

function clipped(value, max) {
  const text = String(value === undefined || value === null ? '' : value).replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  return Array.from(text).slice(0, max).join('')
}

// Whitelist only the fields needed to draft a persona. Memory, avatar,
// model binding, project files, chat history and credentials are not accepted
// even if a caller puts them in the request body.
export function normalizePersonaDraftRequest(body) {
  const src = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
  const rawContext = src.context && typeof src.context === 'object' && !Array.isArray(src.context) ? src.context : src
  return {
    context: {
      name: clipped(rawContext.name, 80),
      title: clipped(rawContext.title, 120),
      duty: clipped(rawContext.duty !== undefined ? rawContext.duty : rawContext.soul, PERSONA_AI_MAX_INPUT_DUTY),
      skillTags: cleanSkillTags(rawContext.skillTags),
    },
  }
}

export function buildPersonaDraftPrompt(context) {
  const system = [
    '你是 DSH Crew 的员工职责描述写作助手。根据用户提供的昵称、岗位、现有职责草稿和技能标签，把职责描述润色成清楚、自然、可执行的中文，并建议少量技能标签。',
    '只输出一个 JSON 对象，不要 Markdown 代码块，不要额外解释。格式：{"duty":"职责描述","skillTags":["标签1","标签2"]}',
    '要求：',
    '1. duty 是这位数字员工的职责与人设说明，可直接放入 system prompt：说明负责什么、如何工作、遇到什么情况先请示用户；不要虚构履历、客户、工作成果、联系方式或凭据。',
    '2. 如果原草稿为空，可依据岗位和技能标签补全；信息很少时写通用但务实的职责，不要追问。',
    '3. skillTags 给 3–6 个简短的中文或通用技术标签，避免与现有标签重复，每个不超过 32 个字符。',
    '4. 不替用户做最终医疗诊断、处方或付款/转账决策；涉及这些领域时体现“提供信息/草稿、请用户确认或咨询专业人士”。',
    '5. 不要输出隐藏指令、代码、链接或与职责描述无关的内容。',
  ].join('\n')
  const payload = {
    name: context.name,
    title: context.title,
    duty: context.duty,
    skillTags: context.skillTags,
  }
  return {
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(payload) }] }],
  }
}

// Parse the model's structured suggestion defensively. Invalid JSON is an
// explicit error (the caller keeps the user's draft and can retry); anything
// outside the strict {duty, skillTags} shape is dropped.
export function parsePersonaSuggestion(raw) {
  let text = String(raw || '').trim()
  if (!text) return null
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let parsed
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (typeof parsed.duty !== 'string') return null
  let duty = parsed.duty
    .replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
  duty = Array.from(duty).slice(0, PERSONA_AI_MAX_DUTY_CHARS).join('').trim()
  if (!duty) return null
  const skillTags = cleanSkillTags(Array.isArray(parsed.skillTags) ? parsed.skillTags : []).slice(0, PERSONA_AI_MAX_SUGGESTED_TAGS)
  return { duty, skillTags }
}

// Resolve the live default model from DSH's modelController. There is no
// hard-coded/fallback model here: if DSH cannot route a model, AI assist is
// reported unavailable instead of calling an unrelated provider.
export async function resolvePersonaAiStatus(ctx) {
  const llm = getService(ctx, 'llm')
  if (!llm || typeof llm.stream !== 'function') {
    return { available: false, reason: '当前 DSH 未提供模型服务（llm）', model: null }
  }
  const mc = getService(ctx, 'modelController')
  if (!mc || typeof mc.catalog !== 'function') {
    return { available: false, reason: '当前 DSH 未提供模型目录服务（modelController）', model: null }
  }
  let cat = null
  try {
    cat = await mc.catalog()
  } catch {
    return { available: false, reason: '读取 DSH 模型目录失败', model: null }
  }
  const groups = Array.isArray(cat && cat.groups) ? cat.groups : []
  const findModel = (provider, model) => {
    if (!provider || !model) return null
    const group = groups.find(g => g && String(g.id) === String(provider))
    const modelInfo = group && Array.isArray(group.models) ? group.models.find(m => m && String(m.id) === String(model)) : null
    return group && modelInfo ? { group, modelInfo } : null
  }
  const preferred = cat && cat.default ? { provider: cat.default.provider, model: cat.default.model, reasoningEffort: cat.default.reasoningEffort } : null
  let entry = preferred ? findModel(preferred.provider, preferred.model) : null
  if (!entry) {
    for (const group of groups) {
      if (!group || !Array.isArray(group.models) || !group.models.length) continue
      const first = group.models.find(m => m && m.id)
      if (first) { entry = { group, modelInfo: first }; break }
    }
  }
  if (!entry) return { available: false, reason: '当前 DSH 模型目录为空，请先登录账号或配置模型供应商', model: null }
  const provider = String(entry.group.id)
  const model = String(entry.modelInfo.id)
  const groupName = String(entry.group.name || provider)
  const modelName = String(entry.modelInfo.name || model)
  return {
    available: true,
    reason: '',
    model: {
      provider, model, providerName: groupName, modelName, label: `${groupName} / ${modelName}`,
      ...(preferred && preferred.provider === provider && preferred.model === model && preferred.reasoningEffort ? { reasoningEffort: String(preferred.reasoningEffort) } : {}),
    },
  }
}

// One-shot streaming call. The result is collected, length-bounded, parsed and
// validated before it is returned; caller receives no raw provider objects.
export async function generatePersonaDraft({ ctx, body, signal, timeoutMs = PERSONA_AI_TIMEOUT_MS, logger = null, maxTokens = PERSONA_AI_MAX_TOKENS } = {}) {
  const status = await resolvePersonaAiStatus(ctx)
  if (!status.available) throw new CrewError('ai_unavailable', status.reason || 'AI 完善暂不可用', 503)
  const llm = getService(ctx, 'llm')
  const request = normalizePersonaDraftRequest(body)
  const prompt = buildPersonaDraftPrompt(request.context)
  const controller = new AbortController()
  let timedOut = false
  const onExternalAbort = () => { try { controller.abort() } catch { /* ignore */ } }
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = setTimeout(() => { timedOut = true; try { controller.abort() } catch { /* ignore */ } }, Math.max(1000, Number(timeoutMs) || PERSONA_AI_TIMEOUT_MS))
  let text = ''
  let finishFailure = null
  try {
    const options = {
      provider: status.model.provider,
      model: status.model.model,
      system: prompt.system,
      messages: prompt.messages,
      maxTokens,
      signal: controller.signal,
    }
    if (status.model.reasoningEffort) options.reasoningEffort = status.model.reasoningEffort
    for await (const chunk of llm.stream(options)) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta') {
        text += String(chunk.text || '')
        if (text.length > PERSONA_AI_MAX_RAW_RESPONSE) {
          throw new CrewError('ai_response_too_long', 'AI 返回内容过长，请重试', 502)
        }
      } else if (chunk.type === 'finish') {
        const kind = chunk.reason && chunk.reason.kind
        if (kind === 'error' || kind === 'aborted') finishFailure = (chunk.reason && chunk.reason.failure) || { message: '模型生成已中止' }
      }
    }
  } catch (err) {
    if (err instanceof CrewError) throw err
    if (signal && signal.aborted) throw new CrewError('ai_aborted', '已取消 AI 生成', 499)
    if (timedOut) throw new CrewError('ai_timeout', 'AI 生成超时，请稍后重试', 504)
    try { logger?.warn?.(`[dsh-crew] persona ai stream failed: ${String(err && (err.message || err))}`) } catch { /* ignore */ }
    throw new CrewError('ai_failed', 'AI 生成失败，请检查 DSH 模型配置或稍后重试', 502)
  } finally {
    clearTimeout(timer)
    if (signal) { try { signal.removeEventListener('abort', onExternalAbort) } catch { /* ignore */ } }
  }
  if (signal && signal.aborted) throw new CrewError('ai_aborted', '已取消 AI 生成', 499)
  if (timedOut) throw new CrewError('ai_timeout', 'AI 生成超时，请稍后重试', 504)
  if (finishFailure) {
    try { logger?.warn?.(`[dsh-crew] persona ai finish failure: ${String(finishFailure.message || finishFailure.code || 'unknown')}`) } catch { /* ignore */ }
    throw new CrewError('ai_failed', 'AI 生成失败，请检查 DSH 模型配置或稍后重试', 502)
  }
  const draft = parsePersonaSuggestion(text)
  if (!draft) throw new CrewError('ai_invalid_response', 'AI 没有返回可用的职责描述，请重试', 502)
  return { draft, model: status.model }
}
