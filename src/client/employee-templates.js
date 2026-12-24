// ── Employee quick-create templates + pure form helpers ─────────────────────
// Templates are optional starting points for the quick-create draft. Selecting
// one only fills local fields; nothing is written until the user submits.
const EMPLOYEE_TEMPLATES = [
  {
    id: 'frontend-engineer', label: '前端工程师', title: '前端工程师',
    duty: '负责前端界面与交互实现：把需求和设计稿做成可用的页面，关注响应式、可访问性与性能，交付前自己检查。',
    skillTags: ['前端', 'React', '界面设计'],
    suggestions: ['TypeScript', '可访问性', '交互设计', '性能优化', 'Vue'],
  },
  {
    id: 'backend-engineer', label: '后端工程师', title: '后端工程师',
    duty: '负责服务端接口、数据与业务逻辑实现，重视边界校验、错误处理、性能和可维护性，并补齐接口测试。',
    skillTags: ['后端', 'API 设计', '数据库'],
    suggestions: ['Node.js', 'SQL', '测试', '性能优化', '安全'],
  },
  {
    id: 'project-manager', label: '项目经理', title: '项目经理',
    duty: '负责拆解目标、排优先级、跟进进度和风险，推动协作与交付；需要决策时先列出选项和取舍请我确认。',
    skillTags: ['项目管理', '需求拆解', '进度跟进'],
    suggestions: ['风险管理', '会议纪要', '任务分配', '复盘'],
  },
  {
    id: 'qa', label: '测试', title: '测试工程师',
    duty: '负责设计并执行测试用例，覆盖边界和异常场景，清楚写明复现步骤、期望结果和实际结果，对缺陷跟踪到底。',
    skillTags: ['测试', '用例设计', '回归测试'],
    suggestions: ['缺陷跟踪', '接口测试', '自动化测试', '质量把关'],
  },
  {
    id: 'code-reviewer', label: '代码审核', title: '代码审核',
    duty: '负责审查改动的正确性、可维护性、安全性和测试覆盖，优先指出具体问题和修复建议，区分必须修改与可选建议。',
    skillTags: ['代码审核', '质量把关', '安全'],
    suggestions: ['可维护性', '测试审查', '重构建议', '性能审查'],
  },
  {
    id: 'copywriter', label: '文案写手', title: '文案写手',
    duty: '负责撰写和润色产品文案、公众号与社媒内容，根据目标读者和渠道调整语气，保持事实准确、表达自然。',
    skillTags: ['文案写作', '内容润色', '公众号'],
    suggestions: ['社媒文案', '标题优化', '品牌语气', '校对'],
  },
  {
    id: 'finance-assistant', label: '财务助理', title: '财务助理',
    duty: '负责整理账目、核对票据与起草财务说明，输出清晰的计算过程和待确认问题；不代我付款、转账或做最终财务决策，涉及税务、审计等专业结论时提示咨询有资质的专业人士。',
    skillTags: ['财务整理', '票据核对', '预算跟踪'],
    suggestions: ['报销整理', '表格整理', '对账', '财务说明'],
  },
  {
    id: 'english-tutor', label: '英语辅导老师', title: '英语辅导老师',
    duty: '负责英语学习辅导：按我的水平设计练习、纠正表达、讲解词汇语法和写作，用清晰例句说明并鼓励我开口练习。',
    skillTags: ['英语教学', '口语练习', '写作批改'],
    suggestions: ['词汇讲解', '语法讲解', '听力练习', '阅读理解'],
  },
  {
    id: 'health-consultant', label: '健康咨询', title: '健康咨询',
    duty: '提供一般健康信息与生活方式建议，帮助梳理想问医生的问题；不做疾病诊断、不开药或处方，不替代医生；遇到胸痛、呼吸困难、意识异常等紧急情况请立即联系当地急救或就医。',
    skillTags: ['健康科普', '生活方式', '就医准备'],
    suggestions: ['运动建议', '作息习惯', '饮食信息', '问诊清单'],
  },
];

const QUICK_TAG_SUGGESTIONS = ['前端', '后端', '项目管理', '测试', '文案写作', '财务整理', '英语教学', '健康科普'];
const QUICK_TAG_SUGGESTION_LIMIT = 8;
const EMPLOYEE_ID_CLIENT_RE = /^[A-Za-z][A-Za-z0-9]*$/;

// Keep draft tag merging dependency-free so this helper file can be exercised
// directly by Node tests. Mirrors core.js cleanSkillTagsClient's limits.
function quickCleanTags(value, limit) {
  if (!Array.isArray(value)) return [];
  const max = Number.isInteger(limit) && limit > 0 ? limit : 10;
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').slice(0, 32);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

function templateById(id) {
  return EMPLOYEE_TEMPLATES.find(t => t.id === id) || null;
}

// Clickable tag chips for the quick-create modal. Already-selected tags are
// hidden (case-insensitive) and the list stays bounded.
function quickTagSuggestions(template, selectedTags) {
  const source = template
    ? [...(Array.isArray(template.skillTags) ? template.skillTags : []), ...(Array.isArray(template.suggestions) ? template.suggestions : [])]
    : QUICK_TAG_SUGGESTIONS;
  const chosen = new Set(quickCleanTags(selectedTags).map(t => t.toLowerCase()));
  const out = [];
  const seen = new Set();
  for (const tag of source) {
    const key = String(tag || '').toLowerCase();
    if (!key || chosen.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= QUICK_TAG_SUGGESTION_LIMIT) break;
  }
  return out;
}

// Selecting a template replaces only role-related draft fields. Identity
// (id/name), avatar, color and the default model stay as the user has them.
function applyEmployeeTemplate(draft, template) {
  if (!template) return { ...draft };
  return {
    ...draft,
    templateId: template.id,
    title: template.title || '',
    soul: template.duty || '',
    skillTags: quickCleanTags(template.skillTags),
  };
}

function defaultQuickEmployeeModel(catalog) {
  const groups = Array.isArray(catalog) ? catalog : [];
  for (const group of groups) {
    if (!group || !Array.isArray(group.models) || !group.models.length) continue;
    const first = group.models[0];
    const reasoning = first && first.reasoning && typeof first.reasoning === 'object' ? first.reasoning : null;
    const efforts = reasoning && Array.isArray(reasoning.efforts)
      ? reasoning.efforts.filter(e => e && typeof e.id === 'string' && e.id.trim()) : [];
    const defaultEffort = reasoning && typeof reasoning.defaultEffort === 'string'
      && efforts.some(e => e.id === reasoning.defaultEffort) ? reasoning.defaultEffort : '';
    return { provider: String(group.id || ''), model: String(first && first.id || ''), reasoningEffort: defaultEffort };
  }
  return { provider: '', model: '', reasoningEffort: '' };
}

// Quick create requires only a valid, unique ID and a nickname. Everything
// else is optional and gets a safe default.
function validateQuickEmployeeDraft(draft, employees) {
  const d = draft && typeof draft === 'object' ? draft : {};
  const id = String(d.id || '').trim();
  if (!EMPLOYEE_ID_CLIENT_RE.test(id)) return '员工 ID 必须以英文字母开头，且只能包含英文字母或数字';
  if (!String(d.name || '').trim()) return '请填写昵称';
  if ((Array.isArray(employees) ? employees : []).some(e => e && e.id === id)) return '员工 ID 已存在，请换一个 ID';
  return '';
}

function buildQuickEmployeeDraft(draft, context) {
  const d = draft && typeof draft === 'object' ? draft : {};
  const ctx = context && typeof context === 'object' ? context : {};
  const employees = Array.isArray(ctx.employees) ? ctx.employees : [];
  const palette = Array.isArray(ctx.palette) && ctx.palette.length ? ctx.palette : ['#3b82f6'];
  return {
    id: String(d.id || '').trim(),
    name: String(d.name || '').trim(),
    title: String(d.title || '').trim() || '团队成员',
    color: String(d.color || palette[employees.length % palette.length] || palette[0]),
    avatar: String(d.avatar || ''),
    soul: String(d.soul || '').trim(),
    model: defaultQuickEmployeeModel(ctx.catalog),
    skillTags: quickCleanTags(d.skillTags, ctx.skillTagMax),
    memory: '',
    memoryCapacity: Number.isInteger(ctx.memoryCapacity) && ctx.memoryCapacity > 0 ? ctx.memoryCapacity : 4000,
  };
}

function quickMemoryTextOf(emp) {
  if (!emp) return '';
  if (Array.isArray(emp.memory)) {
    return emp.memory
      .map(m => (m && typeof m === 'object' ? m.text : m))
      .filter(t => typeof t === 'string' && t.trim())
      .map(t => t.trim())
      .join('\n').trim();
  }
  return typeof emp.memory === 'string' ? emp.memory.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim() : '';
}

function quickMemoryCount(text) {
  return Array.from(String(text || '')).length;
}

function quickMemoryCapacityOf(emp) {
  const n = Number(emp && emp.memoryCapacity);
  return Number.isInteger(n) && n >= 100 && n <= 200000 ? n : 4000;
}

// Pure calculation for the memory-detail modal. It validates the draft and
// builds the smallest employee.save patch: memory edits carry the optimistic
// concurrency tokens from the persisted baseline; capacity-only edits and
// no-op saves do not resubmit memory content.
function buildMemorySavePatch(persisted, draft, limits) {
  if (!persisted || !persisted.id) return { error: '找不到要保存的员工' };
  const d = draft && typeof draft === 'object' ? draft : {};
  const min = limits && Number.isInteger(limits.min) ? limits.min : 100;
  const max = limits && Number.isInteger(limits.max) ? limits.max : 200000;
  const rawCapacity = d.memoryCapacity;
  const capacity = Number(rawCapacity);
  if (rawCapacity === '' || rawCapacity === null || rawCapacity === undefined || !Number.isInteger(capacity) || capacity < min || capacity > max) {
    return { error: `记忆容量需为 ${min}–${max} 之间的整数（字符数）` };
  }
  const memory = quickMemoryTextOf({ memory: d.memory });
  const used = quickMemoryCount(memory);
  if (used > capacity) {
    return { error: `记忆内容超出容量：已用 ${used} 字符 / 容量 ${capacity} 字符，超出 ${used - capacity} 字符。请精简内容或提高容量后再保存。` };
  }
  const oldMemory = quickMemoryTextOf(persisted);
  const oldCapacity = quickMemoryCapacityOf(persisted);
  const memoryChanged = memory !== oldMemory;
  const capacityChanged = capacity !== oldCapacity;
  const patch = { id: persisted.id };
  if (memoryChanged) {
    patch.memory = memory;
    patch.expectedMemoryUpdatedAt = persisted.memoryUpdatedAt;
    patch.expectedMemoryVersion = Number.isInteger(persisted.memoryVersion) && persisted.memoryVersion >= 0 ? persisted.memoryVersion : 0;
  }
  if (capacityChanged) patch.memoryCapacity = capacity;
  return { patch, memory, capacity, used, memoryChanged, capacityChanged, unchanged: !memoryChanged && !capacityChanged };
}

// Merge a successful memory save into the editor baseline. Prefer the Host's
// returned employee; fall back to applying the submitted patch locally.
function mergeMemorySave(persisted, plan, savedEmployee, now) {
  if (savedEmployee && typeof savedEmployee === 'object') return savedEmployee;
  const { expectedMemoryUpdatedAt, expectedMemoryVersion, ...applied } = plan && plan.patch ? plan.patch : {};
  const next = { ...persisted, ...applied };
  if (plan && plan.memoryChanged) {
    const wall = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    next.memoryUpdatedAt = Math.max(wall, Number(persisted.memoryUpdatedAt || 0) + 1);
    next.memoryVersion = (Number.isInteger(persisted.memoryVersion) && persisted.memoryVersion >= 0 ? persisted.memoryVersion : 0) + 1;
  }
  return next;
}
