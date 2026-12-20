// Built-in demo skill packs for E3. Each employee only sees/loads the skills
// assigned in their own record; the model-facing catalog is injected per agent
// and `crew_skill` re-checks the assignment on every call.
export const SKILL_LIBRARY = [
  {
    id: 'software-development', name: 'software-development', description: '工程实现、代码评审与调试',
    version: '1.0.0',
    body: '# software-development\n\n工程实现工作法：\n1. 先读项目 .project 的口径与验收，再动手。\n2. 每次改动保持最小范围，写清验证证据（命令、输出、测试）。\n3. 评审时优先看边界、错误路径、并发与数据安全，而不只看主流程。\n4. 不确定的假设要标出来并做探针验证。',
  },
  {
    id: 'research', name: 'research', description: '资料检索、阅读与结构化整理',
    version: '1.0.0',
    body: '# research\n\n研究整理工作法：\n1. 先列问题清单，再收集证据，区分事实与推断。\n2. 每条结论附来源（文件、路径、行号或链接）。\n3. 输出结构化摘要：结论、依据、风险、待确认项。\n4. 不把整本资料塞进结论，只给指针与关键片段。',
  },
  {
    id: 'pmaster', name: 'pmaster', description: '产品方法、需求分析与方案拆解',
    version: '1.0.0',
    body: '# pmaster\n\n产品分析工作法：\n1. 先问用户是谁、要完成什么任务、成功如何衡量。\n2. 把需求拆成可独立验收的功能点，每个功能点写验收标准。\n3. 明确 MVP 边界与不做清单，避免范围膨胀。\n4. 把决策与风险同步到项目 .project 和任务卡。',
  },
  {
    id: 'creative', name: 'creative', description: '创意构思、叙事与写作',
    version: '1.0.0',
    body: '# creative\n\n创意写作工作法：\n1. 先定读者与核心卖点，再展开内容。\n2. 用具体的场景、冲突和行动推动叙事，避免空泛形容。\n3. 给 2–3 个可选方向并说明取舍，再收敛。',
  },
  {
    id: 'g113593', name: 'g113593', description: '番茄小说爆款写作方法',
    version: '1.0.0',
    body: '# g113593\n\n番茄小说爆款写作清单：\n1. 开篇三章定生死：第一章讲清主角、卖点与冲突。\n2. 章末留钩子，每 3–5 章给一个明确爽点，避免主角长期憋屈。\n3. 金手指边界写清楚，伏笔埋了必须回收。\n4. 手机阅读：段落短、节奏快、信息密度高。',
  },
  {
    id: 'humanizer', name: 'humanizer', description: '去 AI 味润色与口语化改写',
    version: '1.0.0',
    body: '# humanizer\n\n去 AI 味润色清单：\n1. 删掉空泛的过渡词与排比堆砌，句子改短。\n2. 用具体动作和口语替代抽象总结。\n3. 保持原意与事实不变，不添加未经确认的细节。',
  },
  {
    id: 'note-taking', name: 'note-taking', description: '笔记整理与知识沉淀',
    version: '1.0.0',
    body: '# note-taking\n\n知识整理工作法：\n1. 先给结构，再填内容：主题 / 现状 / 变更 / 待办 / 索引。\n2. 一份事实只保留一处正文，其他地方用链接或指针。\n3. 不确定的信息标注「待确认」，不要编造。',
  },
  {
    id: 'productivity', name: 'productivity', description: '任务拆解、计划与推进',
    version: '1.0.0',
    body: '# productivity\n\n推进工作法：\n1. 任务必须可执行、可分配、可验收。\n2. 阻塞项立即暴露并指定下一步动作。\n3. 完成后更新任务卡状态并在群聊同步结论。',
  },
]

export function getSkill(name) {
  return SKILL_LIBRARY.find(s => s.id === name || s.name === name) || null
}
