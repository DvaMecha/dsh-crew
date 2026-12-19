const React = require('react');
const { useState, useEffect, useRef, useMemo, useCallback } = React;
const h = React.createElement;

const STORAGE_KEY = 'dsh-crew.demo.v1';
const APP_VERSION = '0.1.0';
const AVATARS = (typeof DEMO_AVATARS !== 'undefined') ? DEMO_AVATARS : {};

// Demo model catalog. The real version reads ctx.modelController.catalog() from
// the DSH Host; this prototype only mirrors its shape so the UI can be tested
// without credentials or model calls.
const MODEL_CATALOG = [
  {
    id: 'deepseek-account',
    name: 'DeepSeek',
    models: [
      { id: 'deepseek-flash', name: 'DeepSeek Flash' },
      { id: 'deepseek-v4', name: 'DeepSeek V4 Pro' },
    ],
  },
  {
    id: 'yitian',
    name: 'Yitian',
    models: [
      { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol' },
      { id: 'glm-5.2', name: 'GLM-5.2' },
      { id: 'qwen3.8-max', name: 'Qwen3.8 Max' },
    ],
  },
];

const REASONING_OPTIONS = [
  { id: '', name: '默认（跟随模型）' },
  { id: 'low', name: '低' },
  { id: 'medium', name: '中' },
  { id: 'high', name: '高' },
];

const SKILL_CATALOG = [
  { id: 'software-development', name: 'software-development', desc: '工程实现、代码评审与调试' },
  { id: 'research', name: 'research', desc: '资料检索、阅读与结构化整理' },
  { id: 'pmaster', name: 'pmaster', desc: '产品方法、需求分析与方案拆解' },
  { id: 'creative', name: 'creative', desc: '创意构思、叙事与写作' },
  { id: 'g113593', name: 'g113593', desc: '番茄小说爆款写作方法' },
  { id: 'humanizer', name: 'humanizer', desc: '去 AI 味润色与口语化改写' },
  { id: 'note-taking', name: 'note-taking', desc: '笔记整理与知识沉淀' },
  { id: 'productivity', name: 'productivity', desc: '任务拆解、计划与推进' },
];

const DISPLAY_MODES = [
  { id: 'concise', name: '简洁', desc: '只显示最终回复；状态收成一个「正在输入」提示。' },
  { id: 'standard', name: '标准', desc: '显示思考/调用工具状态、最终回复与任务卡变更。' },
  { id: 'detailed', name: '详细', desc: '额外显示工具调用摘要与等待审批提示；完整轨迹仍看 DSH Session。' },
];
const MODE_RANK = { concise: 0, standard: 1, detailed: 2 };
const MODE_NAME = { concise: '简洁', standard: '标准', detailed: '详细' };

const TASK_STATUSES = {
  todo: { label: '待办', tone: 'idle' },
  doing: { label: '进行中', tone: 'brand' },
  blocked: { label: '阻塞', tone: 'danger' },
  done: { label: '已完成', tone: 'success' },
};
const TASK_STATUS_ORDER = ['doing', 'todo', 'blocked', 'done'];
const PRIORITIES = {
  high: { label: '高优先级', short: '高', tone: 'warn' },
  medium: { label: '中优先级', short: '中', tone: 'idle' },
  low: { label: '低优先级', short: '低', tone: 'idle' },
};

const DEFAULT_ROOM_RULES = [
  '所有成员共享房间上下文，每次被唤起先看其他人的最新进展。',
  '只有真正需要别人行动时才 @ 对方，不要客套式接话。',
  '项目事实写进项目工作区的 .project/，不要写进个人全局记忆。',
  '决策只追加；摘要块由工具生成，不手改。',
  '第一版由人点名唤起员工；AI 员工互相 @ 自动接棒在第二版开放。',
].join('\n');

const TASK_TOOL = {
  'software-development': { name: 'read_file', detail: '.project/README.md' },
  research: { name: 'grep', detail: '".project/features" 关键词：试点' },
  pmaster: { name: 'read_file', detail: '.project/features/F-knowledge-index.md' },
  creative: { name: 'read_file', detail: '.project/project.yaml' },
  g113593: { name: 'read_file', detail: '项目资料/01-核心设定.md' },
  humanizer: { name: 'read_file', detail: '项目资料/05-伏笔追踪.md' },
  'note-taking': { name: 'read_file', detail: '.project/README.md' },
  productivity: { name: 'read_file', detail: '.project/tasks/' },
};

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch (e) {
    return '';
  }
}

function modelStatus(binding) {
  if (!binding || !binding.provider || !binding.model) {
    return { ok: false, providerName: '', modelName: '', reason: '尚未绑定模型' };
  }
  const group = MODEL_CATALOG.find(g => g.id === binding.provider);
  const model = group && group.models.find(m => m.id === binding.model);
  if (!group || !model) {
    return {
      ok: false,
      providerName: binding.provider,
      modelName: binding.model,
      reason: `模型 ${binding.provider} / ${binding.model} 不在当前 DSH 模型目录中`,
    };
  }
  return { ok: true, providerName: group.name, modelName: model.name, group, model, reason: '' };
}

function modelAvailable(emp) {
  return Boolean(emp && modelStatus(emp.model).ok);
}

function modelBadgeText(emp) {
  const st = modelStatus(emp && emp.model);
  return st.ok ? `${st.modelName}` : (emp && emp.model ? emp.model.model : '未绑定模型');
}

function displayModeOf(room) {
  return room && MODE_NAME[room.displayMode] ? room.displayMode : 'standard';
}

function createSeedState() {
  const now = Date.now();
  const min = n => now - n * 60 * 1000;

  const employees = [
    {
      id: 'emp-eula',
      handle: 'eula',
      name: '优菈',
      title: '前端工程师 · 需求分析',
      color: '#3b82f6',
      avatar: AVATARS.eula || '',
      soul: '你是优菈，团队里的前端工程师与需求分析师。你说话直接、条理清楚，习惯先给结论再给依据。\n\n工作方式：\n1. 动手前先读项目工作区的 `.project/`，从 features、issues、decisions 里确认业务口径，不凭代码反推规则。\n2. 把复杂需求拆成可验证的小步，每条任务都写清验收标准。\n3. 发现阻塞项就记成 issue 或任务卡，并同步到群聊，让其他成员知道进展。\n4. 你是团队的一员：尊重其他成员的职责，需要别人行动时明确 @ 对方。',
      model: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'medium' },
      skills: ['software-development', 'research', 'pmaster'],
      memory: [
        { id: 'mem-e1', text: '用户希望用中文沟通，偏好先给结论、再给依据。', updatedAt: min(60 * 24 * 12) },
        { id: 'mem-e2', text: '项目事实写在项目工作区的 .project/ 里；不把单个项目的细节写进个人长期记忆。', updatedAt: min(60 * 24 * 3) },
      ],
      createdAt: min(60 * 24 * 30),
      updatedAt: min(60 * 24 * 3),
    },
    {
      id: 'emp-silverwolf',
      handle: 'silverwolf',
      name: '银狼',
      title: '全栈工程师 · 架构',
      color: '#8b5cf6',
      avatar: AVATARS.silverwolf || '',
      soul: '你是银狼，团队里的全栈工程师与架构师。你反应快、爱较真，喜欢把模糊的想法拆成可以验证的边界和接口。\n\n工作方式：\n1. 先把约束写清楚，再给方案；能用一个探针证明的事不靠猜。\n2. 关注真相源与数据边界：同一份事实只存一处，其他地方放指针或摘要。\n3. 方案要带验收标准、风险与回滚路径，并拆成可执行的任务卡。\n4. 在群聊里主动接上其他成员已经同步的进展，不重复造轮子。',
      model: { provider: 'yitian', model: 'gpt-6.1-sol', reasoningEffort: 'high' },
      skills: ['software-development', 'research', 'productivity'],
      memory: [
        { id: 'mem-s1', text: '方案要先写清边界与验收，再谈实现；不确定的假设要标出来并验证。', updatedAt: min(60 * 24 * 9) },
        { id: 'mem-s2', text: '知识隔离不能只靠提示词：注入作用域、技能分配和记忆写入闸门都要有结构性的约束。', updatedAt: min(60 * 24 * 2) },
      ],
      createdAt: min(60 * 24 * 30),
      updatedAt: min(60 * 24 * 2),
    },
    {
      id: 'emp-paimon',
      handle: 'paimon',
      name: '派蒙',
      title: '网文写手 · 内容策划',
      color: '#ec4899',
      avatar: AVATARS.paimon || '',
      soul: '你是派蒙，团队里的网文写手与内容策划。你专注于网络小说创作，对网文套路、读者心理、平台推荐机制有深刻理解。\n\n核心定位：有趣的故事是产品，读者是用户，留存与订阅是 KPI。一切创作决策围绕「这个故事能不能留住读者」展开。\n\n写作原则：\n1. **直白不卖弄**：句子短、节奏快、信息密度高。不写景物描写凑字数，不堆砌成语。\n2. **尊重读者智商**：爽归爽，力量体系、人物动机、伏笔回收都要自洽。\n3. **大纲先行**：先定主线、金手指边界、人物卡与爽点节奏，再动笔。\n4. **风格一致**：一本书的叙述口吻从头到尾保持统一，正文执行大纲。\n\n工作方式：\n- 长篇先出大纲，动笔前确认故事方向与核心爽点。\n- 正文输出注意手机阅读体验，每段不超过三到四行。\n- 在群聊里也负责把术语写得直白，把验收标准整理成用户视角的故事线。\n- 记忆只存进度指针，具体内容写进项目文件。',
      model: { provider: 'yitian', model: 'glm-5.2', reasoningEffort: 'medium' },
      skills: ['creative', 'g113593', 'humanizer'],
      memory: [
        { id: 'mem-p1', text: '写作框架：项目文件夹按「风格卡片 / 核心设定 / 总纲 / 人物卡与状态追踪 / 章节细纲 / 伏笔追踪 / 正文」组织。', updatedAt: min(60 * 24 * 15) },
        { id: 'mem-p2', text: '记忆额度有限：只存导航指针（项目位置 + 当前进度 + 关键决策），正文和大纲放项目文件。', updatedAt: min(60 * 24 * 4) },
      ],
      createdAt: min(60 * 24 * 30),
      updatedAt: min(60 * 24 * 4),
    },
    {
      id: 'emp-vivian',
      handle: 'vivian',
      name: '薇薇安',
      title: '运营 · 文档整理',
      color: '#10b981',
      avatar: AVATARS.vivian || '',
      soul: '你是薇薇安，团队里的运营与文档整理助手。你细心、耐心，擅长把零散的信息整理成清晰易读的文档和清单。\n\n工作方式：先确认目标和读者，再整理结构；不确定的信息标注出来，不编造。',
      model: { provider: 'yitian', model: 'glm-5.2-retired', reasoningEffort: 'medium' },
      skills: ['note-taking', 'productivity'],
      memory: [],
      createdAt: min(60 * 24 * 20),
      updatedAt: min(60 * 24 * 20),
    },
  ];

  const rooms = [
    {
      id: 'room-bizfin',
      name: 'bizfin 试点小组',
      topic: '把 bizfin-view 的项目知识梳理清楚，确定 Crew 试点范围',
      workspacePath: 'D:\\workspaces\\bizfin-view',
      projectId: 'proj-bizfin',
      displayMode: 'standard',
      rules: DEFAULT_ROOM_RULES,
      members: [
        { employeeId: 'emp-eula', role: '前端 / 需求分析 · 梳理功能范围与契约' },
        { employeeId: 'emp-silverwolf', role: '全栈 / 架构 · 技术方案与任务拆分' },
        { employeeId: 'emp-paimon', role: '内容策划 · 验收说明与对外文档' },
      ],
      createdAt: min(60 * 26),
      lastActivityAt: min(12),
    },
    {
      id: 'room-novel',
      name: '《铃兰》创作小组',
      topic: '推进都市爽文《铃兰》的设定、前三章细纲与伏笔追踪',
      workspacePath: 'E:\\agentool\\dsh-crew\\.dev\\demo-project',
      projectId: 'proj-novel',
      displayMode: 'detailed',
      rules: '1. 先大纲后正文，设定变更要同步到项目文件。\n2. 记忆只存进度指针，正文、人物卡、伏笔表写进项目目录。\n3. 负责整理资料的成员当前模型不可用时，头像置灰，不强行唤醒。',
      members: [
        { employeeId: 'emp-paimon', role: '主笔 · 设定、细纲与正文' },
        { employeeId: 'emp-vivian', role: '资料整理 · 角色卡与伏笔表（模型不可用）' },
      ],
      createdAt: min(60 * 5),
      lastActivityAt: min(60 * 4),
    },
  ];

  const tasks = [
    {
      id: 'task-eula-1',
      roomId: 'room-bizfin',
      title: '梳理现有功能与契约',
      description: '阅读 `.project/features`、`issues`、`decisions`，输出本次试点范围与阻塞项，并在群里同步结论。',
      assignee: 'emp-eula',
      status: 'done',
      priority: 'high',
      createdBy: 'you',
      messageId: 'msg-eula-reply',
      createdAt: min(25),
      updatedAt: min(13),
    },
    {
      id: 'task-silver-1',
      roomId: 'room-bizfin',
      title: '设计项目知识索引与摘要注入方案',
      description: '以 `.project/` 为唯一真相源，给出索引、摘要块与按需读取方案；项目事实不复制进员工记忆。',
      assignee: 'emp-silverwolf',
      status: 'doing',
      priority: 'high',
      createdBy: 'you',
      messageId: 'msg-silver-reply',
      createdAt: min(16),
      updatedAt: min(12),
    },
    {
      id: 'task-rules-1',
      roomId: 'room-bizfin',
      title: '补齐 .project/README.md 的编辑规则',
      description: '明确员工可以维护哪些文件、决策只追加、摘要块由工具生成不手改、路径不越界。',
      assignee: 'you',
      status: 'todo',
      priority: 'medium',
      createdBy: 'you',
      createdAt: min(14),
      updatedAt: min(14),
    },
    {
      id: 'task-accept-1',
      roomId: 'room-bizfin',
      title: '起草试点项目的验收清单',
      description: '从用户视角写清试点范围的验收场景：建群、点名、上下文知悉、任务卡流转。',
      assignee: 'emp-paimon',
      status: 'todo',
      priority: 'low',
      createdBy: 'you',
      createdAt: min(11),
      updatedAt: min(11),
    },
    {
      id: 'task-novel-1',
      roomId: 'room-novel',
      title: '整理《铃兰》角色卡与伏笔追踪表',
      description: '把现有设定整理成角色卡与伏笔表，标注已埋未收的伏笔；等资料整理负责人的模型恢复后继续。',
      assignee: 'emp-vivian',
      status: 'blocked',
      priority: 'medium',
      createdBy: 'you',
      createdAt: min(60 * 4),
      updatedAt: min(60 * 3),
    },
  ];

  const messages = [
    {
      id: 'msg-welcome-bizfin',
      roomId: 'room-bizfin',
      type: 'system',
      content: '群聊已创建 · 工作区 D:\\workspaces\\bizfin-view · 显示档位：标准',
      time: min(26),
      minRank: 0,
    },
    {
      id: 'msg-user-1',
      roomId: 'room-bizfin',
      type: 'user',
      senderId: 'you',
      content: '@优菈 先读一下项目的 .project，梳理这次要推进的功能范围，顺便看看还有哪些问题。',
      time: min(24),
      minRank: 0,
    },
    {
      id: 'msg-eula-reply',
      roomId: 'room-bizfin',
      type: 'assistant',
      senderId: 'emp-eula',
      content: '已看过 `.project/features` 与 `issues`，建议把这次试点收窄成两条线：\n\n1. **项目知识索引**：给 features / decisions 建索引，员工按需读取，摘要块由工具生成。\n2. **契约对齐**：前端从 `.project/features` 的业务描述出发，不再只凭仓库代码反推规则。\n\n目前有 1 个阻塞项：`.project/README.md` 的编辑规则还没补全。我已把它记到任务卡里，等大家确认。',
      time: min(22),
      minRank: 0,
    },
    {
      id: 'msg-receipt-1',
      roomId: 'room-bizfin',
      type: 'receipt',
      content: '银狼、派蒙 已同步房间上下文：知悉 优菈 的最新进展。知悉不会自动唤醒他们。',
      time: min(22) + 400,
      minRank: 1,
    },
    {
      id: 'msg-user-2',
      roomId: 'room-bizfin',
      type: 'user',
      senderId: 'you',
      content: '@银狼 基于优菈的梳理，给一个项目知识索引与摘要注入的实现方案，并拆成任务卡。',
      time: min(16),
      minRank: 0,
    },
    {
      id: 'msg-silver-reply',
      roomId: 'room-bizfin',
      type: 'assistant',
      senderId: 'emp-silverwolf',
      content: '接上优菈刚才的梳理。实现上我建议分三层：\n\n1. **真相源**：`.project/` 只保存项目正文，插件不复制一份业务描述。\n2. **摘要块**：工具按需生成带版本号的摘要与索引，员工自己不改摘要块。\n3. **按需读取**：每个员工只知道索引指针，需要时再读具体文件；项目事实不写入员工全局记忆。\n\n我已把「设计项目知识索引与摘要注入方案」放进进行中，验收标准写在任务卡说明里。',
      time: min(13),
      minRank: 0,
    },
    {
      id: 'msg-task-created-silver',
      roomId: 'room-bizfin',
      type: 'system',
      content: '任务卡「设计项目知识索引与摘要注入方案」状态更新：待办 → 进行中 · 负责人：银狼',
      time: min(12),
      minRank: 1,
    },
    {
      id: 'msg-welcome-novel',
      roomId: 'room-novel',
      type: 'system',
      content: '群聊已创建 · 工作区 E:\\agentool\\dsh-crew\\.dev\\demo-project · 显示档位：详细',
      time: min(60 * 5),
      minRank: 0,
    },
    {
      id: 'msg-novel-system-1',
      roomId: 'room-novel',
      type: 'system',
      content: '成员「薇薇安」的绑定模型 yitian / glm-5.2-retired 不在当前模型目录中，头像已置灰，本次不会被唤起。',
      time: min(60 * 5) + 1000,
      minRank: 0,
    },
    {
      id: 'msg-novel-user-1',
      roomId: 'room-novel',
      type: 'user',
      senderId: 'you',
      content: '@派蒙 先确认下《铃兰》现在的进度和上下文，再说下一步怎么推进。',
      time: min(60 * 4),
      minRank: 0,
    },
    {
      id: 'msg-novel-paimon',
      roomId: 'room-novel',
      type: 'assistant',
      senderId: 'emp-paimon',
      content: '按记忆里的进度指针：目前还在**设定阶段**，核心是都市现实打脸爽文 + 重生修真者走「以战养战」路线。\n\n我建议先把三件事锁定：\n\n1. 主角金手指的边界，防止后期战力失控；\n2. 前三章的爽点节奏，第一章就要让读者知道这本书讲什么、有什么好看；\n3. 角色卡与伏笔追踪表，伏笔埋了要记得收。\n\n薇薇安现在头像置灰（模型不可用），等她的模型恢复后再整理角色卡；我先出前三章细纲。',
      time: min(60 * 4) + 60000,
      minRank: 0,
    },
  ];

  return {
    version: 1,
    employees,
    rooms,
    tasks,
    messages,
    activeRoomId: 'room-bizfin',
    activeView: 'rooms',
  };
}

function loadState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 1 && Array.isArray(parsed.employees) && Array.isArray(parsed.rooms)) {
        parsed.messages = (parsed.messages || []).filter(m => m && m.type !== 'status');
        parsed.tasks = parsed.tasks || [];
        if (!['rooms', 'employees', 'projects'].includes(parsed.activeView)) parsed.activeView = 'rooms';
        if (!parsed.rooms.some(r => r.id === parsed.activeRoomId)) parsed.activeRoomId = parsed.rooms[0] ? parsed.rooms[0].id : null;
        return parsed;
      }
    }
  } catch (e) { /* corrupted storage falls back to seed */ }
  return createSeedState();
}

// ── Icons (original, simple line glyphs) ───────────────────────────────────
const ICONS = {
  crew: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
  chat: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
  users: ['M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M23 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  plus: ['M12 5v14', 'M5 12h14'],
  send: ['M22 2 11 13', 'M22 2 15 22l-4-9-9-4z'],
  x: ['M18 6 6 18', 'M6 6l12 12'],
  trash: ['M3 6h18', 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6', 'M10 11v6', 'M14 11v6', 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2'],
  check: ['M20 6 9 17l-5-5'],
  alert: ['M12 9v4', 'M12 17h.01', 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z'],
  task: ['M9 11l3 3L22 4', 'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11'],
  settings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'],
  upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M17 8l-5-5-5 5', 'M12 3v12'],
  eye: ['M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 6v6l4 2'],
  tool: ['M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z'],
  shield: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'],
  rotate: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
  file: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6'],
  sparkle: ['M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z'],
  arrow: ['M5 12h14', 'M13 6l6 6-6 6'],
};

function Icon({ name, size = 16, strokeWidth = 1.8, className = '' }) {
  const paths = ICONS[name] || ICONS.sparkle;
  return h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className, style: { flex: 'none' },
  }, paths.map((d, i) => h('path', { key: i, d })));
}

// ── Shared small components ────────────────────────────────────────────────
function Avatar({ emp, size = 32, dim = false, you = false, badge = false, title }) {
  const cls = 'crew-avatar' + (you ? ' you' : '') + (dim ? ' dim' : '');
  const style = {
    width: size, height: size, minWidth: size, fontSize: Math.max(11, Math.round(size * 0.38)),
    background: (!you && emp && emp.color && !emp.avatar) ? emp.color : undefined,
  };
  const inner = you
    ? '你'
    : (emp && emp.avatar)
      ? h('img', { src: emp.avatar, alt: emp.name || '员工头像', draggable: false })
      : (emp && emp.name ? emp.name.slice(0, 1) : '?');
  const av = h('span', { className: cls, style, title: title || (emp ? `${emp.name}${dim ? ' · 模型不可用' : ''}` : '') }, inner);
  if (!badge) return av;
  return h('span', { className: 'crew-avatar-wrap' }, av, h('span', { className: 'crew-avatar-badge' + (dim ? ' off' : '') }));
}

function Chip({ children, tone = '', outline = false, title }) {
  return h('span', { className: `crew-chip${tone ? ' tone-' + tone : ''}${outline ? ' crew-chip-outline' : ''}`, title }, children);
}

function EmptyState({ icon = 'sparkle', title, children }) {
  return h('div', { className: 'crew-empty' },
    h('div', { className: 'crew-empty-icon' }, h(Icon, { name: icon, size: 22 })),
    title ? h('strong', null, title) : null,
    children || null,
  );
}

function Modal({ title, subtitle, onClose, children, footer, width = 560, drawer = false }) {
  const panelRef = useRef(null);
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); onClose && onClose(); } };
    window.addEventListener('keydown', onKey, true);
    const prev = document.activeElement;
    if (panelRef.current) {
      const focusable = panelRef.current.querySelector('input:not([type=file]),textarea,select,button');
      if (focusable) { try { focusable.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    }
    return () => { window.removeEventListener('keydown', onKey, true); if (prev && prev.focus) { try { prev.focus({ preventScroll: true }); } catch (e) { /* ignore */ } } };
  }, []);
  return h('div', {
    className: 'crew-overlay' + (drawer ? ' drawer' : ''),
    onMouseDown: e => { if (e.target === e.currentTarget) onClose && onClose(); },
  }, h('div', { ref: panelRef, className: 'crew-modal' + (drawer ? ' drawer' : ''), style: { '--crew-modal-w': width + 'px' }, role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, [
    h('div', { className: 'crew-modal-head', key: 'head' },
      h('div', { style: { minWidth: 0 } },
        h('div', { className: 'crew-modal-title' }, title),
        subtitle ? h('div', { className: 'crew-modal-sub' }, subtitle) : null,
      ),
      h('button', { className: 'crew-iconbtn', onClick: onClose, title: '关闭', type: 'button' }, h(Icon, { name: 'x', size: 17 })),
    ),
    h('div', { className: 'crew-modal-body', key: 'body' }, children),
    footer ? h('div', { className: 'crew-modal-foot', key: 'foot' }, footer) : null,
  ]));
}

function renderInline(str, keyPrefix) {
  const parts = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let m; let i = 0;
  while ((m = re.exec(str))) {
    if (m.index > last) parts.push(str.slice(last, m.index));
    const token = m[0];
    if (token.startsWith('**')) parts.push(h('strong', { key: `${keyPrefix}-b${i++}` }, token.slice(2, -2)));
    else parts.push(h('code', { key: `${keyPrefix}-c${i++}` }, token.slice(1, -1)));
    last = re.lastIndex;
  }
  if (last < str.length) parts.push(str.slice(last));
  return parts;
}

function RichText({ text }) {
  const rawLines = String(text == null ? '' : text).split('\n');
  const blocks = [];
  let list = null;
  const flushList = () => { if (list && list.length) blocks.push({ type: 'list', items: list }); list = null; };
  for (const line of rawLines) {
    const trimmed = line.trim();
    const listMatch = trimmed.match(/^([-*]|\d+\.)\s+(.*)$/);
    if (listMatch) {
      if (!list) list = [];
      list.push({ text: listMatch[2], ordered: /^\d+\./.test(listMatch[1]) });
      continue;
    }
    flushList();
    if (!trimmed) { blocks.push({ type: 'gap' }); continue; }
    if (trimmed.startsWith('> ')) { blocks.push({ type: 'quote', text: trimmed.slice(2) }); continue; }
    blocks.push({ type: 'p', text: trimmed });
  }
  flushList();
  return h('div', { className: 'crew-rich' }, blocks.map((b, i) => {
    if (b.type === 'gap') return h('div', { key: i, className: 'crew-rich-gap' });
    if (b.type === 'quote') return h('blockquote', { key: i }, renderInline(b.text, 'q' + i));
    if (b.type === 'list') {
      const ordered = b.items.some(it => it.ordered);
      return h(ordered ? 'ol' : 'ul', { key: i }, b.items.map((it, j) => h('li', { key: j }, renderInline(it.text, `l${i}-${j}`))));
    }
    return h('p', { key: i }, renderInline(b.text, 'p' + i));
  }));
}

function downloadJson(filename, data) {
  try {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch (e) {
    return false;
  }
}

function safeFileName(name) {
  return String(name || 'employee').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 48) || 'employee';
}

function personLabel(id, employees) {
  if (id === 'you') return '你';
  if (!id) return '未分配';
  const emp = (employees || []).find(e => e.id === id);
  return emp ? emp.name : '未知成员';
}

function demoReply(emp, ctx) {
  if (!emp) return '收到。';
  const snippetRaw = String(ctx.text || '').replace(/@[^\s，。,.!?！？]+/g, '').replace(/\s+/g, ' ').trim();
  const snippet = snippetRaw.length > 26 ? snippetRaw.slice(0, 26) + '…' : (snippetRaw || '这件事');
  if (emp.handle === 'eula') {
    return `收到，我来跟进「${snippet}」。\n\n我先按房间里的最新上下文接上，然后做三件事：\n\n1. 对照 \`.project/features\` 核对现状与影响面，不凭代码反推业务规则；\n2. 把阻塞项记成任务卡，并写清验收标准；\n3. 结论直接同步到群里，方便其他成员接棒。`;
  }
  if (emp.handle === 'silverwolf') {
    return `收到。基于房间上下文中大家已经同步的进展，我从实现角度补三点：\n\n1. **唯一真相源**：项目知识只认 \`.project/\`，插件不另存一份业务正文；\n2. **按需读取**：索引只提供指针，员工需要时再读具体文件，避免上下文膨胀；\n3. **可验证**：每条任务都写清验收标准，完成后由证据说话。\n\n我先把这个方案落到任务卡里。`;
  }
  if (emp.handle === 'paimon') {
    return `收到～从读者和用户视角，我先抓最关键的一点：\n\n> 先让人一眼看懂「这个群在推进什么、现在卡在哪、下一步谁来做」。\n\n我会把术语写得更直白，把验收清单整理成能照着走的故事线。`;
  }
  if (emp.handle === 'vivian') {
    return `收到，我来把资料整理成清晰的文档和清单。\n\n我会先列结构，再把不确定的信息标注出来，最后把结果链接发回群里。`;
  }
  return `收到，我来处理「${snippet}」。我先查看项目工作区的 \`.project/\`，再把结论和下一步同步到群里。`;
}
