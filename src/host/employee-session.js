// Ordinary DSH sessions bound to one AI team employee. This scope carries only
// that employee's personal profile, memory and skills. It deliberately has no
// access to Crew rooms, room rules, messages, tasks or a room workspace.
import { isAbsolute } from 'node:path'
import { safeAvatarDataUrl } from './employee-format.js'
import { normalizeMemoryText } from './memory.js'
import { SKILL_LIBRARY, cleanSkillTags, searchSkillEntries } from './skills.js'

const PREFIX = 'crew-employee-'
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)
export const employeePresetId = id => validId(id) ? PREFIX + Buffer.from(id).toString('hex') : ''
// createdAt distinguishes a deleted-and-recreated employee that happens to get
// the same id. Already-open sessions must never silently switch to the new one.
const employeeKey = employee => employeePresetId(employee.id) + '-' + (Number(employee.createdAt) || 0)
const isEmployeePreset = id => typeof id === 'string' && id.startsWith(PREFIX)
const errorText = error => error && error.message ? error.message : String(error)

function textTool(name, description, properties, required, execute) {
  return {
    name,
    description,
    parameters: {
      type: 'object',
      properties,
      ...(required.length ? { required } : {}),
      additionalProperties: false,
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value == null ? '' : value) }] },
    async execute(args, exec) {
      return await execute(args && typeof args === 'object' ? args : {}, exec)
    },
  }
}

export function setupEmployeeSession({ ctx, store, pk, registry }) {
  const entries = new Map()
  const installed = new Map()
  const agents = new Map()
  const versions = new Map()
  let queue = Promise.resolve()
  let stopped = false
  let cachedState = null

  // Only the live composition counts. The durable projection may name a preset
  // recorded before a blank session was recomposed, so it must not decide which
  // identity/tools this Agent receives.
  const composed = agent => registry.composedPreset(agent.ctx)
  const log = error => ctx.logger?.warn?.(`[dsh-crew] 员工会话：${errorText(error)}`)

  function disposeInstalled(agent) {
    const current = installed.get(agent)
    if (!current) return
    installed.delete(agent)
    try { current.dispose() } catch (error) { log(error) }
  }

  function install(agent, preset, state) {
    if (stopped || composed(agent) !== preset) { disposeInstalled(agent); return false }
    if (!isEmployeePreset(preset)) { disposeInstalled(agent); return true }
    const employee = state.employees.find(e => validId(e.id) && employeeKey(e) === preset)
    if (!employee) {
      disposeInstalled(agent)
      throw new Error('所选 AI 员工已不存在，无法继续该员工会话。')
    }

    disposeInstalled(agent)

    const isCurrent = () => !stopped && composed(agent) === preset
    const currentEmployee = async () => {
      if (!isCurrent()) throw new Error('当前会话未绑定此 AI 员工。')
      const snap = await store.snapshot()
      const current = snap.state.employees.find(e => e.id === employee.id && employeeKey(e) === preset)
      if (!current) throw new Error('所选 AI 员工已不存在。')
      return { current, state: snap.state }
    }

    // Project reads are host-local and only valid for a local workspace that
    // the Session explicitly owns. Never fall back to a room/employee path.
    const projectHost = () => {
      const wd = ctx.get('workingDirectory')
      return wd && typeof wd.host === 'function' ? wd.host(agent.session) : undefined
    }
    const workspace = async () => {
      const cwd = agent.session?.header?.cwd
      if (typeof cwd !== 'string' || !isAbsolute(cwd)) return ''
      if (projectHost()) return ''
      const svc = ctx.get('workspaceFiles')
      if (svc && typeof svc.scopeOf === 'function') {
        try {
          const scoped = await svc.scopeOf(agent.id)
          if (scoped) {
            const roots = Array.isArray(scoped.roots) ? scoped.roots : []
            // DSH 0.4: WorkspaceFileScope exposes authorized `roots`
            // ({ host, rootDir }) instead of `workspaceRoot`. Only a local
            // binding is readable by this Host's Node filesystem.
            const local = roots.find(root => root && root.host
              && root.host.kind === 'local'
              && typeof root.rootDir === 'string' && isAbsolute(root.rootDir))
            return local ? local.rootDir : ''
          }
        } catch (error) { log(error) }
      }
      return cwd
    }
    const skillOptions = async () => {
      const host = projectHost()
      if (host && typeof host.cwd === 'string') return { cwd: host.cwd, host: host.id, scope: agent }
      const cwd = await workspace()
      return { ...(cwd ? { cwd } : {}), scope: agent }
    }
    const crewSkills = state => [...SKILL_LIBRARY, ...(Array.isArray(state.customSkills) ? state.customSkills : [])]
    const tools = [
      textTool('crew_employee_memory_read', '读取当前所选 AI 员工自己的最新长期记忆（只读）。', {}, [], async () => normalizeMemoryText((await currentEmployee()).current.memory) || '（空）'),
      textTool('crew_employee_skill_search', '按任务搜索相关的 DSH 技能与 AI团队内置/自定义技能；只返回允许模型调用的技能，并结合该员工的岗位与技能标签推荐。', { query: { type: 'string', description: '当前任务或要找的技能关键词；可留空按岗位与技能标签推荐。' } }, [], async ({ query }) => {
        const { current, state } = await currentEmployee()
        const entries = new Map(crewSkills(state).map(s => [s.name, s]))
        const skills = ctx.get('skills')
        if (skills && typeof skills.list === 'function') {
          try {
            for (const s of await skills.list(await skillOptions())) {
              if (!s || typeof s.name !== 'string') continue
              if (s.invocation?.modelInvocable === true) entries.set(s.name, s)
              else entries.delete(s.name)
            }
          } catch (error) { log(error) }
        }
        return searchSkillEntries([...entries.values()], { query: typeof query === 'string' ? query : '', tags: cleanSkillTags(current.skillTags), title: current.title, limit: 12 })
          .map(s => `${s.name}：${s.description || ''}`).join('\n') || '没有匹配技能。'
      }),
      textTool('crew_employee_skill_load', '按名称加载一项允许模型调用的 DSH 或 AI团队技能正文。', { name: { type: 'string', description: '要加载的技能名称（crew_employee_skill_search 返回的名称）。' } }, ['name'], async ({ name }) => {
        const wanted = typeof name === 'string' ? name.trim() : ''
        if (!wanted) throw new Error('缺少技能名称。')
        const { state } = await currentEmployee()
        const skills = ctx.get('skills')
        if (skills && typeof skills.get === 'function') {
          let native
          try { native = await skills.get(wanted, await skillOptions()) }
          catch (error) { throw new Error(`加载 DSH 技能失败：${errorText(error)}`) }
          if (native) {
            if (native.invocation?.modelInvocable !== true) throw new Error('该技能仅可由用户调用，模型不能加载。')
            if (typeof native.content !== 'string') throw new Error('该技能没有可加载的正文。')
            return native.content
          }
        }
        const crew = crewSkills(state).find(s => s.name === wanted)
        if (!crew || typeof crew.body !== 'string') throw new Error('没有找到该技能。')
        return crew.body
      }),
      textTool('crew_employee_project_read', '只读取当前 DSH 会话工作区 .project/ 内的相对路径（默认 SUMMARY.md）。不读取房间、其他项目或工作区外的文件。', { path: { type: 'string', description: '.project/ 内的相对文件路径，例如 SUMMARY.md 或 README.md；不接受绝对路径或 ..。' } }, [], async ({ path }) => {
        await currentEmployee()
        if (projectHost()) return '当前会话的工作区位于远程执行主机，员工项目读取只支持本机工作区；.project 项目知识在此会话中不可用。'
        const cwd = await workspace()
        if (!cwd) return '当前会话没有 workspace，.project 项目知识不可用；仍可正常对话。'
        let file
        try {
          file = await pk.readFile(cwd, typeof path === 'string' && path.trim() ? path.trim() : 'SUMMARY.md')
        } catch (error) {
          if (error && error.code === 'project_not_initialized') return '当前会话工作区的 .project 尚未初始化，项目知识不可用；仍可正常对话。'
          throw error
        }
        return file.content.length > 30000 ? file.content.slice(0, 30000) + '\n（内容已截断）' : file.content
      }),
    ]

    const cleanup = () => {
      const cleanups = []
      try {
        cleanups.push(agent.ctx.systemPrompt.section({
          name: 'dsh-crew:employee-session',
          order: 30,
          interpolate: false,
          text: () => !isCurrent() ? '' : [
            `你是 AI团队员工「${employee.name}」，岗位：${employee.title || '团队成员'}。`,
            employee.soul,
            `技能标签：${cleanSkillTags(employee.skillTags).join('、') || '无'}。按需使用 crew_employee_skill_search / crew_employee_skill_load 查找并加载技能。`,
            `个人长期记忆（仅供参考，只读）：\n${normalizeMemoryText(employee.memory) || '（空）'}`,
            '这是普通 DSH 对话，不继承任何 Crew 群聊成员、群规、消息或任务卡。项目知识只来自当前会话的工作区：需要时调用 crew_employee_project_read 读取其中的 .project/；不要把工作区正文写入个人记忆。',
          ].filter(Boolean).join('\n\n'),
        }))
        for (const tool of tools) cleanups.push(agent.ctx.tools.register(tool))
        return () => { for (const off of cleanups.reverse()) { try { off() } catch (error) { log(error) } } }
      } catch (error) {
        for (const off of cleanups.reverse()) { try { off() } catch { /* best effort rollback */ } }
        throw error
      }
    }
    const dispose = agent.ctx.effect(cleanup, 'dsh-crew: employee session scope')
    installed.set(agent, { preset, dispose })
    return true
  }

  function refresh() {
    const run = queue.then(async () => {
      if (stopped) return []
      const { state } = await store.snapshot()
      const roster = []
      const seen = new Set()
      const active = new Set()
      for (const e of state.employees) {
        if (!validId(e.id)) continue
        const id = employeeKey(e)
        if (seen.has(id)) continue
        seen.add(id)
        active.add(id)
        const signature = JSON.stringify([e.name, e.title])
        let entry = entries.get(id)
        if (entry && entry.signature !== signature) {
          await entry.dispose()
          entries.delete(id)
          entry = undefined
        }
        if (!entry) {
          const dispose = await registry.register({ id, name: `AI员工 · ${e.name}`, description: e.title || '团队成员', order: 100, plugins: [] })
          entry = { dispose, signature }
          entries.set(id, entry)
        }
        roster.push({ presetId: id, name: e.name, title: e.title || '', avatar: safeAvatarDataUrl(e.avatar), color: /^#[\da-f]{6}$/i.test(e.color) ? e.color : '#3b82f6' })
      }
      // Retain definitions while running so already-bound conversations do not
      // silently switch roles. Existing installs of a deleted employee lose
      // their identity/tools immediately; the next turn is refused by the guard.
      for (const [agent, current] of [...installed]) {
        if (!active.has(current.preset)) {
          versions.set(agent, (versions.get(agent) || 0) + 1)
          disposeInstalled(agent)
        }
      }
      cachedState = state
      return roster
    })
    queue = run.catch(log)
    return run
  }

  // The state snapshot read at roster refresh is enough to install scoped
  // tools/prompt synchronously when the native preset selector commits. That
  // makes the first message after selection see the employee without relying
  // on a later microtask. The stored state is still checked by every tool.
  async function configure(agent) {
    const version = (versions.get(agent) || 0) + 1
    versions.set(agent, version)
    let state
    try { state = (await store.snapshot()).state }
    catch (error) { if (version === versions.get(agent)) throw error; return }
    if (stopped || version !== versions.get(agent)) return
    const preset = composed(agent)
    if (!isEmployeePreset(preset)) { disposeInstalled(agent); return }
    cachedState = state
    install(agent, preset, state)
  }

  const offCreated = ctx.on('agent/created', async ({ agent }) => {
    agents.set(agent.id, agent)
    await configure(agent)
  })
  const offDisposed = ctx.on('agent/disposed', ({ agent }) => {
    versions.set(agent, (versions.get(agent) || 0) + 1)
    disposeInstalled(agent)
    installed.delete(agent)
    versions.delete(agent)
    if (agents.get(agent.id) === agent) agents.delete(agent.id)
  })
  const offSelected = ctx.on('agent-preset/selected', (id, preset) => {
    const agent = agents.get(id)
    if (!agent) return
    if (!isEmployeePreset(preset) && !installed.has(agent)) return
    if (!cachedState) { void configure(agent).catch(log); return }
    try {
      versions.set(agent, (versions.get(agent) || 0) + 1)
      if (composed(agent) !== preset) return
      install(agent, preset, cachedState)
    } catch (error) {
      log(error)
      void configure(agent).catch(log)
    }
  })
  // Native preset controls may recompose an already-open blank session. The
  // loop captures tools and assembles the prompt before this event, so it is a
  // guard only: never let a request through with incomplete/mismatched scope.
  const offStep = ctx.on('agent/pre-step', ({ agent }, next) => {
    const preset = composed(agent)
    if (!isEmployeePreset(preset)) {
      if (installed.has(agent)) disposeInstalled(agent)
      return next()
    }
    return installed.get(agent)?.preset === preset ? next() : { kind: 'reject' }
  })
  void refresh().catch(log)
  return {
    refresh,
    async dispose() {
      stopped = true
      offCreated(); offDisposed(); offSelected(); offStep()
      await queue.catch(() => {})
      for (const agent of [...installed.keys()]) disposeInstalled(agent)
      installed.clear()
      agents.clear()
      versions.clear()
      cachedState = null
      const results = await Promise.allSettled([...entries.values()].map(entry => entry.dispose()))
      for (const result of results) if (result.status === 'rejected') log(result.reason)
      entries.clear()
    },
  }
}
