// Ordinary DSH employee presets: roster DTO, first-turn scope, lifecycle and
// workspace-bounded project knowledge. Uses fake DSH Host contracts so the
// behavior is tested without a live model call or the daily DSH profile.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { setupEmployeeSession, employeePresetId } from '../src/host/employee-session.js'
import { ProjectKnowledge } from '../src/host/project.js'
import { createApiHandler } from '../src/host/index.js'
import { createTestSeedState } from './support/test-seed.mjs'
import { createMiniRenderer } from './support/mini-react.mjs'

const MARK = {
  persona: 'PERSONA_MARK_A',
  memoryA: 'MEMORY_SECRET_A',
  memoryB: 'MEMORY_SECRET_B',
  room: 'ROOM_SECRET_NAME',
  rules: 'ROOM_SECRET_RULE',
  role: 'ROOM_SECRET_ROLE',
  message: 'ROOM_SECRET_MESSAGE',
  task: 'ROOM_SECRET_TASK',
}

function seededState() {
  const state = createTestSeedState()
  const [a, b] = state.employees
  a.name = '测试员工甲'
  a.title = '前端工程师'
  a.soul = `甲的人设：严谨、先验证再下结论。(${MARK.persona})`
  a.memory = `- ${MARK.memoryA}\n- 保留我的个人偏好`
  a.skillTags = ['前端', '需求分析', '调试']
  a.avatar = 'data:image/png;base64,AAAA'
  a.color = '#123456'
  b.name = '测试员工乙'
  b.memory = `- ${MARK.memoryB}`
  b.avatar = 'javascript:alert(1)'
  b.color = 'not-a-color'
  state.employees.push(
    { id: 'Manual_ID-2', name: '手工员工', title: '测试岗位', soul: '手工人设', memory: '手工记忆', skillTags: [], createdAt: 123 },
    { id: 'bad id', name: '无效员工', title: '不应出现' },
  )
  state.customSkills = [{ name: 'custom-crew', description: 'Crew 自定义技能', whenToUse: '自定义场景', tags: ['自定义'], body: 'CUSTOM_CREW_BODY' }]
  state.rooms[0].name = MARK.room
  state.rooms[0].rules = MARK.rules
  state.rooms[0].members[0].role = MARK.role
  state.tasks.push({ id: 'room-task-secret', roomId: state.rooms[0].id, title: MARK.task, description: '', assignee: a.id, status: 'todo', priority: 'low', createdAt: 1, updatedAt: 1 })
  state.messages.push({ id: 'room-message-secret', roomId: state.rooms[0].id, type: 'user', senderId: 'you', content: MARK.message, createdAt: 1 })
  return state
}

function fakeHost({ services = {} } = {}) {
  const handlers = new Map()
  const warns = []
  const ctx = {
    logger: { warn(message) { warns.push(String(message)) } },
    get(name) { return services[name] },
    on(name, fn) {
      const list = handlers.get(name) || []
      list.push(fn)
      handlers.set(name, list)
      return () => {
        const current = handlers.get(name) || []
        const index = current.indexOf(fn)
        if (index >= 0) current.splice(index, 1)
      }
    },
  }
  async function fire(name, ...args) {
    let last
    for (const fn of [...(handlers.get(name) || [])]) last = await fn(...args)
    return last
  }
  function fireSync(name, ...args) {
    let last
    for (const fn of [...(handlers.get(name) || [])]) last = fn(...args)
    return last
  }
  return { ctx, fire, fireSync, warns, handlers, services }
}

function fakeRegistry() {
  const defs = new Map()
  const registrations = []
  return {
    defs,
    registrations,
    async register(definition) {
      if (defs.has(definition.id)) throw new Error(`Duplicate agent preset: ${definition.id}`)
      defs.set(definition.id, definition)
      registrations.push(definition)
      let disposed = false
      return async () => {
        if (disposed) return
        disposed = true
        if (defs.get(definition.id) === definition) defs.delete(definition.id)
      }
    },
    composedPreset(ctx) { return ctx.__composed },
  }
}

function fakeAgent(id, preset, cwd) {
  const sections = new Map()
  const tools = new Map()
  const effects = []
  const agent = {
    id,
    session: { id, header: { cwd } },
    sections,
    tools,
    effects,
    ctx: {
      __composed: preset,
      effect(cleanup) {
        const off = cleanup()
        let disposed = false
        const disposer = () => {
          if (disposed) return
          disposed = true
          if (typeof off === 'function') off()
        }
        effects.push(disposer)
        return disposer
      },
      systemPrompt: {
        section(definition) {
          if (sections.has(definition.name)) throw new Error(`duplicate section ${definition.name}`)
          sections.set(definition.name, definition)
          return () => { if (sections.get(definition.name) === definition) sections.delete(definition.name) }
        },
      },
      tools: {
        register(tool) {
          if (tools.has(tool.name)) throw new Error(`duplicate tool ${tool.name}`)
          tools.set(tool.name, tool)
          return () => { if (tools.get(tool.name) === tool) tools.delete(tool.name) }
        },
      },
    },
  }
  return agent
}

function makeProject(root, summary) {
  mkdirSync(join(root, '.project'), { recursive: true })
  writeFileSync(join(root, '.project', 'SUMMARY.md'), summary, 'utf8')
  writeFileSync(join(root, '.project', 'README.md'), `README ${summary}`, 'utf8')
  writeFileSync(join(root, 'outside.txt'), `OUTSIDE ${summary}`, 'utf8')
}

async function harness({ skills } = {}) {
  const state = seededState()
  const store = { state, async snapshot() { return { state, rev: 1 } } }
  const registry = fakeRegistry()
  const wsA = mkdtempSync(join(tmpdir(), 'dsh-crew-employee-a-'))
  const wsB = mkdtempSync(join(tmpdir(), 'dsh-crew-employee-b-'))
  makeProject(wsA, 'PROJECT_A_SUMMARY')
  makeProject(wsB, 'PROJECT_B_SUMMARY')
  state.rooms[0].workspacePath = wsA
  const scopeRoots = new Map()
  const remotes = new Map()
  const listCalls = []
  const getCalls = []
  const skillService = skills || {
    async list(options) {
      listCalls.push(options)
      return [
        { name: 'native-model', description: '模型可用的原生技能', whenToUse: '测试', tags: ['原生'], invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'user-only', description: '只允许用户调用', whenToUse: '隐藏', invocation: { modelInvocable: false, userInvocable: true } },
        { name: 'software-development', description: '同名用户专属技能覆盖 Crew 技能', invocation: { modelInvocable: false, userInvocable: true } },
      ]
    },
    async get(name) {
      getCalls.push(name)
      if (name === 'native-model') return { name, content: 'NATIVE_MODEL_BODY', invocation: { modelInvocable: true, userInvocable: true } }
      if (name === 'user-only') return { name, content: 'USER_ONLY_BODY', invocation: { modelInvocable: false, userInvocable: true } }
      if (name === 'software-development') return { name, content: 'HIDDEN_OVERRIDE_BODY', invocation: { modelInvocable: false, userInvocable: true } }
      return undefined
    },
  }
  const services = {
    skills: skillService,
    workspaceFiles: {
      async scopeOf(id) {
        if (!scopeRoots.has(id)) return undefined
        const root = scopeRoots.get(id)
        return { sessionId: id, roots: root ? [{ host: { kind: 'local' }, rootDir: root }] : [] }
      },
    },
    workingDirectory: { host(session) { return remotes.get(session.id) } },
  }
  const host = fakeHost({ services })
  const pk = new ProjectKnowledge()
  const service = setupEmployeeSession({ ctx: host.ctx, store, pk, registry })
  const initialRoster = await service.refresh()
  const create = async (id, preset, cwd, mapRoot) => {
    const agent = fakeAgent(id, preset, cwd)
    if (mapRoot !== undefined) scopeRoots.set(id, mapRoot)
    await host.fire('agent/created', { agent })
    return agent
  }
  return { state, store, registry, host, pk, service, wsA, wsB, scopeRoots, remotes, skillService, listCalls, getCalls, initialRoster, create }
}

test('roster exposes only safe display metadata, stable stored presets and fails over deleted roles', async () => {
  const h = await harness()
  try {
    const rows = h.initialRoster
    const eulaId = employeePresetId('emp-eula')
    assert.equal(eulaId, 'crew-employee-' + Buffer.from('emp-eula').toString('hex'))
    assert.equal(rows[0].presetId, eulaId + '-' + (Number(h.state.employees[0].createdAt) || 0))
    assert.equal(rows[1].presetId, (eulaId.slice(0, 'crew-employee-'.length)) + Buffer.from('emp-yoimiya').toString('hex') + '-' + (Number(h.state.employees[1].createdAt) || 0))
    assert.ok(rows.some(r => r.name === '手工员工' && r.presetId.includes(Buffer.from('Manual_ID-2').toString('hex'))), 'mixed-case/manual employee ids are supported')
    assert.equal(rows.some(r => r.name === '无效员工'), false, 'invalid ids are not published')
    for (const row of rows) assert.deepEqual(Object.keys(row).sort(), ['avatar', 'color', 'name', 'presetId', 'title'])
    assert.equal(rows[0].avatar, 'data:image/png;base64,AAAA')
    assert.equal(rows[1].avatar, '')
    assert.equal(rows[1].color, '#3b82f6')
    const serialized = JSON.stringify(rows)
    for (const secret of [MARK.persona, MARK.memoryA, MARK.memoryB, MARK.room, MARK.rules, MARK.message, MARK.task, 'soul']) {
      assert.equal(serialized.includes(secret), false, `roster must not expose ${secret}`)
    }
    for (const id of [rows[0].presetId, rows[1].presetId]) {
      const definition = h.registry.defs.get(id)
      assert.ok(definition)
      assert.deepEqual(definition.plugins, [], 'employee presets mount no Crew room plugin tree')
      assert.match(definition.name, /^AI员工 · /)
    }
    const registeredBefore = h.registry.registrations.length
    await h.service.refresh()
    assert.equal(h.registry.registrations.length, registeredBefore, 'unchanged employees are not re-registered')

    // A profile rename updates the definition for new sessions, not the
    // already-installed identity of an existing blank session.
    const agentOld = await h.create('agent-rename-old', rows[0].presetId, h.wsB, h.wsB)
    h.state.employees[0].name = '测试员工甲·新名'
    await h.service.refresh()
    assert.equal(h.registry.registrations.length, registeredBefore + 1)
    assert.match(h.registry.defs.get(rows[0].presetId).name, /新名/)
    assert.match(agentOld.sections.get('dsh-crew:employee-session').text({}), /测试员工甲/)
    const agentNew = await h.create('agent-rename-new', rows[0].presetId, h.wsB, h.wsB)
    assert.match(agentNew.sections.get('dsh-crew:employee-session').text({}), /测试员工甲·新名/)

    // Deleting an employee retires existing installs immediately, retains the
    // definition so the old session cannot silently fall back to another role,
    // and rejects future turns/new session activation for that role.
    const oldReadTool = agentOld.tools.get('crew_employee_memory_read')
    h.state.employees = h.state.employees.filter(e => e.id !== 'emp-eula')
    const rosterAfterDelete = await h.service.refresh()
    assert.equal(rosterAfterDelete.some(r => r.presetId === rows[0].presetId), false)
    assert.equal(h.registry.defs.has(rows[0].presetId), true, 'definition is retained to fail closed rather than silently switch')
    assert.equal(agentOld.sections.size, 0)
    assert.equal(agentOld.tools.size, 0)
    assert.ok(h.registry.registrations.length >= registeredBefore + 1)
    const next = () => 'next-called'
    assert.deepEqual(h.host.fireSync('agent/pre-step', { agent: agentOld }, next), { kind: 'reject' })
    await assert.rejects(oldReadTool.execute({}, {}), /已不存在|未绑定/)
    await assert.rejects(h.host.fire('agent/created', { agent: fakeAgent('agent-deleted-new', rows[0].presetId, h.wsB) }), /已不存在/)

    // Recreating the id produces a different preset key; the retained old
    // preset still cannot bind to the new employee.
    h.state.employees.push({ id: 'emp-eula', name: '重建甲', title: '新岗位', soul: '新人设', memory: '新记忆', skillTags: [], createdAt: 999999 })
    const recreated = await h.service.refresh()
    const newKey = recreated.find(r => r.name === '重建甲').presetId
    assert.notEqual(newKey, rows[0].presetId)
    assert.equal(h.registry.defs.has(rows[0].presetId), true)
    await assert.rejects(h.host.fire('agent/created', { agent: fakeAgent('agent-old-key', rows[0].presetId, h.wsB) }), /已不存在/)
  } finally {
    await h.service.dispose()
  }
})

test('first prompt and tools carry only the selected employee profile; tools read live memory and model-usable skills', async () => {
  const h = await harness()
  try {
    const eulaKey = h.initialRoster[0].presetId
    const yoiKey = h.initialRoster[1].presetId
    const ordinary = await h.create('agent-ordinary', 'standard', h.wsB, h.wsB)
    assert.equal(ordinary.sections.size, 0)
    assert.equal(ordinary.tools.size, 0)

    const agent = await h.create('agent-employee', eulaKey, h.wsB, h.wsB)
    const section = agent.sections.get('dsh-crew:employee-session')
    assert.ok(section, 'persona/memory section installed during agent/created, before any turn')
    assert.equal(section.interpolate, false)
    const prompt = section.text({})
    assert.match(prompt, /测试员工甲/)
    assert.match(prompt, /前端工程师/)
    assert.ok(prompt.includes(MARK.persona))
    assert.ok(prompt.includes(MARK.memoryA))
    assert.match(prompt, /前端、需求分析、调试/)
    assert.equal(prompt.includes(MARK.memoryB), false)
    assert.equal(prompt.includes('测试员工乙'), false)
    for (const secret of [MARK.room, MARK.rules, MARK.role, MARK.message, MARK.task]) assert.equal(prompt.includes(secret), false, `prompt leaked ${secret}`)
    assert.deepEqual([...agent.tools.keys()].sort(), [
      'crew_employee_memory_read', 'crew_employee_project_read', 'crew_employee_skill_load', 'crew_employee_skill_search',
    ])
    assert.equal([...agent.tools.keys()].some(n => /crew_(memory_write|task_|list_project|read_project|ask_user)/.test(n)), false)

    assert.equal(await agent.tools.get('crew_employee_memory_read').execute({}, {}), `- ${MARK.memoryA}\n- 保留我的个人偏好`)
    h.state.employees[0].memory = 'LATEST_MEMORY_VALUE'
    assert.equal(await agent.tools.get('crew_employee_memory_read').execute({}, {}), 'LATEST_MEMORY_VALUE', 'memory read is live, not the prompt snapshot')
    assert.ok(prompt.includes(MARK.memoryA) && !prompt.includes('LATEST_MEMORY_VALUE'), 'existing session keeps its first-turn profile snapshot')

    const searchTool = agent.tools.get('crew_employee_skill_search')
    const loadTool = agent.tools.get('crew_employee_skill_load')
    const found = await searchTool.execute({ query: '模型' }, {})
    assert.match(found, /^native-model：/m)
    assert.equal(found.includes('user-only'), false)
    assert.equal(found.includes('software-development'), false, 'a native user-only same-name skill must not fall back to a Crew copy')
    const all = await searchTool.execute({}, {})
    assert.match(all, /custom-crew：/)
    assert.match(all, /research：/)
    assert.equal(all.includes('user-only'), false)
    const opts = h.listCalls.at(-1)
    assert.equal(opts.cwd, h.wsB)
    assert.equal(opts.scope, agent, 'skill lookup uses this agent as the viewing scope')
    assert.equal(await loadTool.execute({ name: 'native-model' }, {}), 'NATIVE_MODEL_BODY')
    assert.equal(await loadTool.execute({ name: 'custom-crew' }, {}), 'CUSTOM_CREW_BODY')
    await assert.rejects(loadTool.execute({ name: 'user-only' }, {}), /仅可由用户调用/)
    await assert.rejects(loadTool.execute({ name: 'software-development' }, {}), /仅可由用户调用/)
    await assert.rejects(loadTool.execute({ name: 'missing-skill' }, {}), /没有找到/)

    const second = await h.create('agent-second', yoiKey, h.wsB, h.wsB)
    const secondPrompt = second.sections.get('dsh-crew:employee-session').text({})
    assert.match(secondPrompt, /测试员工乙/)
    assert.ok(secondPrompt.includes(MARK.memoryB))
    assert.equal(secondPrompt.includes(MARK.memoryA), false)
    assert.equal(secondPrompt.includes(MARK.persona), false)
  } finally {
    await h.service.dispose()
  }
})

test('native preset recomposition installs/removes scope correctly, stays synchronous on cached state and guards mismatches', async () => {
  const h = await harness()
  try {
    const eulaKey = h.initialRoster[0].presetId
    const yoiKey = h.initialRoster[1].presetId
    const agent = await h.create('agent-switch', 'standard', h.wsB, h.wsB)
    assert.equal(agent.sections.size, 0)

    // Same-session native selection: the synchronous event handler has the
    // employee scope ready before select() returns to the browser.
    agent.ctx.__composed = eulaKey
    h.host.fireSync('agent-preset/selected', agent.id, eulaKey)
    assert.ok(agent.sections.has('dsh-crew:employee-session'))
    assert.equal(agent.tools.size, 4)
    assert.match(agent.sections.get('dsh-crew:employee-session').text({}), /测试员工甲/)

    agent.ctx.__composed = yoiKey
    h.host.fireSync('agent-preset/selected', agent.id, yoiKey)
    assert.equal(agent.tools.size, 4)
    const switched = agent.sections.get('dsh-crew:employee-session').text({})
    assert.match(switched, /测试员工乙/)
    assert.equal(switched.includes(MARK.memoryA), false)

    agent.ctx.__composed = 'standard'
    h.host.fireSync('agent-preset/selected', agent.id, 'standard')
    assert.equal(agent.sections.size, 0)
    assert.equal(agent.tools.size, 0)

    // Composition mismatch (the loop captured tools/prompt before pre-step):
    // reject rather than let a turn continue without the selected scope.
    const unconfigured = fakeAgent('agent-unconfigured', eulaKey, h.wsB)
    let nextCalled = 0
    const reject = h.host.fireSync('agent/pre-step', { agent: unconfigured }, () => { nextCalled += 1; return 'next' })
    assert.deepEqual(reject, { kind: 'reject' })
    assert.equal(nextCalled, 0)
    const ordinary = fakeAgent('agent-ordinary-step', 'standard', h.wsB)
    assert.equal(h.host.fireSync('agent/pre-step', { agent: ordinary }, () => { nextCalled += 1; return 'next' }), 'next')
    assert.equal(nextCalled, 1)

    // A durable projection that names an employee is not enough: live
    // composition wins, so a stale Session projection cannot inject a role.
    const stale = fakeAgent('agent-stale-projection', 'standard', h.wsB)
    await h.host.fire('agent/created', { agent: stale })
    stale.ctx.__composed = eulaKey
    h.host.fireSync('agent-preset/selected', stale.id, eulaKey)
    assert.ok(stale.tools.size === 4)
    stale.ctx.__composed = 'standard'
    h.host.fireSync('agent-preset/selected', stale.id, 'standard')
    assert.equal(stale.tools.size, 0)

    await h.host.fire('agent/disposed', { agent })
    assert.equal(h.host.handlers.get('agent/created').length, 1, 'service listener remains until disposal')
  } finally {
    await h.service.dispose()
  }
  assert.equal(h.host.handlers.get('agent/created').length, 0)
  assert.equal(h.host.handlers.get('agent/pre-step').length, 0)
  assert.equal(h.registry.defs.size, 0)
  assert.deepEqual(await h.service.refresh(), [], 'disposed service never re-registers presets')
})

test('project knowledge uses only the live Session workspace .project and refuses traversal/remote worlds', async () => {
  const h = await harness()
  try {
    const key = h.initialRoster[0].presetId
    const agent = await h.create('agent-project', key, h.wsB, h.wsB)
    const read = agent.tools.get('crew_employee_project_read')
    assert.equal(await read.execute({}, {}), 'PROJECT_B_SUMMARY')
    assert.equal(await read.execute({ path: 'README.md' }, {}), 'README PROJECT_B_SUMMARY')
    for (const hostile of ['../outside.txt', '..\\outside.txt', join(h.wsB, 'outside.txt'), 'C:\\Windows\\win.ini', 'nested/../../outside.txt']) {
      await assert.rejects(read.execute({ path: hostile }, {}), err => /path_escape|invalid_path|file_not_found/.test(String(err.code || err.message)))
    }
    for (const secret of [MARK.room, MARK.rules, MARK.role, MARK.message, MARK.task, 'PROJECT_A_SUMMARY', 'OUTSIDE PROJECT_B_SUMMARY']) {
      assert.equal((await read.execute({}, {})).includes(secret), false)
    }

    // Switching the Session to another workspace changes the authority on the
    // next call; the employee has no remembered project path of its own.
    agent.session.header.cwd = h.wsA
    h.scopeRoots.set(agent.id, h.wsA)
    assert.equal(await read.execute({}, {}), 'PROJECT_A_SUMMARY')

    // workspaceFiles is the live sandbox/root authority (e.g. a worktree)
    // when it has a valid absolute root.
    h.scopeRoots.set(agent.id, h.wsB)
    assert.equal(await read.execute({}, {}), 'PROJECT_B_SUMMARY')

    // A workspace-less session still has persona/memory/skills; only project
    // knowledge reports unavailability.
    const noWs = await h.create('agent-no-workspace', key, '', undefined)
    assert.match(noWs.sections.get('dsh-crew:employee-session').text({}), /测试员工甲/)
    assert.match(await noWs.tools.get('crew_employee_project_read').execute({}, {}), /没有 workspace/)
    assert.match(await noWs.tools.get('crew_employee_memory_read').execute({}, {}), /LATEST|MEMORY|保留/)
    assert.equal((await noWs.tools.get('crew_employee_skill_search').execute({}, {})).includes('research'), true)

    // A workspace without .project stays usable for chat and explains that
    // project knowledge is unavailable without telling the user to click a
    // Crew-only initialization button.
    const wsC = mkdtempSync(join(tmpdir(), 'dsh-crew-employee-c-'))
    const noProject = await h.create('agent-no-project', key, wsC, wsC)
    const noProjectMessage = await noProject.tools.get('crew_employee_project_read').execute({}, {})
    assert.match(noProjectMessage, /尚未初始化/)
    assert.equal(noProjectMessage.includes('点击「初始化'), false)

    // A remote execution host is not read with the local Node filesystem.
    h.remotes.set(agent.id, { id: 'remote-host-1', cwd: '/remote/workspace' })
    const remoteMessage = await read.execute({}, {})
    assert.match(remoteMessage, /远程执行主机/)
    assert.equal(remoteMessage.includes('PROJECT_B_SUMMARY'), false)
    await agent.tools.get('crew_employee_skill_search').execute({}, {})
    const remoteOptions = h.listCalls.at(-1)
    assert.equal(remoteOptions.cwd, '/remote/workspace')
    assert.equal(remoteOptions.host, 'remote-host-1')
    assert.equal(remoteOptions.scope, agent)

    // A DSH 0.4 scope with no local root binding must not fall back to the
    // Session header cwd and read the local filesystem.
    h.remotes.delete(agent.id)
    h.scopeRoots.set(agent.id, '')
    const noLocalRoot = await read.execute({}, {})
    assert.match(noLocalRoot, /没有 workspace/)
    assert.equal(noLocalRoot.includes('PROJECT_B_SUMMARY'), false)
  } finally {
    await h.service.dispose()
  }
})

test('employee roster route is GET-only, no-store and never returns private fields', async () => {
  const privateRow = { presetId: 'crew-employee-x', name: '甲', title: '岗位', avatar: '', color: '#123456' }
  const handler = createApiHandler({}, { employeeRoster: async () => [privateRow] })
  async function call(method) {
    const req = Readable.from([])
    req.method = method
    req.url = '/dsh-crew/api/employee-sessions'
    req.headers = { host: '127.0.0.1:12345' }
    const res = {
      status: 0, headers: {}, body: '',
      setHeader(k, v) { this.headers[k.toLowerCase()] = v },
      writeHead(status) { this.status = status },
      end(text) { this.body = text || ''; this.writableEnded = true },
    }
    await handler(req, res)
    return { status: res.status, headers: res.headers, json: JSON.parse(res.body) }
  }
  const ok = await call('GET')
  assert.equal(ok.status, 200)
  assert.equal(ok.headers['cache-control'], 'no-store')
  assert.deepEqual(ok.json, { ok: true, employees: [privateRow] })
  assert.equal(JSON.stringify(ok.json).includes('memory'), false)
  const refused = await call('POST')
  assert.equal(refused.status, 405)
  assert.equal(refused.headers.allow, 'GET')
  assert.equal(refused.json.error.code, 'method_not_allowed')
})

test('employee picker selects in place on the native preset API, preserves ordinary mode and disables when locked', async () => {
  const source = readFileSync(new URL('../src/client/index.js', import.meta.url), 'utf8')
  assert.match(source, /inject: \['slots', 'layout', 'uiWorkspace', 'accountUi', 'remote', 'remote:agentPresets'\]/, 'picker must declare the native remote preset service it calls')
  const start = source.indexOf('function CrewEmployeePicker')
  const end = source.indexOf('\nmodule.exports = {', start)
  assert.ok(start > 0 && end > start)
  const renderer = createMiniRenderer()
  const factory = new Function('h', 'useState', 'useEffect', 'useRef', 'fetchWithTimeout', 'CREW_API_BASE',
    `${source.slice(start, end)}\nreturn CrewEmployeePicker`)
  const CrewEmployeePicker = factory(
    renderer.React.createElement, renderer.React.useState, renderer.React.useEffect, renderer.React.useRef,
    (url, options, timeout) => { assert.equal(url, '/dsh-crew/api/employee-sessions'); assert.equal(timeout, 6000); assert.equal(options.credentials, 'same-origin'); return fetchImpl(url, options) },
    '/dsh-crew/api',
  )
  let roster = [
    { presetId: 'crew-employee-a', name: '甲', title: '前端', avatar: 'data:image/png;base64,AAAA', color: '#123456' },
    { presetId: 'crew-employee-b', name: '乙', title: '数据', avatar: '', color: '#3b82f6' },
  ]
  let fetchImpl = async () => ({ ok: true, json: async () => ({ ok: true, employees: roster }) })
  const selectedState = { preset: 'standard', selectable: true, phase: 'plain', workspace: 'workspace-1' }
  const calls = { select: [], list: 0, openWorkspace: 0 }
  const ctx = {
    remote: {
      agentPresets: {
        async list() {
          calls.list += 1
          return { ok: true, value: { presets: [
            { id: 'standard', isDefault: false, broken: undefined },
            { id: 'chat', isDefault: false },
            { id: 'crew-employee-a', isDefault: true },
          ] } }
        },
        async select(sessionId, preset) {
          calls.select.push([sessionId, preset])
          selectedState.preset = preset
          return { ok: true, value: preset }
        },
      },
    },
    uiWorkspace: { async openWorkspace() { calls.openWorkspace += 1 } },
  }
  const useSessions = selector => selector({ byId: { 'session-1': { projectionValues: { agentPreset: selectedState.preset, agentPresetSelectable: selectedState.selectable } } } })
  const useWorkspaces = selector => selector({ phase: 'ready', items: [{ workspaceId: 'workspace-1', sessionIds: ['session-1'] }] })
  const useInput = selector => selector({ phase: selectedState.phase })
  const render = () => renderer.mount(renderer.React.createElement(CrewEmployeePicker, { ctx, sessionId: 'session-1', useSessions, useWorkspaces, useInput }))
  const settle = () => new Promise(resolve => setImmediate(resolve))
  render()
  await settle(); renderer.rerender()
  const buttons = () => renderer.allHosts(node => node.type === 'button')
  const byLabel = label => buttons().find(button => button.props['aria-label'] === label)
  assert.equal(buttons().length, 2, 'ordinary New Session shows employee avatars and no reset')
  assert.equal(byLabel('与乙对话').children.some(child => child.type === 'img'), false)
  assert.ok(byLabel('与甲对话').children.some(child => child.type === 'img'))
  assert.equal(renderer.textOf(buttons()[0]).includes('甲'), true)

  await renderer.click(byLabel('与甲对话'))
  await settle(); renderer.rerender()
  assert.deepEqual(calls.select, [['session-1', 'crew-employee-a']])
  assert.equal(calls.openWorkspace, 0, 'selection stays on the same native Session and preserves its draft/attachments')
  assert.equal(byLabel('与甲对话').props['aria-pressed'], true)
  assert.doesNotMatch(renderer.textOf(renderer.root()), /已选：甲/, 'selected employee is shown by avatar ring, not extra text')
  const selectedAvatar = byLabel('与甲对话').children.find(child => child.type === 'img')
  assert.match(selectedAvatar.props.style.boxShadow, /state-success-primary/, 'selected employee avatar gets a green ring')
  const unselectedAvatar = byLabel('与乙对话').children.find(child => child.type === 'span')
  assert.equal(unselectedAvatar.props.style.boxShadow, 'none')
  assert.ok(byLabel('清除员工选择，切换到普通对话'))

  // Locking (first turn started / sending) keeps the selected identity visible
  // and disables every switch control.
  selectedState.selectable = false
  renderer.rerender()
  assert.equal(byLabel('与甲对话').props.disabled, true)
  assert.equal(byLabel('与甲对话').props['aria-pressed'], true)
  assert.equal(byLabel('与乙对话').props.disabled, true)
  assert.equal(byLabel('清除员工选择，切换到普通对话').props.disabled, true)
  await renderer.click(byLabel('与乙对话'))
  assert.equal(calls.select.length, 1, 'disabled/locked click cannot switch role')
  selectedState.selectable = true
  renderer.rerender()

  await renderer.click(byLabel('清除员工选择，切换到普通对话'))
  await settle(); renderer.rerender()
  assert.equal(calls.list, 1)
  assert.deepEqual(calls.select.at(-1), ['session-1', 'standard'], 'reset ignores an employee default and returns to an ordinary preset')
  assert.equal(byLabel('清除员工选择，切换到普通对话'), undefined)
  assert.equal(byLabel('与甲对话').props['aria-pressed'], false)

  // A deleted employee is detected on the fresh roster before selecting.
  roster = roster.filter(row => row.presetId !== 'crew-employee-b')
  const before = calls.select.length
  await renderer.click(byLabel('与乙对话'))
  await settle(); renderer.rerender()
  assert.equal(calls.select.length, before, 'a deleted employee is never selected from stale UI state')
  assert.match(renderer.textOf(renderer.root()), /所选 AI 员工已不存在/)
})

test('employee picker renders in an ordinary New Session without any Crew workspace membership', async () => {
  const source = readFileSync(new URL('../src/client/index.js', import.meta.url), 'utf8')
  const start = source.indexOf('function CrewEmployeePicker')
  const end = source.indexOf('\nmodule.exports = {', start)
  assert.ok(start > 0 && end > start)
  assert.doesNotMatch(source.slice(start, end), /workspaceId/, 'ordinary sessions must not be gated on Crew workspace membership')
  const renderer = createMiniRenderer()
  const factory = new Function('h', 'useState', 'useEffect', 'useRef', 'fetchWithTimeout', 'CREW_API_BASE',
    `${source.slice(start, end)}\nreturn CrewEmployeePicker`)
  const roster = [
    { presetId: 'crew-employee-a', name: '甲', title: '前端', avatar: '', color: '#123456' },
    { presetId: 'crew-employee-b', name: '乙', title: '数据', avatar: '', color: '#3b82f6' },
  ]
  const fetchImpl = async () => ({ ok: true, json: async () => ({ ok: true, employees: roster }) })
  const CrewEmployeePicker = factory(
    renderer.React.createElement, renderer.React.useState, renderer.React.useEffect, renderer.React.useRef,
    (url, options, timeout) => { assert.equal(url, '/dsh-crew/api/employee-sessions'); assert.equal(timeout, 6000); assert.equal(options.credentials, 'same-origin'); return fetchImpl(url, options) },
    '/dsh-crew/api',
  )
  const selected = { preset: 'standard', selectable: true, phase: 'plain' }
  const calls = []
  const ctx = { remote: { agentPresets: {
    async list() { return { ok: true, value: { presets: [{ id: 'standard', isDefault: true }] } } },
    async select(sessionId, preset) { calls.push([sessionId, preset]); return { ok: true, value: preset } },
  } } }
  const useSessions = selector => selector({ byId: { 'session-no-workspace': { projectionValues: { agentPreset: selected.preset, agentPresetSelectable: true } } } })
  const useInput = selector => selector({ phase: selected.phase })
  renderer.mount(renderer.React.createElement(CrewEmployeePicker, {
    ctx, sessionId: 'session-no-workspace', useSessions, useInput,
  }))
  await new Promise(resolve => setImmediate(resolve))
  renderer.rerender()
  const buttons = renderer.allHosts(node => node.type === 'button')
  assert.equal(buttons.length, 2, 'picker shows both employees without any workspace')
  assert.match(renderer.textOf(renderer.root()), /AI员工/)
  const first = buttons.find(button => button.props['aria-label'] === '与甲对话')
  assert.ok(first, 'employee button is rendered')
  await renderer.click(first)
  await new Promise(resolve => setImmediate(resolve))
  renderer.rerender()
  assert.deepEqual(calls, [['session-no-workspace', 'crew-employee-a']])
})
