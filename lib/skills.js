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
    id: 'data-analysis', name: 'data-analysis', description: '数据口径、指标定义与分析核对',
    version: '1.0.0',
    body: '# data-analysis\n\n数据分析工作法：\n1. 先确认业务问题、指标定义、统计范围与时间窗口。\n2. 每个结论附数据来源、计算过程与可复核的证据，区分事实、推断与假设。\n3. 发现异常先核对口径与数据质量，再定位原因。\n4. 输出结论、依据、风险与后续行动，避免只给数字不给解释。',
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
