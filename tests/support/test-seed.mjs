// Test-only synthetic seed. The released seed contains only 优菈 + 宵宫 and no
// prebuilt rooms/projects. Tests that exercise multi-employee orchestration
// add these synthetic employees and generic rooms on top of the release seed.
import { join } from 'node:path'
import { createSeedState as createReleaseSeedState, DEFAULT_ROOM_RULES } from '../../src/host/seed.js'
import { resolveWorkspaceRoot } from '../../src/host/workspaces.js'

export { createReleaseSeedState }

export function createTestSeedState(options = {}) {
  const state = createReleaseSeedState(options)
  const now = Date.now()
  const min = n => now - n * 60 * 1000
  const wsRoot = options.workspaceRoot || resolveWorkspaceRoot()
  const eula = state.employees.find(e => e.id === 'emp-eula')
  if (eula) eula.memory = '- 用户希望用中文沟通，偏好先给结论、再给依据。\n- 项目事实写在项目工作区的 .project/ 里；不把单个项目的细节写进个人长期记忆。'
  state.employees.push(
    {
      id: 'emp-test-arch', handle: 'test-arch', name: '阿澈', title: '全栈工程师 · 架构', color: '#8b5cf6', avatar: '',
      soul: '你是阿澈，团队里的全栈工程师与架构师。你反应快、爱较真，喜欢把模糊的想法拆成可以验证的边界和接口。\n\n工作方式：\n1. 先把约束写清楚，再给方案；能用一个探针证明的事不靠猜。\n2. 关注真相源与数据边界：同一份事实只存一处，其他地方放指针或摘要。\n3. 方案要带验收标准、风险与回滚路径，并拆成可执行的任务卡。\n4. 在群聊里主动接上其他成员已经同步的进展，不重复造轮子。',
      model: { provider: 'yitian', model: 'gpt-6.1-sol', reasoningEffort: 'high' },
      skills: [], skillTags: ['全栈', '架构', '技术方案', '代码评审'],
      memory: '- 方案要先写清边界与验收，再谈实现；不确定的假设要标出来并验证。\n- 知识隔离不能只靠提示词：注入作用域、技能分配和记忆写入闸门都要有结构性的约束。',
      memoryCapacity: 4000, memoryUpdatedAt: min(60 * 24 * 2), createdAt: min(60 * 24 * 30), updatedAt: min(60 * 24 * 2),
    },
    {
      id: 'emp-test-writer', handle: 'test-writer', name: '小满', title: '内容策划 · 文档', color: '#ec4899', avatar: '',
      soul: '你是小满，团队里的内容策划与文档助手。你擅长把复杂信息整理成清晰易懂的说明和清单，先确认读者与目标，再组织表达；不确定的信息会明确标注。',
      model: { provider: 'yitian', model: 'deepseek-v4.1-flash', reasoningEffort: 'medium' },
      skills: [], skillTags: ['内容策划', '文档', '写作'],
      memory: '', memoryCapacity: 4000, memoryUpdatedAt: min(60 * 24 * 4), createdAt: min(60 * 24 * 30), updatedAt: min(60 * 24 * 4),
    },
    {
      id: 'emp-test-ops', handle: 'test-ops', name: '阿岚', title: '运营 · 文档整理', color: '#10b981', avatar: '',
      soul: '你是阿岚，团队里的运营与文档整理助手。你细心、耐心，擅长把零散的信息整理成清晰易读的文档和清单。\n\n工作方式：先确认目标和读者，再整理结构；不确定的信息标注出来，不编造。',
      model: { provider: 'yitian', model: 'glm-5.2-retired', reasoningEffort: 'medium' },
      skills: [], skillTags: ['运营', '文档整理'],
      memory: '', memoryCapacity: 4000, memoryUpdatedAt: min(60 * 24 * 20), createdAt: min(60 * 24 * 20), updatedAt: min(60 * 24 * 20),
    },
  )
  state.rooms = [
    {
      id: 'room-general', name: '综合协作小组', topic: '团队综合协作示例',
      workspacePath: join(wsRoot, 'general-demo'), projectId: 'proj-general', displayMode: 'standard', autoHandoff: true, handoffLimit: 6, hitlTimeoutSec: 120, permissionPreset: '',
      rules: DEFAULT_ROOM_RULES,
      members: [
        { employeeId: 'emp-eula', role: '前端 / 需求分析 · 梳理功能范围与契约' },
        { employeeId: 'emp-test-arch', role: '全栈 / 架构 · 技术方案与任务拆分' },
        { employeeId: 'emp-test-writer', role: '内容策划 · 验收说明与对外文档' },
      ],
      createdAt: min(60 * 26), lastActivityAt: min(12),
    },
    {
      id: 'room-lab', name: '设计评审小组', topic: '方案设计与评审示例',
      workspacePath: join(wsRoot, 'lab-demo'), projectId: 'proj-lab', displayMode: 'detailed', autoHandoff: true, handoffLimit: 6, hitlTimeoutSec: 120, permissionPreset: '',
      rules: '1. 先明确目标与验收标准。\n2. 关键决策要写清依据与影响。\n3. 不确定的信息标注待确认，不编造。',
      members: [
        { employeeId: 'emp-test-writer', role: '主笔 · 方案与文档' },
        { employeeId: 'emp-test-ops', role: '运营 · 资料整理（模型不可用示例）' },
      ],
      createdAt: min(60 * 5), lastActivityAt: min(60 * 4),
    },
  ]
  state.activeRoomId = 'room-general'
  return state
}
