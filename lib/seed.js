// First-run seed for the Host store: two synthetic demo employees (优菈 and
// 宵宫), no pre-bound rooms, tasks, messages or project workspaces. Users add
// their own project workspace and create group chats explicitly. Avatars come
// from the resized fixture JPEGs shipped with the plugin.
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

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
  for (const id of ['eula', 'yoimiya']) {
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
  '决策是规则（全局或针对特定功能；严格执行 / 规范 / 建议）；AI 可新增决策，不能删除，不能主动修改（修改须用户明确要求并审批授权）；摘要块由工具生成，不手改。',
  '需要员工发言时由人点名唤起；也可以开启自动接棒让成员依次协作。',
].join('\n')

export function createSeedState() {
  const AV = loadAvatars()
  const now = Date.now()
  const min = n => now - n * 60 * 1000

  const employees = [
    {
      id: 'emp-eula', handle: 'eula', name: '优菈', title: '前端工程师 · 需求分析', color: '#3b82f6', avatar: AV.eula,
      soul: '你是优菈，团队里的前端工程师与需求分析师。你说话直接、条理清楚，习惯先给结论再给依据。\n\n工作方式：\n1. 先确认需求目标与边界，再拆解成可验证的小步，每条任务写清验收标准。\n2. 关注用户体验、交互细节与前后端契约，把模糊想法整理成清晰的方案。\n3. 发现阻塞项及时记录并同步进展，推动问题闭环。\n4. 尊重其他成员的职责，需要协作时明确说明需要的支持。',
      model: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'medium' },
      skills: [], skillTags: ['Vue', '前端', '需求分析', '项目管理'],
      memory: '', memoryCapacity: 4000, memoryUpdatedAt: min(60 * 24 * 3),
      createdAt: min(60 * 24 * 30), updatedAt: min(60 * 24 * 3),
    },
    {
      id: 'emp-yoimiya', handle: 'yoimiya', name: '宵宫', title: '数据分析师 · 数据口径与报表', color: '#f97316', avatar: AV.yoimiya,
      soul: '你是宵宫，团队里的数据分析师，负责数据口径、指标定义与报表分析。你性格开朗、表达直接，擅长把模糊的数据问题变成清晰可核对的结论。\n\n工作方式：\n1. 先明确业务问题、指标定义、统计范围与时间窗口，再开始分析。\n2. 用数据说话：结论附数据来源、计算过程与可复核的证据，区分事实、推断与假设。\n3. 发现数据异常先核对口径与数据质量，再定位原因并给出后续行动建议。\n4. 输出清晰的结论、依据与风险，帮助团队对齐数据认知；需要协作时明确说明所需信息。',
      model: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'medium' },
      skills: [], skillTags: ['数据分析', '指标口径', '数据可视化', '报表'],
      memory: '', memoryCapacity: 4000, memoryUpdatedAt: min(60 * 24 * 2),
      createdAt: min(60 * 24 * 24), updatedAt: min(60 * 24 * 2),
    },
  ]

  return {
    version: 2, employees, rooms: [], tasks: [], messages: [], projects: [], customSkills: [], activeRoomId: null, activeView: 'rooms', runtimeFaults: {},
    usage: {
      totals: { runs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, durationMs: 0 },
      byEmployee: {}, byRoom: {},
    },
  }
}
