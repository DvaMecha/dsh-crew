// First-run seed for the Host store. Mirrors the UI prototype's demo company:
// 4 employees (one intentionally bound to an unavailable model), 2 rooms,
// 5 task cards and the sample room history. Avatars come from the resized
// fixture JPEGs shipped with the plugin.
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveWorkspaceRoot } from './workspaces.js'

function packageRoot() {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error('dsh-crew: cannot locate package root for seed fixtures')
}

function loadAvatars() {
  const dir = join(packageRoot(), 'fixtures', 'avatars')
  const out = {}
  for (const id of ['eula', 'paimon', 'silverwolf', 'vivian']) {
    try {
      const buf = readFileSync(join(dir, `${id}.jpg`))
      out[id] = `data:image/jpeg;base64,${buf.toString('base64')}`
    } catch {
      out[id] = ''
    }
  }
  return out
}

export const DEFAULT_ROOM_RULES = [
  '所有成员共享房间上下文，每次被唤起先看其他人的最新进展。',
  '只有真正需要别人行动时才 @ 对方，不要客套式接话。',
  '项目事实写进项目工作区的 .project/，不要写进个人全局记忆。',
  '决策只追加；摘要块由工具生成，不手改。',
  '第一版由人点名唤起员工；AI 员工互相 @ 自动接棒在第二版开放。',
].join('\n')

export function createSeedState(options = {}) {
  const AV = loadAvatars()
  const now = Date.now()
  const min = n => now - n * 60 * 1000
  const wsRoot = options.workspaceRoot || resolveWorkspaceRoot()
  const wsBizfin = join(wsRoot, 'bizfin-view')
  const wsLinglan = join(wsRoot, 'linglan')

  const employees = [
    {
      id: 'emp-eula', handle: 'eula', name: '优菈', title: '前端工程师 · 需求分析', color: '#3b82f6', avatar: AV.eula,
      soul: '你是优菈，团队里的前端工程师与需求分析师。你说话直接、条理清楚，习惯先给结论再给依据。\n\n工作方式：\n1. 动手前先读项目工作区的 `.project/`，从 features、issues、decisions 里确认业务口径，不凭代码反推规则。\n2. 把复杂需求拆成可验证的小步，每条任务都写清验收标准。\n3. 发现阻塞项就记成 issue 或任务卡，并同步到群聊，让其他成员知道进展。\n4. 你是团队的一员：尊重其他成员的职责，需要别人行动时明确 @ 对方。',
      model: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'medium' },
      skills: ['software-development', 'research', 'pmaster'],
      memory: '- 用户希望用中文沟通，偏好先给结论、再给依据。\n- 项目事实写在项目工作区的 .project/ 里；不把单个项目的细节写进个人长期记忆。',
      memoryCapacity: 4000,
      memoryUpdatedAt: min(60 * 24 * 3),
      createdAt: min(60 * 24 * 30), updatedAt: min(60 * 24 * 3),
    },
    {
      id: 'emp-silverwolf', handle: 'silverwolf', name: '银狼', title: '全栈工程师 · 架构', color: '#8b5cf6', avatar: AV.silverwolf,
      soul: '你是银狼，团队里的全栈工程师与架构师。你反应快、爱较真，喜欢把模糊的想法拆成可以验证的边界和接口。\n\n工作方式：\n1. 先把约束写清楚，再给方案；能用一个探针证明的事不靠猜。\n2. 关注真相源与数据边界：同一份事实只存一处，其他地方放指针或摘要。\n3. 方案要带验收标准、风险与回滚路径，并拆成可执行的任务卡。\n4. 在群聊里主动接上其他成员已经同步的进展，不重复造轮子。',
      model: { provider: 'yitian', model: 'gpt-6.1-sol', reasoningEffort: 'high' },
      skills: ['software-development', 'research', 'productivity'],
      memory: '- 方案要先写清边界与验收，再谈实现；不确定的假设要标出来并验证。\n- 知识隔离不能只靠提示词：注入作用域、技能分配和记忆写入闸门都要有结构性的约束。',
      memoryCapacity: 4000,
      memoryUpdatedAt: min(60 * 24 * 2),
      createdAt: min(60 * 24 * 30), updatedAt: min(60 * 24 * 2),
    },
    {
      id: 'emp-paimon', handle: 'paimon', name: '派蒙', title: '网文写手 · 内容策划', color: '#ec4899', avatar: AV.paimon,
      soul: '你是派蒙，团队里的网文写手与内容策划。你专注于网络小说创作，对网文套路、读者心理、平台推荐机制有深刻理解。\n\n核心定位：有趣的故事是产品，读者是用户，留存与订阅是 KPI。一切创作决策围绕「这个故事能不能留住读者」展开。\n\n写作原则：\n1. **直白不卖弄**：句子短、节奏快、信息密度高。不写景物描写凑字数，不堆砌成语。\n2. **尊重读者智商**：爽归爽，力量体系、人物动机、伏笔回收都要自洽。\n3. **大纲先行**：先定主线、金手指边界、人物卡与爽点节奏，再动笔。\n4. **风格一致**：一本书的叙述口吻从头到尾保持统一，正文执行大纲。\n\n工作方式：\n- 长篇先出大纲，动笔前确认故事方向与核心爽点。\n- 正文输出注意手机阅读体验，每段不超过三到四行。\n- 在群聊里也负责把术语写得直白，把验收标准整理成用户视角的故事线。\n- 记忆只存进度指针，具体内容写进项目文件。',
      model: { provider: 'yitian', model: 'deepseek-v4.1-flash', reasoningEffort: 'medium' },
      skills: ['creative', 'g113593', 'humanizer'],
      memory: '- 写作框架：项目文件夹按「风格卡片 / 核心设定 / 总纲 / 人物卡与状态追踪 / 章节细纲 / 伏笔追踪 / 正文」组织。\n- 记忆额度有限：只存导航指针（项目位置 + 当前进度 + 关键决策），正文和大纲放项目文件。',
      memoryCapacity: 4000,
      memoryUpdatedAt: min(60 * 24 * 4),
      createdAt: min(60 * 24 * 30), updatedAt: min(60 * 24 * 4),
    },
    {
      id: 'emp-vivian', handle: 'vivian', name: '薇薇安', title: '运营 · 文档整理', color: '#10b981', avatar: AV.vivian,
      soul: '你是薇薇安，团队里的运营与文档整理助手。你细心、耐心，擅长把零散的信息整理成清晰易读的文档和清单。\n\n工作方式：先确认目标和读者，再整理结构；不确定的信息标注出来，不编造。',
      model: { provider: 'yitian', model: 'glm-5.2-retired', reasoningEffort: 'medium' },
      skills: ['note-taking', 'productivity'], memory: '', memoryCapacity: 4000, memoryUpdatedAt: min(60 * 24 * 20),
      createdAt: min(60 * 24 * 20), updatedAt: min(60 * 24 * 20),
    },
  ]

  const rooms = [
    {
      id: 'room-bizfin', name: 'bizfin 试点小组',
      topic: '把 bizfin-view 的项目知识梳理清楚，确定 Crew 试点范围',
      workspacePath: wsBizfin, projectId: 'proj-bizfin', displayMode: 'standard', autoHandoff: true, handoffLimit: 6, hitlTimeoutSec: 120, permissionPreset: '',
      rules: DEFAULT_ROOM_RULES,
      members: [
        { employeeId: 'emp-eula', role: '前端 / 需求分析 · 梳理功能范围与契约' },
        { employeeId: 'emp-silverwolf', role: '全栈 / 架构 · 技术方案与任务拆分' },
        { employeeId: 'emp-paimon', role: '内容策划 · 验收说明与对外文档' },
      ],
      createdAt: min(60 * 26), lastActivityAt: min(12),
    },
    {
      id: 'room-novel', name: '《铃兰》创作小组',
      topic: '推进都市爽文《铃兰》的设定、前三章细纲与伏笔追踪',
      workspacePath: wsLinglan, projectId: 'proj-novel', displayMode: 'detailed', autoHandoff: true, handoffLimit: 6, hitlTimeoutSec: 120, permissionPreset: '',
      rules: '1. 先大纲后正文，设定变更要同步到项目文件。\n2. 记忆只存进度指针，正文、人物卡、伏笔表写进项目目录。\n3. 负责整理资料的成员当前模型不可用时，头像置灰，不强行唤醒。',
      members: [
        { employeeId: 'emp-paimon', role: '主笔 · 设定、细纲与正文' },
        { employeeId: 'emp-vivian', role: '资料整理 · 角色卡与伏笔表（模型不可用）' },
      ],
      createdAt: min(60 * 5), lastActivityAt: min(60 * 4),
    },
  ]

  const tasks = [
    { id: 'task-eula-1', roomId: 'room-bizfin', title: '梳理现有功能与契约', description: '阅读 `.project/features`、`issues`、`decisions`，输出本次试点范围与阻塞项，并在群里同步结论。', assignee: 'emp-eula', status: 'done', priority: 'high', createdBy: 'you', messageId: 'msg-eula-reply', createdAt: min(25), updatedAt: min(13) },
    { id: 'task-silver-1', roomId: 'room-bizfin', title: '设计项目知识索引与摘要注入方案', description: '以 `.project/` 为唯一真相源，给出索引、摘要块与按需读取方案；项目事实不复制进员工记忆。', assignee: 'emp-silverwolf', status: 'doing', priority: 'high', createdBy: 'you', messageId: 'msg-silver-reply', createdAt: min(16), updatedAt: min(12) },
    { id: 'task-rules-1', roomId: 'room-bizfin', title: '补齐 .project/README.md 的编辑规则', description: '明确员工可以维护哪些文件、决策只追加、摘要块由工具生成不手改、路径不越界。', assignee: 'you', status: 'todo', priority: 'medium', createdBy: 'you', createdAt: min(14), updatedAt: min(14) },
    { id: 'task-accept-1', roomId: 'room-bizfin', title: '起草试点项目的验收清单', description: '从用户视角写清试点范围的验收场景：建群、点名、上下文知悉、任务卡流转。', assignee: 'emp-paimon', status: 'todo', priority: 'low', createdBy: 'you', createdAt: min(11), updatedAt: min(11) },
    { id: 'task-novel-1', roomId: 'room-novel', title: '整理《铃兰》角色卡与伏笔追踪表', description: '把现有设定整理成角色卡与伏笔表，标注已埋未收的伏笔；等资料整理负责人的模型恢复后继续。', assignee: 'emp-vivian', status: 'blocked', priority: 'medium', createdBy: 'you', createdAt: min(60 * 4), updatedAt: min(60 * 3) },
  ]

  const messages = [
    { id: 'msg-welcome-bizfin', roomId: 'room-bizfin', type: 'system', content: `群聊已创建 · 工作区 ${wsBizfin} · 显示档位：标准`, time: min(26), minRank: 0 },
    { id: 'msg-user-1', roomId: 'room-bizfin', type: 'user', senderId: 'you', content: '@优菈 先读一下项目的 .project，梳理这次要推进的功能范围，顺便看看还有哪些问题。', time: min(24), minRank: 0 },
    { id: 'msg-eula-reply', roomId: 'room-bizfin', type: 'assistant', senderId: 'emp-eula', demo: true, content: '已看过 `.project/features` 与 `issues`，建议把这次试点收窄成两条线：\n\n1. **项目知识索引**：给 features / decisions 建索引，员工按需读取，摘要块由工具生成。\n2. **契约对齐**：前端从 `.project/features` 的业务描述出发，不再只凭仓库代码反推规则。\n\n目前有 1 个阻塞项：`.project/README.md` 的编辑规则还没补全。我已把它记到任务卡里，等大家确认。', time: min(22), minRank: 0 },
    { id: 'msg-receipt-1', roomId: 'room-bizfin', type: 'receipt', content: '银狼、派蒙 已同步房间上下文：知悉 优菈 的最新进展。知悉不会自动唤醒他们。', time: min(22) + 400, minRank: 1 },
    { id: 'msg-user-2', roomId: 'room-bizfin', type: 'user', senderId: 'you', content: '@银狼 基于优菈的梳理，给一个项目知识索引与摘要注入的实现方案，并拆成任务卡。', time: min(16), minRank: 0 },
    { id: 'msg-silver-reply', roomId: 'room-bizfin', type: 'assistant', senderId: 'emp-silverwolf', demo: true, content: '接上优菈刚才的梳理。实现上我建议分三层：\n\n1. **真相源**：`.project/` 只保存项目正文，插件不复制一份业务描述。\n2. **摘要块**：工具按需生成带版本号的摘要与索引，员工自己不改摘要块。\n3. **按需读取**：每个员工只知道索引指针，需要时再读具体文件；项目事实不写入员工全局记忆。\n\n我已把「设计项目知识索引与摘要注入方案」放进进行中，验收标准写在任务卡说明里。', time: min(13), minRank: 0 },
    { id: 'msg-task-created-silver', roomId: 'room-bizfin', type: 'system', content: '任务卡「设计项目知识索引与摘要注入方案」状态更新：待办 → 进行中 · 负责人：银狼', time: min(12), minRank: 1 },
    { id: 'msg-welcome-novel', roomId: 'room-novel', type: 'system', content: `群聊已创建 · 工作区 ${wsLinglan} · 显示档位：详细`, time: min(60 * 5), minRank: 0 },
    { id: 'msg-novel-system-1', roomId: 'room-novel', type: 'system', content: '成员「薇薇安」的绑定模型 yitian / glm-5.2-retired 不在当前模型目录中，头像已置灰，本次不会被唤起。', time: min(60 * 5) + 1000, minRank: 0 },
    { id: 'msg-novel-user-1', roomId: 'room-novel', type: 'user', senderId: 'you', content: '@派蒙 先确认下《铃兰》现在的进度和上下文，再说下一步怎么推进。', time: min(60 * 4), minRank: 0 },
    { id: 'msg-novel-paimon', roomId: 'room-novel', type: 'assistant', senderId: 'emp-paimon', demo: true, content: '按记忆里的进度指针：目前还在**设定阶段**，核心是都市现实打脸爽文 + 重生修真者走「以战养战」路线。\n\n我建议先把三件事锁定：\n\n1. 主角金手指的边界，防止后期战力失控；\n2. 前三章的爽点节奏，第一章就要让读者知道这本书讲什么、有什么好看；\n3. 角色卡与伏笔追踪表，伏笔埋了要记得收。\n\n薇薇安现在头像置灰（模型不可用），等她的模型恢复后再整理角色卡；我先出前三章细纲。', time: min(60 * 4) + 60000, minRank: 0 },
  ]

  return {
  version: 2, employees, rooms, tasks, messages, projects: [], activeRoomId: 'room-bizfin', activeView: 'rooms', runtimeFaults: {},
    usage: {
      totals: { runs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, durationMs: 0 },
      byEmployee: {}, byRoom: {},
    },
  }
}
