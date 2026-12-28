// E3/E4 orchestration tests with an in-process fake DSH Agent registry.
// Covers live catalog availability, per-employee persona/skills/tools scope,
// real turn persistence shape, runtime fault gray/retry recovery, queue
// serialization, cancellation, session binding resume and DSH trace reading.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CrewStore } from '../src/host/store.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { ProjectKnowledge } from '../src/host/project.js'
import { CrewOrchestrator } from '../src/host/crew-agents.js'
import { MemoryStore } from '../src/host/memory.js'

const CATALOG = {
  groups: [
    { id: 'deepseek-account', name: 'DeepSeek Account', models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash', reasoning: { efforts: [{ id: 'off' }, { id: 'medium' }, { id: 'high' }] } }] },
    { id: 'yitian', name: 'Yitian', models: [
      { id: 'gpt-6.1-sol', name: 'gpt-6.1-sol', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } },
      { id: 'deepseek-v4.1-flash', name: 'deepseek-flash', reasoning: { efforts: [{ id: 'off' }, { id: 'medium' }] } },
    ] },
  ],
}

function makeHarness() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-e3-'))
  const store = new CrewStore({ file: join(dir, 'state.json'), createSeed: createSeedState })
  const pk = new ProjectKnowledge()
  const dataDir = join(dir, 'crew')
  const memory = new MemoryStore({ dir: dataDir })
  memory.syncFromState(createSeedState())
  const eventHandlers = []
  const fake = {
    behaviors: [], created: 0, resumed: 0, handles: new Map(), createdOptions: [], resumedOptions: [], lastAgentCtx: null,
    logs: new Map(), approvalEnabled: false, approvalOutcome: 'allowed-once', approvalRequests: [], permissionSets: [], userQuestionRequests: [],
    permissionPresetSpecs: {},
    permissionSetError: null, restrictError: null, registerError: null, resumeFail: false, createFail: false,
    followupFail: false, readEventsFail: false, attachCalls: [], detachCalls: [], deletedWorkspaces: [], workspaces: [], skillLookups: [],
  }
  const fakeDshSkills = [
    { name: 'vue-optimization', description: 'Vue 页面性能分析与优化', whenToUse: 'Vue 首屏卡顿或渲染过慢时', source: 'user-dsh', provider: 'filesystem', invocation: { modelInvocable: true, userInvocable: false }, content: '# vue-optimization\n\n先测量再优化，检查响应式依赖与组件渲染范围。' },
    { name: 'dsh-research-guide', description: '研究与资料检索方法', whenToUse: '需要做资料研究时', source: 'bundled', provider: 'bundled', invocation: { modelInvocable: true, userInvocable: true }, content: '# dsh-research-guide\n\n先列问题，再找来源，区分事实与推断。' },
    { name: 'user-only-skill', description: '仅用户可调用的技能', source: 'user-dsh', provider: 'filesystem', invocation: { modelInvocable: false, userInvocable: true }, content: '# user-only-skill\n\n仅用户命令可用。' },
  ]
  const fakeSkills = {
    async snapshot(options = {}) {
      fake.skillLookups.push({ ...options })
      return { skills: fakeDshSkills.map(({ content, ...summary }) => summary), complete: true }
    },
    async list(options = {}) {
      fake.skillLookups.push({ ...options })
      return fakeDshSkills
    },
    async get(name, options = {}) {
      fake.skillLookups.push({ ...options })
      return fakeDshSkills.find(s => s.name === name)
    },
  }

  function makeAgent(sessionId) {
    const events = fake.logs.get(sessionId) || []
    fake.logs.set(sessionId, events)
    const session = {
      id: sessionId, seq: events.length, events,
      async readEvents(from = 0) { if (fake.readEventsFail) throw new Error('模拟轨迹读取失败'); return session.events.filter(e => e.seq >= from) },
    }
    const waiters = []
    let cancelHook = null
    const agent = {
      status: 'idle',
      session,
      selected: null,
      model: { select(sel) { agent.selected = sel } },
      ctx: null,
      _emit(type, data) {
        const ev = { seq: session.events.length, type, data }
        session.seq = session.events.length + 1
        session.events.push(ev)
        for (const h of eventHandlers) { try { h(session, ev) } catch { /* ignore */ } }
      },
      _finish() { agent.status = 'idle'; cancelHook = null; for (const r of waiters.splice(0)) r() },
      followup(msg) {
        if (fake.followupFail) throw new Error('模拟发送失败')
        agent.status = 'running'
        const behavior = fake.behaviors.shift() || 'ok'
        agent._emit('user/message', msg)
        if (behavior === 'slow') {
          cancelHook = () => {
            agent._emit('turn/end', { turn: 1, reason: { kind: 'aborted' } })
            agent._finish()
          }
          return
        }
        queueMicrotask(() => {
          if (behavior === 'two-turns') {
            agent._emit('assistant/message', {
              turn: 1, step: 1, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
              message: { role: 'assistant', content: [{ type: 'text', text: '第一轮群聊回复' }] },
            })
            agent._emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
            // Simulate a human typing in the same DSH session after the room
            // turn finished: another turn starts and produces its own reply.
            agent._emit('user/message', { id: 'late-user', role: 'user', content: [{ type: 'text', text: '用户私聊追问' }], source: { kind: 'user' } })
            agent._emit('assistant/message', {
              turn: 2, step: 1, usage: { inputTokens: 99, outputTokens: 99, totalTokens: 198 },
              message: { role: 'assistant', content: [{ type: 'text', text: '私聊后续回复' }] },
            })
            agent._emit('turn/end', { turn: 2, reason: { kind: 'completed' } })
            agent._finish()
            return
          }
          if (behavior === 'fail') {
            agent._emit('turn/end', { turn: 1, reason: { kind: 'error', error: { message: '模拟模型故障' } } })
            agent._finish()
            return
          }
          if (behavior === 'subagent-delegate') {
            agent._emit('assistant/message', {
              turn: 1, step: 1, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
              message: { role: 'assistant', content: [{ type: 'text', text: '已启动子任务，等待完成。' }] },
            })
            agent._emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
            agent._finish()
            return
          }
          if (behavior === 'no-text-native-followup') {
            agent._emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
            agent._emit('user/message', { id: 'late-native-user', role: 'user', content: [{ type: 'text', text: '原生会话里后来追加的人工消息' }], source: { kind: 'user' } })
            agent._emit('assistant/message', {
              turn: 2, step: 1, usage: { inputTokens: 99, outputTokens: 99, totalTokens: 198 },
              message: { role: 'assistant', content: [{ type: 'text', text: '原生人工后续回复' }] },
            })
            agent._emit('turn/end', { turn: 2, reason: { kind: 'completed' } })
            agent._finish()
            return
          }
          if (behavior.startsWith('error:')) {
            agent._emit('turn/end', { turn: 1, reason: { kind: 'error', error: { message: behavior.slice(6) } } })
            agent._finish()
            return
          }
          const endMatch = behavior.match(/^(blocked|max-tokens|interrupted|no-end)(?::([\s\S]*))?$/)
          if (endMatch) {
            const kind = endMatch[1]
            const text = endMatch[2] || ''
            if (text) {
              agent._emit('assistant/message', {
                turn: 1, step: 1, usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
                message: { role: 'assistant', content: [{ type: 'text', text }] },
              })
            }
            if (kind !== 'no-end') agent._emit('turn/end', { turn: 1, reason: { kind } })
            agent._finish()
            return
          }
          agent._emit('tool/call', { turn: 1, step: 1, callId: 'c1', name: 'crew_list_project', arguments: '{}' })
          agent._emit('tool/result', {
            turn: 1, step: 1, message: { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: '{"ok":true}' }] },
          })
          const replyText = behavior.startsWith('text:') ? behavior.slice(5) : `假回复：${behavior}`
          agent._emit('assistant/message', {
            turn: 1, step: 1, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
            message: { role: 'assistant', content: [{ type: 'text', text: replyText }] },
          })
          agent._emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
          agent._finish()
        })
      },
      cancel() { if (cancelHook) cancelHook() },
      whenIdle() { return agent.status === 'idle' ? Promise.resolve() : new Promise(resolve => waiters.push(resolve)) },
    }
    return agent
  }

  async function makeHandle({ sessionId, agentOptions, setup, isResume }) {
    const agent = makeAgent(sessionId)
    const registered = []
    const restricted = []
    const sections = []
    const agentCtx = {
      systemPrompt: { section(s) { sections.push(s); return () => {} } },
      tools: {
        register(def) { if (fake.registerError) throw fake.registerError; registered.push(def); return () => {} },
        restrict(filter) { if (fake.restrictError) throw fake.restrictError; restricted.push(filter); return () => {} },
      },
    }
    agent.ctx = agentCtx
    if (setup) await setup(agentCtx, agent)
    const rec = { sessionId, options: agentOptions, agentCtx, agent, registered, restricted, sections, disposed: false }
    fake.handles.set(sessionId, rec)
    fake.lastAgentCtx = rec
    if (isResume) fake.resumedOptions.push(agentOptions)
    else fake.createdOptions.push(agentOptions)
    return { agent, dispose: async () => { rec.disposed = true } }
  }

  const agents = {
    async create({ sessionId, agentOptions, setup }) { fake.created += 1; if (fake.createFail) throw new Error('模拟创建失败'); return makeHandle({ sessionId, agentOptions, setup, isResume: false }) },
    async resume({ resumeSessionId, agentOptions, setup }) { fake.resumed += 1; if (fake.resumeFail) throw new Error('模拟恢复失败'); return makeHandle({ sessionId: resumeSessionId, agentOptions, setup, isResume: true }) },
  }
  const ctx = {
    logger: { warn() {} },
    get(name) {
      if (name === 'modelController') return { async catalog() { return CATALOG } }
      if (name === 'agents') return agents
      if (name === 'skills') return fakeSkills
      if (name === 'approval') return { async request(req) { fake.approvalRequests.push(req); return fake.approvalOutcome } }
      if (name === 'permissionPresets') return {
        catalog() {
          return { options: [
            { value: 'workspace-write', name: 'Workspace write', description: 'sandbox write + approval ask' },
            { value: 'danger-full-access', name: 'Full access', description: 'full access + approval never' },
          ], defaultPreset: 'workspace-write' }
        },
        resolve(name) {
          const specs = {
            'workspace-write': { sandbox: 'workspace-write', approval: 'ask' },
            'danger-full-access': { sandbox: 'danger-full-access', approval: 'never' },
            ...fake.permissionPresetSpecs,
          }
          if (!Object.prototype.hasOwnProperty.call(specs, name)) throw new Error(`unknown permission preset: ${name}`)
          return specs[name]
        },
        set(session, name) { if (fake.permissionSetError) throw fake.permissionSetError; fake.permissionSets.push({ sessionId: session.id, name }) },
      }
      if (name === 'userQuestions') return {
        async ask(req) {
          fake.userQuestionRequests.push(req)
          return { answers: (req.questions || []).map((q, i) => ({ id: q.id, selected: i === 0 && q.options && q.options.length ? [q.options[0].label] : [] })) }
        },
      }
      if (name === 'workspaceRegistry') return {
        async create(path, title) {
          return { sessionIds: [], async attachSession(id) { fake.attachCalls.push({ path, id }) } }
        },
        list() { return fake.workspaces },
        async delete(id) {
          fake.deletedWorkspaces.push(id)
          fake.workspaces = fake.workspaces.filter(ws => ws.id !== id)
          return true
        },
      }
      return undefined
    },
    on(event, handler) { if (event === 'session/event') eventHandlers.push(handler); return () => {} },
  }
  function makeOrchestrator() { return new CrewOrchestrator({ ctx, store, pk, memory, dataDir, logger: { warn() {} } }) }
  return { dir, store, pk, memory, dataDir, fake, makeOrchestrator, ctx }
}

// Generous upper bounds only: these helpers poll until the async orchestration
// settles. Under parallel `node --test` load a fake turn can take several
// seconds, so tight wall-clock caps made unrelated tests flaky.
async function waitIdle(orch, ms = 8000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (orch.active.size === 0 && orch.loops.size === 0 && orch.queues.size === 0) return
    await new Promise(r => setTimeout(r, 8))
  }
  const snap = await orch.store.snapshot()
  throw new Error('orchestrator did not become idle: ' + JSON.stringify({
    active: [...orch.active.keys()], loops: [...orch.loops.keys()], queues: [...orch.queues.entries()].map(([k, v]) => [k, v.length]),
    chains: [...orch.chains.values()].map(c => ({ id: c.id, roomId: c.roomId, handoffs: c.handoffs, active: c.active, limit: c.limit, human: c.human })),
    messages: snap.state.messages.slice(-8).map(m => ({ type: m.type, sender: m.senderId, content: String(m.content || '').slice(0, 110) })),
  }))
}

test('live catalog, model availability and runtime fault gray/retry recovery', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  const payload = await orch.getModelsPayload()
  assert.equal(payload.catalog.source, 'dsh')
  assert.equal(payload.agents, true)
  assert.equal(payload.catalog.groups.length, 2)
  assert.equal(payload.availability['emp-eula'].ok, true)
  assert.equal(payload.availability['emp-test-writer'].ok, true, 'writer must be valid against the live catalog')
  const flash = payload.catalog.groups.find(g => g.id === 'deepseek-account').models.find(m => m.id === 'deepseek-flash')
  assert.deepEqual(flash.reasoning, { efforts: [{ id: 'off', name: 'off' }, { id: 'medium', name: 'medium' }, { id: 'high', name: 'high' }], defaultEffort: undefined })
  assert.deepEqual(payload.catalog.groups.find(g => g.id === 'yitian').models.find(m => m.id === 'gpt-6.1-sol').reasoning.efforts.map(e => e.id), ['low', 'high'])
  assert.equal(payload.availability['emp-test-ops'].ok, false)
  assert.match(payload.availability['emp-test-ops'].reason, /不在当前 DSH 模型目录中/)

  // First attempt fails -> runtime fault persisted, error system message, no fake reply.
  h.fake.behaviors.push('fail')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '会失败的一轮' })
  await waitIdle(orch)
  let snap = await h.store.snapshot()
  assert.ok(snap.state.runtimeFaults['emp-eula'], 'runtime fault recorded')
  assert.match(snap.state.messages.at(-1).content, /调用失败：模拟模型故障/)
  const afterFault = await orch.getModelsPayload()
  assert.equal(afterFault.availability['emp-eula'].ok, false)
  assert.equal(afterFault.availability['emp-eula'].fault, true)
  // A runtime fault still allows a retry: the route exists in the live catalog.
  const routable = await orch.availableEmployeeIds()
  assert.ok(routable.includes('emp-eula'), 'faulted but catalog-listed employee can be retried')
  assert.ok(!routable.includes('emp-test-ops'), 'unlisted model is not routable')

  // Retry succeeds -> fault cleared, real reply persisted with sessionId + trace.
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '重试成功' })
  await waitIdle(orch)
  snap = await h.store.snapshot()
  assert.equal(snap.state.runtimeFaults['emp-eula'], undefined)
  const reply = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.match(reply.content, /假回复：ok/)
  assert.ok(reply.sessionId)
  assert.deepEqual(reply.trace.tools.map(t => t.name), ['crew_list_project'])
  const afterRetry = await orch.getModelsPayload()
  assert.equal(afterRetry.availability['emp-eula'].ok, true)
})

test('live assistant-stream reasoning and tool activity stream into the status liveLog; completed reply trace keeps reasoning for collapsed UI', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('slow')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '请展示思考和执行过程' })
  let run = null
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    run = [...orch.active.values()].find(r => r.agent && r.agent.status === 'running' && r.statusId) || null
    if (run) break
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.ok(run && run.statusId && run.agent && run.agent.session.id, 'slow turn started with a live status')
  const agent = run.agent
  const emitLiveEvent = (type, data) => {
    agent._emit(type, data)
    orch.onSessionEvent(agent.session, agent.session.events.at(-1))
  }
  const waitStatus = async (predicate, label) => {
    let status = null
    const waitUntil = Date.now() + 4000
    while (Date.now() < waitUntil) {
      const snap = await h.store.snapshot()
      status = snap.state.messages.find(m => m.id === run.statusId) || null
      if (status && predicate(status)) return status
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error(`status did not reach ${label}: ${JSON.stringify(status)}`)
  }

  // Real DSH emits agent/assistant-stream ({ agent, frame }); host/index.js forwards frame here.
  orch.onAssistantStream(agent, { type: 'chunk', attemptId: 'a1', revision: 1, index: 0, chunk: { type: 'reasoning-delta', index: 0, text: '先检查项目规则。' } })
  orch.onAssistantStream(agent, { type: 'chunk', attemptId: 'a1', revision: 2, index: 1, chunk: { type: 'reasoning-delta', index: 0, text: '然后查看任务列表。' } })
  let live = await waitStatus(s => Array.isArray(s.liveLog) && s.liveLog.some(e => e.kind === 'reasoning' && /然后查看任务列表/.test(e.text)), 'streamed reasoning')
  assert.equal(live.liveLog.filter(e => e.kind === 'reasoning').length, 1, 'consecutive reasoning deltas coalesce into one thinking block')
  assert.match(live.liveLog[0].text, /先检查项目规则。然后查看任务列表。/)
  assert.equal(live.statusKind, 'thinking')

  emitLiveEvent('tool/call', { turn: 1, step: 1, callId: 'call-live', name: 'crew_list_project', arguments: '{"path":"."}' })
  live = await waitStatus(s => s.liveLog.some(e => e.kind === 'tool' && e.name === 'crew_list_project'), 'tool call in live log')
  const toolEntry = live.liveLog.find(e => e.kind === 'tool' && e.name === 'crew_list_project')
  assert.equal(toolEntry.done, false)
  assert.match(toolEntry.detail, /path/)
  assert.equal(live.statusKind, 'tool')
  assert.match(live.liveLog.map(e => e.kind).join(','), /reasoning,tool/, 'thinking and tool call stay in chronological order')

  emitLiveEvent('tool/result', { turn: 1, step: 1, message: { role: 'tool', toolCallId: 'call-live', content: [{ type: 'text', text: '{"ok":true}' }] } })
  live = await waitStatus(s => s.liveLog.some(e => e.kind === 'tool' && e.done === true), 'tool completion in live log')
  assert.equal(live.liveLog.find(e => e.kind === 'tool').done, true)

  orch.onAssistantStream(agent, { type: 'chunk', attemptId: 'a1', revision: 3, index: 2, chunk: { type: 'text-delta', index: 1, text: '正在生成最终结果…' } })
  live = await waitStatus(s => s.liveLog.some(e => e.kind === 'text' && /正在生成最终结果/.test(e.text)), 'streaming reply text')
  assert.equal(live.liveLog.filter(e => e.kind === 'tool').length, 1)

  emitLiveEvent('assistant/message', {
    turn: 1, step: 1, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    message: { role: 'assistant', content: [
      { type: 'reasoning', text: '先检查项目规则。\n然后查看任务列表。' },
      { type: 'text', text: '最终结果：任务列表已查看。' },
    ] },
  })
  emitLiveEvent('turn/end', { turn: 1, reason: { kind: 'completed' } })
  agent._finish()
  await waitIdle(orch)
  const snap = await h.store.snapshot()
  assert.equal(snap.state.messages.some(m => m.id === run.statusId), false, 'live status is removed after completion')
  const reply = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.equal(reply.content, '最终结果：任务列表已查看。')
  assert.match(reply.trace.reasoning, /先检查项目规则。[\s\S]*然后查看任务列表。/)
  assert.equal(reply.trace.tools[0].name, 'crew_list_project')
})

test('per-employee persona, skill scope and crew tools are composed into the agent scope', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  await h.store.command('skill.save', { isNew: true, draft: { name: 'my-review', description: 'Crew 自定义评审方法', tags: ['评审'], body: '# My Review\n\n先看边界条件。' } })
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '检查作用域' })
  await waitIdle(orch)
  const rec = h.fake.lastAgentCtx
  assert.ok(rec, 'setup ran')
  assert.equal(rec.options.provider, 'deepseek-account')
  assert.equal(rec.options.model, 'deepseek-flash')
  assert.deepEqual(rec.restricted, [], 'DSH native skill tool is available to crew agents')
  const names = rec.registered.map(t => t.name)
  for (const tool of ['crew_skill_search', 'crew_skill_load', 'crew_memory_read', 'crew_memory_write', 'crew_list_project', 'crew_read_project', 'crew_create_issue', 'crew_update_issue', 'crew_record_issue_fix', 'crew_resolve_issue_test', 'crew_create_plan', 'crew_update_plan', 'crew_save_feature', 'crew_delete_project_item', 'crew_append_decision', 'crew_update_project_status', 'crew_upsert_project_task', 'crew_task_create', 'crew_task_update', 'crew_task_list', 'crew_init_project']) {
    assert.ok(names.includes(tool), `missing crew tool ${tool}`)
  }
  const identity = rec.sections.find(s => s.name === 'dsh-crew:identity')
  const skills = rec.sections.find(s => s.name === 'dsh-crew:skills')
  assert.ok(identity && identity.text.includes('优菈') && identity.text.includes('前端工程师'), 'persona injected')
  assert.ok(skills && skills.text.includes('Vue') && skills.text.includes('前端') && skills.text.includes('crew_skill_search'), 'skill tags and self-service guidance are injected')
  const memorySection = rec.sections.find(s => s.name === 'dsh-crew:memory')
  assert.ok(memorySection && memorySection.text.includes('长期记忆文件') && memorySection.text.includes('用户希望用中文沟通'), 'employee memory file is injected into the agent scope')
  assert.ok(!memorySection.text.includes('方案要先写清边界与验收'), 'other employees’ memory is not injected')
  // Direct tool scope checks.
  const skillSearch = rec.registered.find(t => t.name === 'crew_skill_search')
  const skillLoad = rec.registered.find(t => t.name === 'crew_skill_load')
  const searched = await skillSearch.execute({ query: 'Vue' })
  assert.match(searched, /vue-optimization/)
  assert.match(searched, /技能标签：Vue、前端/)
  assert.ok(!searched.includes('user-only-skill'), 'model-invocable=false skills are hidden from employees')
  assert.ok(h.fake.skillLookups.some(o => o.scope === rec.agent && String(o.cwd).replace(/\\/g, '/').endsWith('/general-demo')), 'DSH skill lookup is scoped to the employee agent and workspace')
  assert.match(await skillLoad.execute({ name: 'vue-optimization' }), /先测量再优化/)
  await assert.rejects(() => skillLoad.execute({ name: 'user-only-skill' }), /仅允许用户调用/)
  assert.match(await skillLoad.execute({ name: 'software-development' }), /# 技能：software-development@1.0.0/)
  const customSearch = await skillSearch.execute({ query: '评审' })
  assert.match(customSearch, /my-review/)
  assert.match(customSearch, /Crew 自定义|自定义/)
  assert.match(await skillLoad.execute({ name: 'my-review' }), /先看边界条件/)
  const createTask = rec.registered.find(t => t.name === 'crew_task_create')
  const result = await createTask.execute({ title: '作用域验证任务', assignee: '优菈', description: '来自真实员工工具' }, { agent: rec.agent })
  assert.match(result, /已创建任务卡/)
  const snap = await h.store.snapshot()
  const task = snap.state.tasks.find(t => t.title === '作用域验证任务')
  assert.ok(task && task.assignee === 'emp-eula')
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('操作人：优菈')), 'task tool records the employee as operator')
  // An employee with an invalid binding does not get a turn.
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-test-ops', userText: '离线员工不应执行' })
  await waitIdle(orch)
  const snap2 = await h.store.snapshot()
  assert.ok(snap2.state.messages.some(m => m.type === 'system' && m.content.includes('阿岚 当前不可用') && m.content.includes('不在当前 DSH 模型目录中')))
})

test('per-employee queue serializes turns, cancel aborts running and queued work', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('slow', 'ok', 'ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '第一轮' })
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '第二轮排队' })
  await new Promise(r => setTimeout(r, 60))
  let active = orch.activeTurns()
  assert.equal(active.length, 2)
  assert.deepEqual(active.map(x => x.status).sort(), ['queued', 'running'], 'same employee serializes with one queued turn')
  const cancelled = orch.cancel('room-general', 'emp-eula')
  assert.ok(cancelled.cancelled >= 1)
  await waitIdle(orch)
  let snap = await h.store.snapshot()
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('已停止 优菈 的本轮工作')))
  assert.equal(snap.state.messages.filter(m => m.type === 'assistant' && /假回复/.test(m.content)).length, 0, 'cancelled/queued turns produced no replies')
  assert.equal(snap.state.runtimeFaults['emp-eula'], undefined, 'cancel is not a model fault')
  // Next turn runs normally.
  // Cancel may land before the first turn consumed its scripted 'slow'
  // behavior, so reset the scripted queue before the retry turn.
  h.fake.behaviors.length = 0
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '取消后重试' })
  await waitIdle(orch)
  snap = await h.store.snapshot()
  assert.ok(snap.state.messages.some(m => m.type === 'assistant' && m.content.includes('假回复：ok')))
})

test('session binding persists across orchestrator restart and trace reads DSH events', async () => {
  const h = makeHarness()
  const orch1 = h.makeOrchestrator()
  orch1.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '第一次会话' })
  await waitIdle(orch1)
  const bindingsFile = join(h.dataDir, 'agent-bindings.json')
  assert.ok(existsSync(bindingsFile))
  const saved = JSON.parse(readFileSync(bindingsFile, 'utf8'))
  const sessionId = saved.bindings['room-general:emp-eula'].sessionId
  assert.ok(sessionId)
  assert.equal(h.fake.created, 1)
  assert.equal(h.fake.resumed, 0)
  const trace1 = await orch1.getSessionTrace(sessionId)
  assert.ok(trace1.items.some(i => i.type === 'user'))
  assert.ok(trace1.items.some(i => i.type === 'assistant' && i.text.includes('假回复：ok')))
  assert.ok(trace1.items.some(i => i.type === 'tool_call' && i.name === 'crew_list_project'))
  assert.ok(trace1.items.some(i => i.type === 'tool_result'))
  // Simulate Host restart: dispose live handles + orchestrator, build a fresh one.
  orch1.disposeAll()
  const orch2 = h.makeOrchestrator()
  orch2.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '重启后继续' })
  await waitIdle(orch2)
  assert.equal(h.fake.created, 1, 'no new DSH session created after restart')
  assert.equal(h.fake.resumed, 1, 'existing DSH session resumed')
  assert.deepEqual(h.fake.resumedOptions[0], h.fake.createdOptions[0])
  const saved2 = JSON.parse(readFileSync(bindingsFile, 'utf8'))
  assert.equal(saved2.bindings['room-general:emp-eula'].sessionId, sessionId, 'same DSH session id retained')
  // New orchestrator can lazily resume the session to serve its trace.
  orch2.disposeAll()
  const orch3 = h.makeOrchestrator()
  const trace2 = await orch3.getSessionTrace(sessionId)
  assert.equal(h.fake.resumed, 2)
  assert.ok(trace2.items.some(i => i.type === 'user' && i.text.includes('重启后继续')))
})

test('room context delta injects others’ messages and excludes own assistant replies', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  // Seed a public human message and run eula once.
  await h.store.command('message.send', { roomId: 'room-general', text: '大家好，这是房间公共消息', availabilityIds: ['emp-eula'] })
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '大家好，这是房间公共消息' })
  await waitIdle(orch)
  // Post a message from another employee through the store, then run eula again.
  const st = await h.store.snapshot()
  const msg = st.state.messages.at(-1)
  assert.equal(msg.type, 'assistant')
  // Second turn: latest prompt is the last user/message event in the fake session.
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '第二轮' })
  await waitIdle(orch)
  const sessionEvents = h.fake.handles.get(msg.sessionId).agent.session.events.filter(e => e.type === 'user/message')
  assert.ok(sessionEvents.length >= 2)
  const secondPrompt = sessionEvents.at(-1).data.content.map(b => b.text || '').join('')
  assert.ok(secondPrompt.includes('【Crew 群聊上下文同步】'))
  assert.ok(secondPrompt.includes('项目知识摘要'))
  assert.ok(secondPrompt.includes('本轮用户消息：第二轮'))
  // Own previous assistant reply must not be re-injected as "room delta".
  assert.ok(!secondPrompt.includes('假回复：ok'), 'own assistant reply is not re-injected; it already lives in the agent session')
})

test('E4 mention routing ignores quoted blocks and resolves members by stable id', async () => {
  const h = makeHarness()
  const availabilityIds = ['emp-eula', 'emp-test-arch', 'emp-test-writer']
  const first = await h.store.command('message.send', {
    roomId: 'room-general', availabilityIds,
    text: '> 引用：@优菈 @all\n@emp-test-arch 请检查一下这个方案。',
  })
  assert.deepEqual(first.result.targets.map(t => t.id), ['emp-test-arch'], 'quoted @优菈/@all ignored; message routes to test architect by id')
  assert.equal(first.result.messageId, first.state.messages.find(m => m.type === 'user' && m.content.startsWith('>')).id)
  const second = await h.store.command('message.send', {
    roomId: 'room-general', availabilityIds,
    text: '> @优菈 这是别人引用的话，不是点名\n> @all 也不是点名',
  })
  assert.equal(second.result.targets.length, 0, 'mentions only in quote blocks do not wake anyone')
  assert.equal(second.result.skipped.length, 0)
  assert.ok(second.state.messages.at(-1).content.includes('没有 @ 到可用的员工'))
})

test('E5 memory is one capacity-limited file per employee maintained by the employee tools', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  const eulaFile = join(h.dataDir, 'memories', 'emp-eula.md')
  const archFile = join(h.dataDir, 'memories', 'emp-test-arch.md')
  assert.ok(existsSync(eulaFile) && existsSync(archFile), 'seed memories are materialized as files')
  assert.match(readFileSync(eulaFile, 'utf8'), /用户希望用中文沟通/)
  assert.match(readFileSync(archFile, 'utf8'), /方案要先写清边界与验收/)
  assert.ok(!readFileSync(eulaFile, 'utf8').includes('方案要先写清边界与验收'), 'employees have separate memory files')

  // Run one turn so the employee's scoped tools exist.
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '读取我的记忆' })
  await waitIdle(orch)
  const rec = h.fake.lastAgentCtx
  const agentExec = { agent: rec.agent }
  const tools = new Map(rec.registered.map(t => [t.name, t]))
  const readTool = tools.get('crew_memory_read')
  const writeTool = tools.get('crew_memory_write')
  assert.ok(readTool && writeTool, 'memory read/write tools are registered')
  let out = await readTool.execute({})
  assert.match(out, /我的长期记忆文件/)
  assert.match(out, /用户希望用中文沟通/)
  assert.match(out, /4000/)
  // replace
  out = await writeTool.execute({ content: '# 优菈长期记忆\n- 先给结论再给依据。\n- 记忆文件由员工自己维护。', mode: 'replace' }, agentExec)
  assert.match(out, /已更新你的长期记忆文件/)
  let snap = await h.store.snapshot()
  let eula = snap.state.employees.find(e => e.id === 'emp-eula')
  assert.match(eula.memory, /记忆文件由员工自己维护/)
  assert.equal(eula.memory, readFileSync(eulaFile, 'utf8').trim(), 'state memory and the memory file stay in sync')
  assert.match(readFileSync(archFile, 'utf8'), /方案要先写清边界与验收/, 'architect file untouched')
  // append
  out = await writeTool.execute({ content: '- 追加：先写验收标准再实现。', mode: 'append' }, agentExec)
  assert.match(out, /已追加你的长期记忆文件/)
  snap = await h.store.snapshot()
  eula = snap.state.employees.find(e => e.id === 'emp-eula')
  assert.match(eula.memory, /先给结论再给依据[\s\S]*先写验收标准再实现/)
  // over capacity is rejected atomically (no silent truncation, file unchanged)
  const before = readFileSync(eulaFile, 'utf8')
  await assert.rejects(() => writeTool.execute({ content: '字'.repeat(4001), mode: 'replace' }, agentExec), /超出容量|记忆写入被拒绝/)
  assert.equal(readFileSync(eulaFile, 'utf8'), before)
  assert.equal((await h.store.snapshot()).state.employees.find(e => e.id === 'emp-eula').memory, before.trim())
  // exactly capacity succeeds; appending one more character is rejected
  const exact = '字'.repeat(4000)
  await writeTool.execute({ content: exact, mode: 'replace' }, agentExec)
  snap = await h.store.snapshot()
  assert.equal(snap.state.employees.find(e => e.id === 'emp-eula').memory, exact)
  await assert.rejects(() => writeTool.execute({ content: '多', mode: 'append' }, agentExec), /超出容量|记忆写入被拒绝/)
  // Memory change alters the fingerprint -> next turn resumes the same session with updated prompt section.
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '还记得你的记忆吗' })
  await waitIdle(orch)
  assert.ok(h.fake.resumed >= 1, 'memory change refreshes the scoped prompt by resuming the employee agent')
  const rec2 = h.fake.lastAgentCtx
  assert.notEqual(rec2, rec)
  const memSection = rec2.sections.find(s => s.name === 'dsh-crew:memory')
  assert.ok(memSection && memSection.text.includes('4000/4000') && memSection.text.includes(exact.slice(0, 30)), 'updated memory is injected next turn')
  // Another employee only sees/reads their own memory file.
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-test-arch', userText: '查看我的记忆' })
  await waitIdle(orch)
  const srec = h.fake.lastAgentCtx
  const smem = srec.sections.find(s => s.name === 'dsh-crew:memory')
  assert.ok(smem.text.includes('方案要先写清边界与验收'))
  assert.ok(!smem.text.includes(exact.slice(0, 30)), 'eula memory is not injected into architect')
  const sout = await srec.registered.find(t => t.name === 'crew_memory_read').execute({})
  assert.ok(!sout.includes(exact.slice(0, 30)), 'architect memory_read tool cannot read eula memory')
  assert.match(readFileSync(eulaFile, 'utf8'), new RegExp('^' + exact), 'eula memory file intact')
})

test('E6 auto handoff relays through employee replies within the room limit and records usage stats', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('text:我已梳理完，@阿澈 请接手技术方案。', 'text:方案已给出，@优菈 请确认一下。')
  await orch.handleUserMessage('room-general', '@优菈 开始推进', { targets: [{ id: 'emp-eula', name: '优菈' }], messageId: 'human-1' })
  await waitIdle(orch)
  const snap = await h.store.snapshot()
  const replies = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo)
  assert.deepEqual(replies.map(m => m.senderId), ['emp-eula', 'emp-test-arch', 'emp-eula'], '优菈 → 阿澈 → 优菈 is allowed within the configured limit; the third reply has no mention so the chain ends')
  assert.match(replies[1].content, /请确认一下/)
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('自动接棒：优菈 → 阿澈') && m.content.includes('第 1/6 次') && m.content.includes('深度 1')))
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('自动接棒：阿澈 → 优菈') && m.content.includes('第 2/6 次') && m.content.includes('深度 2')))
  assert.ok(!snap.state.messages.some(m => m.type === 'system' && m.content.includes('防循环')), 'same colleagues may hand off again while the handoff budget remains')
  // First employee prompt advertises the E6 auto-handoff rule.
  const eulaSessionId = replies[0].sessionId
  const prompt = h.fake.logs.get(eulaSessionId).filter(e => e.type === 'user/message').at(-1).data.content.map(b => b.text).join('')
  assert.ok(prompt.includes('自动接棒：已开启') && prompt.includes('不要 @all') && prompt.includes('自动接棒上限为 6 次') && prompt.includes('只算 1 次'))
  // Usage statistics aggregated from real assistant/message usage events.
  assert.equal(snap.state.usage.totals.runs, 3)
  assert.equal(snap.state.usage.totals.inputTokens, 30)
  assert.equal(snap.state.usage.totals.outputTokens, 15)
  assert.equal(snap.state.usage.totals.totalTokens, 45)
  assert.equal(snap.state.usage.byEmployee['emp-eula'].runs, 2)
  assert.equal(snap.state.usage.byEmployee['emp-test-arch'].totalTokens, 15)
  assert.equal(snap.state.usage.byRoom['room-general'].runs, 3)
  assert.equal(orch.chains.size, 0, 'finished chain is cleaned up')
  // Trace on reply carries the usage snapshot too.
  assert.equal(replies[0].trace.usage.totalTokens, 15)
})

test('E6 auto handoff respects room switch, room handoff limit, quotes and @all without a fixed depth cap', async () => {
  // 1) switched off: no auto wake, quoted mention and @all never trigger anything.
  let h = makeHarness()
  let orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { autoHandoff: false, handoffLimit: 4 } })
  h.fake.behaviors.push('text:> @阿澈 引用里的点名\n@all 大家好，无需接棒')
  await orch.handleUserMessage('room-general', '@优菈 开始', { targets: [{ id: 'emp-eula', name: '优菈' }], messageId: 'human-off' })
  await waitIdle(orch)
  let snap = await h.store.snapshot()
  assert.deepEqual(snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).map(m => m.senderId), ['emp-eula'], 'autoHandoff=false blocks relay')
  assert.equal(snap.state.rooms.find(r => r.id === 'room-general').handoffLimit, 4)
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('AI 自动接棒已关闭')))
  let prompt = h.fake.logs.get(snap.state.messages.filter(m => m.type === 'assistant' && !m.demo)[0].sessionId).filter(e => e.type === 'user/message').at(-1).data.content.map(b => b.text).join('')
  assert.ok(prompt.includes('自动接棒：已关闭'))

  // 2) handoff limit: limit=2 allows two AI-to-AI relays after the human
  // message (优菈 → 阿澈 → 小满); a third attempt to 优菈 is blocked.
  h = makeHarness()
  orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { autoHandoff: true, handoffLimit: 2 } })
  h.fake.behaviors.push('text:交给 @阿澈', 'text:再交给 @小满', 'text:再交回 @优菈')
  await orch.handleUserMessage('room-general', '@优菈 开始', { targets: [{ id: 'emp-eula', name: '优菈' }], messageId: 'human-limit' })
  await waitIdle(orch)
  snap = await h.store.snapshot()
  assert.deepEqual(snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).map(m => m.senderId), ['emp-eula', 'emp-test-arch', 'emp-test-writer'])
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('已达自动接棒上限（2 次）') && m.content.includes('@优菈')))
  assert.equal(snap.state.messages.filter(m => m.type === 'assistant' && !m.demo && m.senderId === 'emp-eula').length, 1, 'the human-invoked 优菈 runs once; a third handoff back to 优菈 is blocked by the limit')
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('自动接棒：阿澈 → 小满') && m.content.includes('第 2/2 次')))

  // 3) no fixed depth/visited cap: handoffLimit=12 lets five consecutive
  // AI-to-AI relays run (深度 5), unlike the old hard depth cap of 4.
  h = makeHarness()
  orch = h.makeOrchestrator()
  const extraIds = []
  for (const [index, name] of ['甲', '乙', '丙'].entries()) {
    const out = await h.store.command('employee.save', { isNew: true, draft: { id: `crossRole${index + 1}`, name, title: '跨职能', soul: '测试员工', model: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'low' }, skills: [], memory: '', memoryCapacity: 4000 } })
    extraIds.push(out.result.id)
  }
  const current = await h.store.snapshot()
  const room = current.state.rooms.find(r => r.id === 'room-general')
  const members = [...room.members.map(m => ({ ...m })), ...extraIds.map(id => ({ employeeId: id, role: '跨职能成员' }))]
  await h.store.command('room.update', { roomId: 'room-general', patch: { members, handoffLimit: 12 } })
  h.fake.behaviors.push('text:@阿澈 继续', 'text:@小满 继续', 'text:@甲 继续', 'text:@乙 继续', 'text:@丙 继续')
  await orch.handleUserMessage('room-general', '@优菈 深度测试', { targets: [{ id: 'emp-eula', name: '优菈' }], messageId: 'human-depth' })
  await waitIdle(orch)
  snap = await h.store.snapshot()
  const echoes = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo)
  assert.deepEqual(echoes.map(m => m.senderId), ['emp-eula', 'emp-test-arch', 'emp-test-writer', extraIds[0], extraIds[1], extraIds[2]])
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('自动接棒：乙 → 丙') && m.content.includes('第 5/12 次') && m.content.includes('深度 5')))
  assert.ok(!snap.state.messages.some(m => m.type === 'system' && m.content.includes('深度上限')))
  assert.equal(snap.state.messages.filter(m => m.type === 'assistant' && !m.demo && m.senderId === extraIds[2]).length, 1)
  assert.equal(orch.chains.size, 0)
})

test('a direct mention while auto-handoff is off reports that the colleague was not woken', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { autoHandoff: false, handoffLimit: 4 } })
  h.fake.behaviors.push('text:这部分交给 @阿澈 处理。')
  await orch.handleUserMessage('room-general', '@优菈 开始', { targets: [{ id: 'emp-eula', name: '优菈' }], messageId: 'human-off-direct' })
  await waitIdle(orch)
  const snap = await h.store.snapshot()
  assert.deepEqual(snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).map(m => m.senderId), ['emp-eula'])
  const systemText = snap.state.messages.filter(m => m.type === 'system').map(m => m.content).join('\n')
  assert.match(systemText, /自动接棒已关闭：优菈 在回复中提到了 @阿澈，但未自动唤醒/)
  assert.equal(orch.chains.size, 0)
})

test('delegated handoff wakes the original employee once to update an open task card', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  await h.store.command('task.save', { roomId: 'room-general', draft: { title: '实现接力任务', assignee: 'emp-eula', status: 'doing', priority: 'high' }, operator: 'you' })
  h.fake.behaviors.push(
    'text:我先处理了一部分，@阿澈 请接手继续。',
    'text:已接手并完成技术部分。',
    'text:收到回执，任务已完成并更新状态。',
  )
  await orch.handleUserMessage('room-general', '@优菈 开始推进', { targets: [{ id: 'emp-eula', name: '优菈' }], messageId: 'human-delegation-return' })
  await waitIdle(orch)
  const snap = await h.store.snapshot()
  const replies = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo)
  assert.deepEqual(replies.map(m => m.senderId), ['emp-eula', 'emp-test-arch', 'emp-eula'], 'the original owner receives one return follow-up after the delegate finishes')
  const systemText = snap.state.messages.filter(m => m.type === 'system').map(m => m.content).join('\n')
  assert.match(systemText, /自动回执：阿澈 → 优菈（原任务负责人被唤醒，核对结果并更新任务状态）/)
  const returnPrompt = h.fake.logs.get(replies[0].sessionId).filter(e => e.type === 'user/message')
    .map(e => (e.data.content || []).map(c => c.text || '').join('')).find(text => text.includes('自动回执：阿澈 已结束'))
  assert.ok(returnPrompt, 'the original employee is woken with a return receipt prompt')
  assert.match(returnPrompt, /更新任务卡状态/)
  assert.match(returnPrompt, /不要重复已经完成的工作/)
  assert.equal(h.fake.behaviors.length, 0)
  assert.equal(orch.chains.size, 0)
})

test('employee run stays on duty while subagents work and only posts the final follow-up reply', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  const originalGet = h.ctx.get
  let waits = 0
  let delivered = false
  h.ctx.get = name => {
    if (name === 'subagents') return {
      capacityOf() { return { running: delivered ? 0 : 1, limit: 8 } },
      async waitForTreeWork(agent) {
        waits += 1
        if (waits === 1) throw new Error('simulated transient wait probe failure')
        if (delivered) return false
        delivered = true
        await new Promise(resolve => setTimeout(resolve, 20))
        agent.status = 'running'
        agent._emit('user/message', { role: 'user', content: [{ type: 'text', text: '[子代理完成通知]' }], source: { kind: 'system' } })
        agent._emit('assistant/message', {
          turn: 2, step: 1, usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 },
          message: { role: 'assistant', content: [{ type: 'text', text: '子任务已经完成，我核对并汇总了最终结果。' }] },
        })
        agent._emit('turn/end', { turn: 2, reason: { kind: 'completed' } })
        agent._finish()
        return true
      },
    }
    return originalGet(name)
  }
  h.fake.behaviors.push('subagent-delegate')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '请委派子任务并等待结果' })
  await waitIdle(orch)
  const snap = await h.store.snapshot()
  const replies = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo)
  assert.equal(replies.length, 1, 'only the final follow-up reply is posted to the room')
  assert.match(replies[0].content, /子任务已经完成/)
  assert.doesNotMatch(replies[0].content, /已启动子任务/)
  assert.ok(waits >= 3, 'Crew retries a failed wait probe instead of finalizing early, then waits for the subagent tree')
  assert.equal(orch.chains.size, 0)
})

test('E6.5 Crew write tools go through DSH approval and deny without mutating', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '准备工具' })
  await waitIdle(orch)
  const rec = h.fake.lastAgentCtx
  const agent = rec.agent
  const exec = { agent, callId: 'call-test' }
  const tools = new Map(rec.registered.map(t => [t.name, t]))
  h.fake.approvalEnabled = true
  h.fake.approvalOutcome = 'rejected'
  await assert.rejects(() => tools.get('crew_task_create').execute({ title: '不应创建' }, exec), /权限请求未通过/)
  let snap = await h.store.snapshot()
  assert.ok(!snap.state.tasks.some(t => t.title === '不应创建'), 'rejected approval must not mutate tasks')
  h.fake.approvalOutcome = 'allowed-once'
  const out = await tools.get('crew_task_create').execute({ title: '批准后创建' }, exec)
  assert.match(out, /已创建任务卡/)
  snap = await h.store.snapshot()
  assert.ok(snap.state.tasks.some(t => t.title === '批准后创建'))
  assert.ok(h.fake.approvalRequests.some(r => r.agent === agent && r.toolName === 'crew_task_create' && /Crew 工具权限/.test(r.reason)))
  // Memory writes are gated too; denial leaves both state and file unchanged.
  h.fake.approvalOutcome = 'rejected'
  const before = snap.state.employees.find(e => e.id === 'emp-eula').memory
  await assert.rejects(() => tools.get('crew_memory_write').execute({ content: '被拒绝的记忆' }, exec), /权限请求未通过/)
  snap = await h.store.snapshot()
  assert.equal(snap.state.employees.find(e => e.id === 'emp-eula').memory, before)
  assert.ok(!h.memory.read('emp-eula').includes('被拒绝的记忆'))
  // Read-only tools do not request approval.
  h.fake.approvalRequests.length = 0
  await tools.get('crew_memory_read').execute({}, exec)
  await tools.get('crew_task_list').execute({}, exec)
  assert.equal(h.fake.approvalRequests.length, 0)
  // Crew's ask-user tool asks through an in-room HITL card (never the native
  // userQuestions dialog) and returns the structured answer.
  const askPromise = tools.get('crew_ask_user').execute({ questions: [{ question: '选哪个？', options: [{ label: 'A' }, { label: 'B' }] }] }, exec)
  let pendingQuestion = null
  for (let i = 0; i < 200 && !pendingQuestion; i++) {
    pendingQuestion = orch.pendingRequests().find(p => p.kind === 'question')
    if (!pendingQuestion) await new Promise(r => setTimeout(r, 5))
  }
  assert.ok(pendingQuestion, 'question is waiting in the Crew room card')
  assert.equal(pendingQuestion.roomId, 'room-general')
  assert.equal(pendingQuestion.employeeId, 'emp-eula')
  assert.equal(h.fake.userQuestionRequests.length, 0, 'not forwarded to the native DSH question UI')
  orch.answerHitl(pendingQuestion.id, { answers: [{ id: 'q1', selected: ['A'] }] })
  const asked = await askPromise
  assert.match(asked, /"selected":\["A"\]/)
  assert.equal(orch.pendingRequests().length, 0, 'answered card is removed')
})

test('structured project Crew tools require approval and maintain issue rounds, plans and task lanes', async () => {
  const h = makeHarness()
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-project-tools-'))
  await h.pk.ensureInit(dir, { name: '项目工具验证' })
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: dir, projectId: 'proj-tools' } })
  const orch = h.makeOrchestrator()
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '准备结构化项目工具' })
  await waitIdle(orch)
  const rec = h.fake.lastAgentCtx
  const agent = rec.agent
  const exec = { agent, callId: 'call-project-tools' }
  const tools = new Map(rec.registered.map(t => [t.name, t]))

  // Writes stay fail-closed behind DSH approval; a refusal leaves .project/ untouched.
  h.fake.approvalOutcome = 'rejected'
  await assert.rejects(() => tools.get('crew_upsert_project_task').execute({ title: '不应创建的任务' }, exec), /权限请求未通过/)
  assert.equal((await h.pk.overview(dir)).items.tasks.length, 0)
  h.fake.approvalRequests.length = 0
  h.fake.approvalOutcome = 'allowed-once'

  assert.match(await tools.get('crew_upsert_project_task').execute({
    id: 'T-001', title: '结构化任务视图', description: '- [x] 拓扑\n- [ ] 看板',
    status: 'testing', priority: 'high', assignee: '优菈', planId: 'P-001', progress: 60,
  }, exec), /已创建项目任务文件 T-001/)
  assert.match(await tools.get('crew_create_issue').execute({
    title: '拓扑连线缺失', type: 'bug', severity: 'high', files: ['src/client/project-tree.js'],
    tasks: ['T-001'], taskId: 'T-001',
  }, exec), /已创建 Issue I-001/)
  assert.match(await tools.get('crew_record_issue_fix').execute({
    id: 'I-001', summary: '补充依赖边', files: ['src/client/project-tree.js'], result: 'pending',
  }, exec), /第 1 轮修复/)
  let ov = await h.pk.overview(dir)
  let issue = ov.items.issues.find(i => i.id === 'I-001')
  assert.equal(issue.status, 'testing')
  assert.equal(issue.fixRounds.length, 1)
  assert.deepEqual(issue.files, ['src/client/project-tree.js'], 'planned files are recorded without duplicate taskId entries')
  assert.deepEqual(issue.tasks, ['T-001'])
  assert.match(await tools.get('crew_resolve_issue_test').execute({ id: 'I-001', passed: true, note: '复测通过' }, exec), /送测通过/)
  assert.match(await tools.get('crew_update_issue').execute({ id: 'I-001', severity: 'critical', type: 'security' }, exec), /严重程度 critical/)
  assert.match(await tools.get('crew_create_plan').execute({ title: '项目知识结构化视图', status: 'active', tasks: ['T-001'], description: '方案说明' }, exec), /已创建方案 P-001/)
  assert.match(await tools.get('crew_update_plan').execute({ id: 'P-001', tasks: ['T-001'], dependsOn: [] }, exec), /已更新方案 P-001/)

  ov = await h.pk.overview(dir)
  issue = ov.items.issues.find(i => i.id === 'I-001')
  assert.equal(issue.status, 'fixed')
  assert.equal(issue.fixRounds[0].result, 'passed')
  assert.equal(issue.fixRounds[0].note, '复测通过')
  assert.equal(issue.severity, 'critical')
  assert.equal(issue.type, 'security')
  assert.equal(ov.items.tasks[0].status, 'testing')
  assert.equal(ov.items.tasks[0].completion, 60)
  assert.deepEqual(ov.items.tasks[0].planIds, ['P-001'])
  assert.deepEqual(ov.items.plans.find(p => p.id === 'P-001').linkedTaskIds, ['T-001'])
  for (const toolName of ['crew_upsert_project_task', 'crew_create_issue', 'crew_record_issue_fix', 'crew_resolve_issue_test', 'crew_create_plan']) {
    assert.ok(h.fake.approvalRequests.some(r => r.agent === agent && r.toolName === toolName && /Crew 工具权限/.test(r.reason)), `missing approval request for ${toolName}`)
  }

  assert.match(await tools.get('crew_delete_project_item').execute({ kind: 'tasks', id: 'T-001' }, exec), /已删除 tasks\/T-001/)
  ov = await h.pk.overview(dir)
  assert.equal(ov.items.tasks.length, 0)
  assert.deepEqual(ov.items.plans.find(p => p.id === 'P-001').tasks, [], 'deleting a task clears plan links')
  assert.deepEqual(ov.items.issues.find(i => i.id === 'I-001').tasks, [], 'deleting a task clears issue links')
})

test('crew_save_feature writes and updates feature blocks, auto-archives superseded versions and requires approval', async () => {
  const h = makeHarness()
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-feature-tool-'))
  await h.pk.ensureInit(dir, { name: '功能工具验证' })
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: dir, projectId: 'proj-feature' } })
  const orch = h.makeOrchestrator()
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '准备功能工具' })
  await waitIdle(orch)
  const rec = h.fake.lastAgentCtx
  const agent = rec.agent
  const exec = { agent, callId: 'call-feature-tool' }
  const tools = new Map(rec.registered.map(t => [t.name, t]))
  const tool = tools.get('crew_save_feature')
  assert.ok(tool, 'crew_save_feature is registered')
  h.fake.approvalOutcome = 'rejected'
  await assert.rejects(() => tool.execute({ title: '不应写入的功能' }, exec), /权限请求未通过/)
  assert.equal((await h.pk.overview(dir)).items.features.length, 0, 'rejected approval writes nothing')
  h.fake.approvalOutcome = 'allowed-once'
  h.fake.approvalRequests.length = 0
  const created = await tool.execute({
    title: '项目工作区列表可收起', version: '1', modules: ['项目'], summary: 'v1 摘要',
    files: ['src/client/projects-host.js'], related: ['P-001'], description: 'v1 功能描述',
    implementation: 'v1 实现方法', notes: 'v1 处理说明',
  }, exec)
  assert.match(created, /已创建功能块 F-001 v1（done）/)
  assert.match(created, /模块 项目/)
  const upgraded = await tool.execute({
    title: '项目工作区列表可收起', version: '2', modules: ['项目', '布局'], summary: 'v2 摘要',
    description: 'v2 功能描述', supersedes: ['F-001'],
  }, exec)
  assert.match(upgraded, /已更新|已创建/) // F-002 is a new version, so this is a create
  assert.match(upgraded, /取代旧版本 F-001/)
  assert.match(upgraded, /已归档旧版本 F-001/)
  const ov = await h.pk.overview(dir)
  const oldFeature = ov.items.features.find(f => f.id === 'F-001')
  const newFeature = ov.items.features.find(f => f.id === 'F-002')
  assert.equal(oldFeature.archived, true)
  assert.deepEqual(oldFeature.supersededBy, ['F-002'])
  assert.deepEqual(newFeature.supersedes, ['F-001'])
  assert.deepEqual(newFeature.modules, ['项目', '布局'])
  assert.ok(h.fake.approvalRequests.some(r => r.agent === agent && r.toolName === 'crew_save_feature' && /Crew 工具权限/.test(r.reason)))
  const updated = await tool.execute({ id: 'F-002', title: '项目工作区列表可收起', summary: 'v2 更新摘要' }, exec)
  assert.match(updated, /已更新功能块 F-002/)
  const after = await h.pk.overview(dir)
  assert.equal(after.items.features.find(f => f.id === 'F-002').summary, 'v2 更新摘要')
  assert.match(after.items.features.find(f => f.id === 'F-002').description, /v2 功能描述/)
})

test('crew_append_decision adds scoped/leveled rules; decisions are injected into the prompt; AI edits only via explicit approval and never deletes', async () => {
  const h = makeHarness()
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-decision-tool-'))
  await h.pk.ensureInit(dir, { name: '决策工具验证' })
  await h.pk.saveFeature(dir, { title: '导出报表', version: '1', modules: ['报表'], summary: '导出报表', description: '导出 CSV' })
  await h.pk.appendDecision(dir, { title: '先写测试', body: '修复缺陷必须带回归测试。', level: 'strict', scope: 'global' })
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: dir, projectId: 'proj-decisions' } })
  const orch = h.makeOrchestrator()
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '准备决策工具' })
  await waitIdle(orch)
  const rec = h.fake.lastAgentCtx
  const agent = rec.agent
  const exec = { agent, callId: 'call-decision-tool' }
  const tools = new Map(rec.registered.map(t => [t.name, t]))
  const names = rec.registered.map(t => t.name)
  assert.ok(names.includes('crew_append_decision'), 'append tool is registered')
  assert.ok(names.includes('crew_update_decision'), 'authorized update tool is registered')
  assert.ok(!names.some(n => /delete.*decision/i.test(n)), 'no AI tool deletes decisions')

  // Existing active decisions are injected with level, scope and full rule text.
  const prompt = promptTextOf(agent)
  assert.match(prompt, /项目生效决策/)
  assert.match(prompt, /\[严格执行 · 全局\] D-001 先写测试/)
  assert.match(prompt, /修复缺陷必须带回归测试/)

  // AI cannot change a decision's status or delete it via generic tools.
  await assert.rejects(() => tools.get('crew_update_project_status').execute({ kind: 'decisions', id: 'D-001', status: 'rejected' }, exec), /不能用状态工具修改决策/)
  await assert.rejects(() => tools.get('crew_delete_project_item').execute({ kind: 'decisions', id: 'D-001' }, exec), /只能手动删除/)
  let ov = await h.pk.overview(dir)
  assert.equal(ov.items.decisions.find(d => d.id === 'D-001').status, 'accepted', 'rejected AI calls leave the decision intact')
  assert.equal(ov.items.decisions.find(d => d.id === 'D-001').level, 'strict')

  // AI may add a new rule, with enforcement level and feature scope.
  h.fake.approvalOutcome = 'allowed-once'
  h.fake.approvalRequests.length = 0
  const feature = ov.items.features[0]
  const output = await tools.get('crew_append_decision').execute({
    title: '报表导出限制', body: '每分钟最多导出 3 次。', level: 'advisory', scope: 'feature', feature: feature.id,
  }, exec)
  assert.match(output, /已新增决策 D-002（advisory · 功能 F-001）/)
  ov = await h.pk.overview(dir)
  const added = ov.items.decisions.find(d => d.id === 'D-002')
  assert.ok(added, 'new decision was created')
  assert.equal(added.title, '报表导出限制')
  assert.equal(added.level, 'advisory')
  assert.equal(added.scope, 'feature')
  assert.equal(added.feature, 'F-001')
  assert.equal(added.status, 'accepted')
  assert.match(added.content, /每分钟最多导出 3 次/)
  assert.ok(h.fake.approvalRequests.some(r => r.agent === agent && r.toolName === 'crew_append_decision' && /Crew 工具权限/.test(r.reason)))

  await assert.rejects(() => tools.get('crew_append_decision').execute({ title: '未知功能规则', body: 'x', scope: 'feature', feature: 'F-999' }, exec), /找不到关联功能/)
  await assert.rejects(() => tools.get('crew_append_decision').execute({ title: '无效力度', body: 'x', level: 'boss' }, exec), /决策执行力度无效/)

  // Explicitly authorized updates go through crew_update_decision and still
  // require user approval; a rejected approval leaves the rule unchanged.
  const updateTool = tools.get('crew_update_decision')
  assert.ok(updateTool, 'update tool is registered')
  h.fake.approvalOutcome = 'rejected'
  await assert.rejects(() => updateTool.execute({ id: 'D-002', reason: '用户要求把执行力度改为严格执行', level: 'strict' }, exec), /权限请求未通过/)
  ov = await h.pk.overview(dir)
  assert.equal(ov.items.decisions.find(d => d.id === 'D-002').level, 'advisory', 'rejected approval leaves the decision unchanged')
  h.fake.approvalOutcome = 'allowed-once'
  h.fake.approvalRequests.length = 0
  const updated = await updateTool.execute({ id: 'D-002', reason: '用户明确要求把执行力度改为严格执行', level: 'strict', body: '每分钟最多导出 5 次。' }, exec)
  assert.match(updated, /已按用户授权修改决策 D-002（strict · 功能 F-001）/)
  ov = await h.pk.overview(dir)
  const changed = ov.items.decisions.find(d => d.id === 'D-002')
  assert.equal(changed.level, 'strict')
  assert.equal(changed.scope, 'feature')
  assert.equal(changed.feature, 'F-001')
  assert.match(changed.content, /每分钟最多导出 5 次/)
  assert.ok(h.fake.approvalRequests.some(r => r.agent === agent && r.toolName === 'crew_update_decision' && /按用户明确授权修改决策/.test(r.reason)))
})

test('E6.5 approval/question answerers allow once, reject, skip, filter answers, timeout and cancel', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '准备 HITL' })
  await waitIdle(orch)
  const agent = h.fake.handles.values().next().value.agent
  const next = async () => 'fallback'
  const waitPending = async () => {
    const start = Date.now()
    while (Date.now() - start < 3000) {
      const list = orch.pendingRequests()
      if (list.length > 0) return list
      await new Promise(r => setTimeout(r, 5))
    }
    throw new Error('pending HITL request did not appear')
  }
  const waitSystem = async (needle, timeout = 3000) => {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      const snap = await h.store.snapshot()
      if (snap.state.messages.some(m => m.type === 'system' && m.content.includes(needle))) return snap
      await new Promise(r => setTimeout(r, 10))
    }
    throw new Error(`system message did not appear: ${needle}`)
  }
  // Approval: allow once.
  let pending = []
  const p1 = orch.approvalAnswerer({ agent, toolName: 'bash', callId: 'call-1', reason: '运行沙箱外命令', signal: new AbortController().signal }, next)
  pending = await waitPending()
  assert.equal(pending[0].kind, 'approval')
  assert.equal(pending[0].toolName, 'bash')
  assert.equal(pending[0].employeeName, '优菈')
  assert.equal(pending[0].timeoutSec, 120)
  assert.ok(pending[0].expiresAt > Date.now())
  assert.equal(orch.answerHitl(pending[0].id, { decision: 'allow' }).outcome, 'allowed-once')
  assert.equal(await p1, 'allowed-once')
  assert.equal(orch.pendingRequests().length, 0)
  // Approval: reject.
  const p2 = orch.approvalAnswerer({ agent, toolName: 'bash', reason: '危险操作' }, next)
  pending = await waitPending()
  assert.equal(orch.answerHitl(pending[0].id, { decision: 'reject' }).outcome, 'rejected')
  assert.equal(await p2, 'rejected')
  // Non-crew agents delegate untouched.
  let delegated = false
  const nonCrew = await orch.approvalAnswerer({ agent: { session: { id: 'other-session' } }, toolName: 'bash' }, async () => { delegated = true; return 'rejected' })
  assert.equal(delegated, true)
  assert.equal(nonCrew, 'rejected')
  let qDelegated = false
  await orch.questionAnswerer({ agent: { session: { id: 'other-session' } }, questions: [] }, async () => { qDelegated = true; return { answers: [] } })
  assert.equal(qDelegated, true)
  // Questions: answer labels are filtered to offered options; custom is trimmed; skip = empty selected.
  const qp = orch.questionAnswerer({
    agent, signal: new AbortController().signal,
    questions: [{ id: 'q1', question: '选哪个？', options: [{ label: 'A' }, { label: 'B' }] }, { id: 'q2', question: '补充？' }],
  }, next)
  pending = await waitPending()
  assert.equal(pending[0].kind, 'question')
  assert.equal(pending[0].questions.length, 2)
  assert.equal(orch.pendingRequests()[0].questions[0].question, '选哪个？')
  orch.answerHitl(pending[0].id, { answers: [{ id: 'q1', selected: ['A', '非法选项'] }, { id: 'q2', selected: [], custom: ' 自定义 ' }] })
  const qans = await qp
  assert.deepEqual(qans.answers, [{ id: 'q1', selected: ['A'] }, { id: 'q2', selected: [], custom: '自定义' }])
  const qp3 = orch.questionAnswerer({ agent, signal: new AbortController().signal, questions: [{ id: 'q', question: '在吗？' }] }, next)
  pending = await waitPending()
  orch.answerHitl(pending[0].id, { answers: [] })
  assert.deepEqual((await qp3).answers, [{ id: 'q', selected: [] }])
  // Timeout: approval -> rejected (fail-closed); question -> rejection with explicit timeout error.
  await h.store.command('room.update', { roomId: 'room-general', patch: { hitlTimeoutSec: 1 } })
  const t0 = Date.now()
  const p3 = orch.approvalAnswerer({ agent, toolName: 'bash', reason: '慢操作' }, next)
  pending = await waitPending()
  assert.equal(pending[0].timeoutSec, 1)
  assert.equal(await p3, 'rejected')
  assert.ok(Date.now() - t0 >= 900)
  assert.equal(orch.pendingRequests().length, 0)
  let snap = await waitSystem('权限请求等待超时')
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('按拒绝处理')))
  const qp2 = orch.questionAnswerer({ agent, signal: new AbortController().signal, questions: [{ id: 'q', question: '还在吗？' }] }, next)
  await assert.rejects(qp2, /等待你的回答超时/)
  assert.equal(orch.pendingRequests().length, 0)
  snap = await waitSystem('询问等待超时')
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('询问等待超时')))
  // Cancel room clears a pending approval as cancelled.
  await h.store.command('room.update', { roomId: 'room-general', patch: { hitlTimeoutSec: 120 } })
  const p4 = orch.approvalAnswerer({ agent, toolName: 'bash', reason: '等待取消' }, next)
  pending = await waitPending()
  orch.cancel('room-general')
  assert.equal(await p4, 'cancelled')
  assert.equal(orch.pendingRequests().length, 0)
})

test('E6.5 room permissionPreset is applied to the employee DSH session via permissionPresets.set', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  const payload = await orch.getModelsPayload()
  assert.equal(payload.permissions.available, true)
  assert.deepEqual(payload.permissions.options.map(o => o.value), ['workspace-write', 'danger-full-access'])
  assert.equal(payload.permissions.defaultPreset, 'workspace-write')
  await h.store.command('room.update', { roomId: 'room-general', patch: { permissionPreset: 'workspace-write' } })
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '权限预设一' })
  await waitIdle(orch)
  assert.ok(h.fake.permissionSets.length >= 1)
  assert.equal(h.fake.permissionSets.at(-1).name, 'workspace-write')
  const sessionId = [...h.fake.handles.values()].at(-1).sessionId
  assert.equal(h.fake.permissionSets.at(-1).sessionId, sessionId)
  await h.store.command('room.update', { roomId: 'room-general', patch: { permissionPreset: 'danger-full-access' } })
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '权限预设二' })
  await waitIdle(orch)
  assert.equal(h.fake.permissionSets.at(-1).name, 'danger-full-access')
  assert.equal(h.fake.permissionSets.at(-1).sessionId, sessionId, 'same DSH Session receives the switched preset')
})

test('danger-full-access allows Crew write tools without hitting approval=never rejection; workspace-write still asks', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { permissionPreset: 'danger-full-access' } })
  h.fake.approvalOutcome = 'rejected'
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '全权限写任务' })
  await waitIdle(orch)
  const rec = h.fake.lastAgentCtx
  const tools = new Map(rec.registered.map(t => [t.name, t]))
  const exec = { agent: rec.agent }
  const before = h.fake.approvalRequests.length
  const written = await tools.get('crew_task_create').execute({ title: '全权限直接写入' }, exec)
  assert.match(written, /已创建任务卡/)
  assert.equal(h.fake.approvalRequests.length, before, 'full access does not send a doomed approval request under approval=never')

  await h.store.command('room.update', { roomId: 'room-general', patch: { permissionPreset: 'workspace-write' } })
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '普通权限写任务' })
  await waitIdle(orch)
  const rec2 = h.fake.lastAgentCtx
  const tools2 = new Map(rec2.registered.map(t => [t.name, t]))
  const afterFull = h.fake.approvalRequests.length
  await assert.rejects(
    () => tools2.get('crew_task_create').execute({ title: '普通权限需审批' }, { agent: rec2.agent }),
    /权限请求未通过/,
  )
  assert.equal(h.fake.approvalRequests.length, afterFull + 1, 'workspace-write keeps the native approval path')
})

test('R05 crew_memory_write appends are deltas merged in the store queue, never stale full overwrites', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  await h.store.command('employee.memory.set', { employeeId: 'emp-eula', text: '基础记忆', capacity: 4000 })
  h.memory.syncFromState((await h.store.snapshot()).state)
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '准备记忆工具' })
  await waitIdle(orch)
  const rec = h.fake.lastAgentCtx
  const tools = new Map(rec.registered.map(t => [t.name, t]))
  const exec = { agent: rec.agent }
  const write = tools.get('crew_memory_write')
  const [a, b] = await Promise.all([
    write.execute({ content: 'TOOL_A', mode: 'append' }, exec),
    write.execute({ content: 'TOOL_B', mode: 'append' }, exec),
  ])
  assert.match(a, /已追加/)
  assert.match(b, /已追加/)
  let snap = await h.store.snapshot()
  let mem = snap.state.employees.find(e => e.id === 'emp-eula').memory
  // The two tool calls start concurrently and each awaits an asynchronous
  // approval/snapshot before enqueuing its delta. Their arrival order in the
  // store queue is therefore not part of the contract; both appends must
  // survive exactly once without overwriting each other.
  const lines = mem.split('\n')
  assert.equal(lines[0], '基础记忆')
  assert.deepEqual(lines.slice(1).sort(), ['TOOL_A', 'TOOL_B'], 'both approved appends must survive exactly once')
  assert.equal(mem.split('TOOL_A').length - 1, 1)
  assert.equal(mem.split('TOOL_B').length - 1, 1)
  assert.equal(h.memory.read('emp-eula').trim(), mem)
  const replaced = await write.execute({ content: 'TOOL_REPLACE', mode: 'replace' }, exec)
  assert.match(replaced, /已更新/)
  snap = await h.store.snapshot()
  mem = snap.state.employees.find(e => e.id === 'emp-eula').memory
  assert.equal(mem, 'TOOL_REPLACE')
  assert.equal(h.memory.read('emp-eula').trim(), 'TOOL_REPLACE')
})

test('R07 resetForNewState fences active/queued turns, clears pending work/bindings and next turn uses a fresh session', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('slow', 'text:OLD_QUEUED_SHOULD_NOT_RUN')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '旧回合-运行中' })
  for (let i = 0; i < 200; i++) {
    if ([...orch.active.values()].some(r => r.agent && r.agent.status === 'running')) break
    await new Promise(r => setTimeout(r, 5))
  }
  const oldRun = [...orch.active.values()].find(r => r.agent && r.agent.status === 'running')
  assert.ok(oldRun && oldRun.agent, 'slow run reached agent')
  const oldAgent = oldRun.agent
  const oldSessionId = oldAgent.session.id
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '旧回合-排队中' })
  assert.equal(orch.queues.get('room-general:emp-eula').length, 1)
  // Host reset protocol: stop orchestrator work before replacing state.
  orch.resetForNewState()
  await h.store.command('state.reset')
  await waitIdle(orch, 4000)
  let snap = await h.store.snapshot()
  assert.equal(snap.state.messages.some(m => m.type === 'assistant' && !m.demo), false, 'old real replies must not appear in the reset state')
  assert.equal(snap.state.messages.some(m => m.type === 'status'), false, 'old statuses must not appear')
  assert.equal(snap.state.messages.some(m => m.type === 'system' && /已停止|调用失败|自动接棒/.test(m.content)), false, 'old stop/failure/handoff notices must be fenced')
  assert.equal(snap.state.usage.totals.runs, 0, 'old usage must not be recorded after reset')
  assert.deepEqual(snap.state.runtimeFaults, {})
  const bindingsFile = join(h.dataDir, 'agent-bindings.json')
  assert.deepEqual(JSON.parse(readFileSync(bindingsFile, 'utf8')).bindings, {}, 'Crew bindings cut on reset')
  assert.equal(oldAgent.session.events.filter(e => e.type === 'user/message').length, 1, 'queued old turn never started')
  assert.equal(orch.active.size + orch.queues.size + orch.loops.size + orch.pendingHitl.size, 0)
  assert.equal(h.fake.behaviors.length, 1, 'queued behavior was not consumed')
  // A new turn after reset starts a fresh DSH Session and records fresh usage.
  h.fake.behaviors.length = 0
  h.fake.behaviors.push('text:NEW_AFTER_RESET')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '新回合' })
  await waitIdle(orch, 4000)
  snap = await h.store.snapshot()
  const reply = snap.state.messages.find(m => m.type === 'assistant' && !m.demo)
  assert.ok(reply, 'new turn produced a reply')
  assert.match(reply.content, /NEW_AFTER_RESET/)
  assert.notEqual(reply.sessionId, oldSessionId, 'new turn must not resume the pre-reset Crew session')
  assert.equal(snap.state.usage.totals.runs, 1)
})

test('R07 disposeAll prevents queued turns from starting and refuses new work', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('slow', 'text:QUEUED_AFTER_DISPOSE')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '运行中-即将卸载' })
  for (let i = 0; i < 200; i++) {
    if ([...orch.active.values()].some(r => r.agent && r.agent.status === 'running')) break
    await new Promise(r => setTimeout(r, 5))
  }
  const running = [...orch.active.values()].find(r => r.agent && r.agent.status === 'running')
  assert.ok(running)
  const oldAgent = running.agent
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '排队中-不应启动' })
  assert.equal(orch.queues.get('room-general:emp-eula').length, 1)
  orch.disposeAll()
  await waitIdle(orch, 4000)
  assert.equal(orch.disposed, true)
  assert.equal(orch.active.size, 0)
  assert.equal(orch.loops.size, 0)
  assert.equal(orch.queues.size, 0)
  assert.equal(orch.chains.size, 0)
  assert.equal(oldAgent.session.events.filter(e => e.type === 'user/message').length, 1, 'queued second turn must not followup after dispose')
  const snap = await h.store.snapshot()
  assert.equal(snap.state.messages.some(m => m.type === 'assistant' && !m.demo), false, 'no stale reply after dispose')
  assert.equal(snap.state.usage.totals.runs, 0, 'no stale usage after dispose')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '卸载后新任务' })
  await new Promise(r => setTimeout(r, 30))
  assert.equal(h.fake.behaviors.length, 1, 'disposed orchestrator never starts new work')
})

function promptTextOf(agent) {
  const events = agent.session.events.filter(e => e.type === 'user/message')
  if (!events.length) return ''
  const data = events[events.length - 1].data || {}
  return (data.content || []).filter(b => b && b.type === 'text').map(b => b.text).join('')
}
function followupCountOf(agent) { return agent.session.events.filter(e => e.type === 'user/message').length }
function readBindingsOf(h) {
  try { return JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8')).bindings || {} } catch { return {} }
}

test('R08 workspace rebind starts a fresh DSH session without old project context; same workspace still resumes', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  const wsA = mkdtempSync(join(tmpdir(), 'dsh-crew-r08-a-'))
  const wsB = mkdtempSync(join(tmpdir(), 'dsh-crew-r08-b-'))
  const members = [{ employeeId: 'emp-eula', role: '前端' }, { employeeId: 'emp-test-arch', role: '架构' }, { employeeId: 'emp-test-writer', role: '内容' }]
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: wsA, projectId: 'proj-a', members } })
  h.fake.behaviors.push('text:OLD_A_REPLY')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: 'OLD_A_PROJECT_MARKER 旧项目任务' })
  await waitIdle(orch)
  let snap = await h.store.snapshot()
  let reply = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.ok(reply && reply.sessionId)
  const oldSid = reply.sessionId
  const oldAgent = h.fake.handles.get(oldSid).agent
  assert.match(promptTextOf(oldAgent), /OLD_A_PROJECT_MARKER/)
  let binding = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8')).bindings['room-general:emp-eula']
  assert.ok(binding && binding.sessionId === oldSid && binding.workspaceKey === wsA.replace(/\\/g, '/').toLowerCase())
  // Same workspace after orchestrator recreation: resume the same DSH session.
  const orch2 = h.makeOrchestrator()
  h.fake.behaviors.push('text:SAME_WORKSPACE_RESUMED')
  orch2.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '同工作区继续' })
  await waitIdle(orch2)
  snap = await h.store.snapshot()
  reply = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.equal(reply.sessionId, oldSid, 'unchanged workspace resumes the bound session')
  assert.ok(h.fake.resumed >= 1)
  assert.match(reply.content, /SAME_WORKSPACE_RESUMED/)
  // Rebind the same room to workspace B -> fresh session, old public context isolated.
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: wsB, projectId: 'proj-b', members } })
  h.fake.behaviors.push('text:NEW_B_REPLY')
  const createdBefore = h.fake.created
  orch2.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: 'B_PROJECT_TASK 新项目任务' })
  await waitIdle(orch2)
  await new Promise(r => setTimeout(r, 30))
  snap = await h.store.snapshot()
  reply = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.match(reply.content, /NEW_B_REPLY/)
  assert.notEqual(reply.sessionId, oldSid, 'rebound workspace must not resume the old project session')
  assert.ok(h.fake.created > createdBefore, 'a fresh DSH session is created for workspace B')
  const newAgent = h.fake.handles.get(reply.sessionId).agent
  const newPrompt = promptTextOf(newAgent)
  assert.match(newPrompt, /B_PROJECT_TASK/)
  assert.ok(newPrompt.includes(wsB))
  assert.ok(!newPrompt.includes(wsA), 'new prompt must not carry workspace A path')
  assert.ok(!newPrompt.includes('OLD_A_PROJECT_MARKER'), 'old A project public context is isolated')
  assert.equal(h.fake.attachCalls.length, 0, 'Crew employee sessions are never attached to the native workspace sidebar')
  binding = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8')).bindings['room-general:emp-eula']
  assert.equal(binding.sessionId, reply.sessionId)
  assert.ok(binding.workspaceKey.endsWith(wsB.replace(/\\/g, '/').toLowerCase()))
})

test('R10 explicit permission preset failure aborts fresh turns and invalidates cached handles; restore recovers', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { permissionPreset: 'workspace-write' } })
  h.fake.permissionSetError = new Error('模拟权限预设失败')
  h.fake.behaviors.push('text:MUST_NOT_RUN_PERMISSION')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '权限失败回合' })
  await waitIdle(orch)
  let snap = await h.store.snapshot()
  assert.equal(h.fake.behaviors.length, 1, 'turn must not reach followup/model when preset cannot be applied')
  assert.equal([...h.fake.handles.values()].reduce((n, r) => n + followupCountOf(r.agent), 0), 0)
  assert.equal(orch.handles.size, 0, 'failed handle must not stay cached')
  assert.ok(snap.state.runtimeFaults['emp-eula'] && /权限预设|本轮未启动/.test(snap.state.runtimeFaults['emp-eula'].reason))
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('权限预设')))
  assert.equal(JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8')).bindings['room-general:emp-eula'], undefined, 'failed fresh creation binding removed')
  // Service restored -> a fresh handle works and the guard did not consume the behavior.
  h.fake.permissionSetError = null
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '权限恢复回合' })
  await waitIdle(orch)
  snap = await h.store.snapshot()
  assert.equal(snap.state.runtimeFaults['emp-eula'], undefined)
  assert.ok(snap.state.messages.some(m => m.type === 'assistant' && !m.demo && m.content.includes('MUST_NOT_RUN_PERMISSION')))
  assert.equal(orch.handles.size, 1)

  // Reuse path: an existing cached handle with a newly failing preset is invalidated and not followed up.
  const h2 = makeHarness()
  const orch2 = h2.makeOrchestrator()
  h2.fake.behaviors.push('text:FIRST_OK')
  orch2.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '第一轮' })
  await waitIdle(orch2)
  const oldSid = [...orch2.handles.values()][0].sessionId
  const oldAgent = [...orch2.handles.values()][0].handle.agent
  await h2.store.command('room.update', { roomId: 'room-general', patch: { permissionPreset: 'read-only' } })
  h2.fake.permissionSetError = new Error('复用路径预设失败')
  h2.fake.behaviors.push('text:MUST_NOT_RUN_REUSE')
  orch2.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '复用失败回合' })
  await waitIdle(orch2)
  snap = await h2.store.snapshot()
  assert.equal(followupCountOf(oldAgent), 1, 'cached handle must not followup when newly required preset fails')
  assert.equal(h2.fake.behaviors.length, 1)
  assert.equal(orch2.handles.size, 0)
  assert.ok(snap.state.runtimeFaults['emp-eula'] && /权限预设|本轮未启动/.test(snap.state.runtimeFaults['emp-eula'].reason))
  // Restore -> resume the kept binding (handle was invalidated, not the session identity).
  h2.fake.permissionSetError = null
  h2.fake.behaviors.length = 0
  h2.fake.behaviors.push('text:RECOVERED_REUSE')
  orch2.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '复用恢复回合' })
  await waitIdle(orch2)
  snap = await h2.store.snapshot()
  const recovered = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.match(recovered.content, /RECOVERED_REUSE/)
  assert.equal(recovered.sessionId, oldSid)
  assert.equal(snap.state.runtimeFaults['emp-eula'], undefined)
})

test('R08 re-review: legacy binding without workspaceKey is never silently adopted; fresh session + visible migration notice', async () => {
  const h = makeHarness()
  const legacySid = 'legacy-session-without-workspace-key'
  writeFileSync(join(h.dataDir, 'agent-bindings.json'), JSON.stringify({
    version: 1,
    bindings: { 'room-general:emp-eula': { sessionId: legacySid, cursorMessageId: 'legacy-cursor', updatedAt: 1 } },
  }), 'utf8')
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('text:FRESH_AFTER_LEGACY_CUT')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '旧绑定升级后的发言' })
  await waitIdle(orch)
  assert.equal(h.fake.resumed, 0, 'unverified legacy binding must not be resumed')
  assert.ok(h.fake.created >= 1, 'a fresh session must be created')
  const rec = [...orch.handles.values()][0]
  assert.ok(rec && rec.sessionId !== legacySid)
  const snap = await h.store.snapshot()
  const notice = snap.state.messages.find(m => m.type === 'system' && m.content.includes('旧会话绑定缺少工作区标识'))
  assert.ok(notice, 'migration must be visible to the room')
  assert.match(notice.content, /新建 DSH 会话/)
  assert.match(notice.content, /旧 DSH 历史日志保留/)
  const binding = readBindingsOf(h)['room-general:emp-eula']
  assert.equal(binding.sessionId, rec.sessionId)
  assert.equal(typeof binding.workspaceKey, 'string')
  assert.ok(binding.workspaceKey.length > 0)
  assert.equal(binding.cursorMessageId === 'legacy-cursor', false, 'old unverified cursor not inherited')
  const reply = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.match(reply.content, /FRESH_AFTER_LEGACY_CUT/)
  // A second turn resumes the newly verified session (no repeated migration).
  const orch2 = h.makeOrchestrator()
  h.fake.behaviors.push('text:SECOND_TURN_RESUMED')
  orch2.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '第二次发言' })
  await waitIdle(orch2)
  assert.ok(h.fake.resumed >= 1, 'new binding with workspaceKey resumes normally')
  const reply2 = (await h.store.snapshot()).state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.equal(reply2.sessionId, rec.sessionId)
  assert.match(reply2.content, /SECOND_TURN_RESUMED/)
})

test('R10 Crew tools registration failure fails closed on new and resume paths without fallback', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  h.fake.registerError = new Error('模拟 register 失败')
  h.fake.behaviors.push('text:MUST_NOT_RUN_SCOPE')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '工具注册失败' })
  await waitIdle(orch)
  let snap = await h.store.snapshot()
  assert.equal(h.fake.behaviors.length, 1)
  assert.equal(orch.handles.size, 0)
  assert.equal([...h.fake.handles.values()].reduce((n, r) => n + followupCountOf(r.agent), 0), 0)
  assert.match(snap.state.runtimeFaults['emp-eula'].reason, /Crew 工具注册失败|tools\.register/)
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('Crew 工具注册失败')))
  assert.equal(readBindingsOf(h)['room-general:emp-eula'], undefined)

  // First success establishes a binding; a fresh orchestrator resume with broken register must not fall back to create.
  h.fake.registerError = null
  h.fake.behaviors.length = 0
  h.fake.behaviors.push('text:SCOPE_FIRST_OK')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '正常第一轮' })
  await waitIdle(orch)
  const sid = [...orch.handles.values()][0].sessionId
  const orch2 = h.makeOrchestrator()
  h.fake.registerError = new Error('恢复路径 register 失败')
  h.fake.behaviors.push('text:MUST_NOT_RUN_RESUME_SCOPE')
  const createdBefore = h.fake.created
  orch2.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '恢复失败回合' })
  await waitIdle(orch2)
  snap = await h.store.snapshot()
  assert.equal(h.fake.behaviors.length, 1)
  assert.equal(h.fake.created, createdBefore, 'scope failure on resume must not fall back to a fresh session')
  assert.equal(orch2.handles.size, 0)
  assert.match(snap.state.runtimeFaults['emp-eula'].reason, /Crew 工具注册失败|tools\.register/)
  assert.equal(JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8')).bindings['room-general:emp-eula'].sessionId, sid, 'binding unchanged after failed resume')
  // Restore registration -> resume succeeds on the original binding/session.
  h.fake.registerError = null
  h.fake.behaviors.length = 0
  h.fake.behaviors.push('text:SCOPE_RESTORED')
  orch2.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '恢复后成功' })
  await waitIdle(orch2)
  snap = await h.store.snapshot()
  const reply = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.match(reply.content, /SCOPE_RESTORED/)
  assert.equal(reply.sessionId, sid)
})

test('R12 parallel handoff replies cannot exceed the room handoff budget (initial human mentions do not count)', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  const snap = await h.store.snapshot()
  const members = [{ employeeId: 'emp-eula', role: '前端' }, { employeeId: 'emp-test-arch', role: '架构' }, { employeeId: 'emp-test-writer', role: '内容' }]
  await h.store.command('room.update', { roomId: 'room-general', patch: { autoHandoff: true, handoffLimit: 1, members } })
  const eula = snap.state.employees.find(e => e.id === 'emp-eula')
  const writer = snap.state.employees.find(e => e.id === 'emp-test-writer')
  h.fake.behaviors.push('text:@阿澈 请接手', 'text:@阿澈 请接手', 'text:阿澈接手完成')
  await orch.handleUserMessage('room-general', '@优菈 @小满 一起把任务交给阿澈', { targets: [eula, writer], messageId: 'human-r12' })
  await waitIdle(orch, 12000)
  const finalSnap = await h.store.snapshot()
  const agents = [...h.fake.handles.values()].map(r => r.agent).filter(Boolean)
  const totalFollowups = agents.reduce((n, a) => n + followupCountOf(a), 0)
  assert.equal(totalFollowups, 3, 'two initial human-mentioned turns do not count; exactly one AI-to-AI handoff is allowed when handoffLimit=1 (never 4)')
  const handoffPrompts = agents.flatMap(a => a.session.events.filter(e => e.type === 'user/message').map(e => (e.data.content || []).map(c => c.text || '').join(''))).filter(t => t.includes('在回复中提到了你'))
  assert.equal(handoffPrompts.length, 1, 'third employee is woken by handoff exactly once')
  assert.equal(h.fake.behaviors.length, 0)
  const systemTexts = finalSnap.state.messages.filter(m => m.type === 'system').map(m => m.content)
  assert.ok(!systemTexts.some(t => /4\/3/.test(t)), 'no turn may be labelled 4/3')
  assert.ok(systemTexts.some(t => /已达自动接棒上限（1 次）/.test(t)))
  assert.ok(systemTexts.some(t => /自动接棒：.+第 1\/1 次/.test(t)))
  assert.equal(finalSnap.state.usage.totals.runs, 3, 'exactly three model runs recorded')
})

test('one AI reply mentioning several colleagues counts as one handoff and wakes every mentioned colleague within the limit', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { autoHandoff: true, handoffLimit: 1 } })
  h.fake.behaviors.push(
    'text:交给 @阿澈 和 @小满 一起看看。',
    'text:我已看，@优菈 请确认。',
    'text:我也补充，@阿澈 请合并。',
  )
  await orch.handleUserMessage('room-general', '@优菈 发起协作', { targets: [{ id: 'emp-eula', name: '优菈' }], messageId: 'human-multi-mention' })
  await waitIdle(orch)
  const snap = await h.store.snapshot()
  const replies = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo)
  assert.deepEqual(replies.map(m => m.senderId).sort(), ['emp-eula', 'emp-test-arch', 'emp-test-writer'], '优菈 can wake both 阿澈 and 小满 in one handoff; follow-up handoff attempts are blocked')
  const systemTexts = snap.state.messages.filter(m => m.type === 'system').map(m => m.content)
  const handoffNotice = systemTexts.find(t => t.includes('自动接棒：优菈 → 阿澈'))
  assert.ok(handoffNotice && handoffNotice.includes('自动接棒：优菈 → 小满'), 'both colleagues are recorded in the same handoff notice')
  assert.match(handoffNotice, /第 1\/1 次/)
  assert.ok(systemTexts.some(t => /已达自动接棒上限（1 次）/.test(t)), 'the second attempted handoff is refused because one reply already used the single allowed handoff')
  const agents = [...h.fake.handles.values()].map(r => r.agent).filter(Boolean)
  const handoffPrompts = agents.flatMap(a => a.session.events.filter(e => e.type === 'user/message').map(e => (e.data.content || []).map(c => c.text || '').join(''))).filter(t => t.includes('在回复中提到了你'))
  assert.equal(handoffPrompts.length, 2, 'both mentioned colleagues are woken by the single counted handoff')
  assert.equal(snap.state.usage.totals.runs, 3)
})

test('R14 non-completed turns are labelled incomplete, never clear faults or trigger handoff; usage still recorded', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  await h.store.command('agent.fault.set', { employeeId: 'emp-eula', reason: '旧故障保留' })
  const runOne = async (behavior, text) => {
    h.fake.behaviors.push(behavior)
    orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: text })
    await waitIdle(orch, 4000)
    return await h.store.snapshot()
  }
  let snap = await runOne('blocked:@小满 请接手', 'blocked with text')
  let ai = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.ok(ai && ai.content.includes('@小满 请接手'))
  assert.match(ai.content, /未完成/)
  assert.equal(ai.trace.incomplete, true)
  assert.equal(ai.trace.endReason, 'blocked')
  assert.equal(snap.state.runtimeFaults['emp-eula'].reason, '旧故障保留', 'non-completed turn must not clear existing fault')
  assert.equal(h.fake.behaviors.length, 0, 'no handoff turn may be queued')
  assert.equal(snap.state.usage.totals.runs, 1)
  // blocked without text -> no assistant reply, explicit incomplete notice, no handoff/fault clear.
  const realBefore = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).length
  snap = await runOne('blocked', 'blocked without text')
  assert.equal(snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).length, realBefore)
  assert.ok(snap.state.messages.some(m => m.type === 'system' && m.content.includes('未完成（被阻止') && m.content.includes('未清除故障')))
  assert.equal(h.fake.behaviors.length, 0)
  assert.equal(snap.state.runtimeFaults['emp-eula'].reason, '旧故障保留')
  assert.equal(snap.state.usage.totals.runs, 2)
  for (const [behavior, endKind] of [['max-tokens:@小满 长回复', 'max-tokens'], ['interrupted:@小满 被中断', 'interrupted'], ['no-end:@小满 缺少终态', 'missing']]) {
    snap = await runOne(behavior, '非完成回合 ' + endKind)
    ai = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
    assert.equal(ai.trace.incomplete, true, 'incomplete flag for ' + endKind)
    assert.equal(ai.trace.endReason, endKind)
    assert.match(ai.content, /未完成/)
    assert.equal(h.fake.behaviors.length, 0, 'no handoff for ' + endKind)
    assert.equal(snap.state.runtimeFaults['emp-eula'].reason, '旧故障保留')
  }
  // readEvents failure: no normal reply, fault set with explicit reason, no handoff.
  h.fake.readEventsFail = true
  snap = await runOne('text:@小满 读取失败回合', 'readEvents failure')
  h.fake.readEventsFail = false
  assert.match(snap.state.runtimeFaults['emp-eula'].reason, /读取本轮会话事件失败/)
  assert.ok(!snap.state.messages.some(m => m.type === 'assistant' && !m.demo && m.content.includes('读取失败回合')))
  assert.equal(h.fake.behaviors.length, 0)
  // A genuinely completed turn with final text clears the fault and may hand off.
  h.fake.behaviors.push('text:@小满 正常完成', 'text:小满接手完成')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '正常完成回合' })
  await waitIdle(orch, 4000)
  snap = await h.store.snapshot()
  assert.equal(snap.state.runtimeFaults['emp-eula'], undefined, 'completed turn clears fault')
  assert.equal(h.fake.behaviors.length, 0, 'completed turn handed off to writer')
  assert.ok(snap.state.messages.some(m => m.type === 'assistant' && !m.demo && m.senderId === 'emp-test-writer' && m.content.includes('小满接手完成')))
})

test('R15 cancelling a pending question while its initial notice is still writing produces no unhandled rejection', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '准备 R15' })
  await waitIdle(orch)
  const agent = h.fake.handles.values().next().value.agent
  const realCommand = h.store.command.bind(h.store)
  let releaseNotice = null
  const gate = new Promise(resolve => { releaseNotice = resolve })
  h.store.command = (name, payload) => {
    if (name === 'message.system.add' && payload && String(payload.content || '').includes('向你提问')) {
      return gate.then(() => realCommand(name, payload))
    }
    return realCommand(name, payload)
  }
  const unhandled = []
  const onUnhandled = reason => { unhandled.push(String(reason && reason.message || reason)) }
  process.on('unhandledRejection', onUnhandled)
  try {
    const req = { agent, questions: [{ id: 'q1', question: '马上停止？', options: [{ label: 'A' }] }], signal: new AbortController().signal }
    const p = orch.questionAnswerer(req, async () => ({ answers: [] }))
    // Attach the caller's rejection handler exactly as real tool code does, but only after pending entry exists.
    const claimed = assert.rejects(p, /已停止|已取消/)
    for (let i = 0; i < 200 && orch.pendingHitl.size === 0; i++) await new Promise(r => setTimeout(r, 5))
    assert.equal(orch.pendingHitl.size, 1)
    orch.cancel('room-general') // settle rejection while the initial system write is still behind the gate
    await new Promise(r => setTimeout(r, 20))
    releaseNotice()
    await claimed
    await new Promise(r => setTimeout(r, 20))
    assert.deepEqual(unhandled, [], 'no unhandledRejection during slow initial notice')
    assert.equal(orch.pendingHitl.size, 0)
    await h.store.snapshot()
  } finally {
    h.store.command = realCommand
    process.removeListener('unhandledRejection', onUnhandled)
  }
})

test('R16 trace viewing is read-only: resume failure does not create/rebind; success reads original session without caching', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('text:TRACE_RECORD_TEXT')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '轨迹测试问题' })
  await waitIdle(orch)
  const snap = await h.store.snapshot()
  const reply = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  const sid = reply.sessionId
  const bindingsFile = join(h.dataDir, 'agent-bindings.json')
  const bindingsBefore = readFileSync(bindingsFile, 'utf8')
  const orch2 = h.makeOrchestrator() // no live handles; loads binding
  const createdBefore = h.fake.created
  h.fake.resumeFail = true
  await assert.rejects(() => orch2.getSessionTrace(sid), err => err.code === 'session_resume_failed')
  assert.equal(h.fake.created, createdBefore, 'trace failure must not create a new session')
  assert.equal(orch2.handles.size, 0)
  assert.equal(readFileSync(bindingsFile, 'utf8'), bindingsBefore, 'bindings/cursor unchanged after resume failure')
  h.fake.resumeFail = false
  const resumedBefore = h.fake.resumed
  const trace = await orch2.getSessionTrace(sid)
  assert.equal(trace.sessionId, sid)
  assert.ok(trace.items.some(i => i.type === 'assistant' && i.text.includes('TRACE_RECORD_TEXT')))
  assert.ok(h.fake.resumed > resumedBefore)
  assert.equal(h.fake.created, createdBefore, 'read-only trace never creates a session')
  assert.equal(orch2.handles.size, 0, 'temporary trace handle is disposed, not cached')
  assert.equal(readFileSync(bindingsFile, 'utf8'), bindingsBefore, 'trace does not change bindings or cursors')
  // Unknown session still errors without creating/binding.
  await assert.rejects(() => orch2.getSessionTrace('no-such-session'), err => err.code === 'session_not_found')
  assert.equal(h.fake.created, createdBefore)
})

test('R17 cursor commits only after delivery; creation/followup failures can resend; fresh session does not inherit old cursor', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  await h.store.command('message.system.add', { roomId: 'room-general', content: 'DELIVERY_MARKER_BEFORE_FIRST_TURN', tone: 'info' })
  h.fake.createFail = true
  h.fake.behaviors.push('text:FIRST_ATTEMPT_SHOULD_NOT_DELIVER')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '首次投递' })
  await waitIdle(orch)
  let snap = await h.store.snapshot()
  assert.equal(h.fake.behaviors.length, 1, 'behavior not consumed when create fails')
  let bindingFile = join(h.dataDir, 'agent-bindings.json')
  assert.equal(readBindingsOf(h)['room-general:emp-eula'], undefined, 'failed creation did not commit a binding/cursor')
  // Retry creation succeeds -> prompt must still include the marker that was never delivered.
  h.fake.createFail = false
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '重试投递' })
  await waitIdle(orch)
  const firstSession = [...orch.handles.values()][0].sessionId
  const firstAgent = h.fake.handles.get(firstSession).agent
  assert.match(promptTextOf(firstAgent), /DELIVERY_MARKER_BEFORE_FIRST_TURN/)
  snap = await h.store.snapshot()
  const firstReply = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo).at(-1)
  assert.match(firstReply.content, /FIRST_ATTEMPT_SHOULD_NOT_DELIVER/)
  let binding = JSON.parse(readFileSync(bindingFile, 'utf8')).bindings['room-general:emp-eula']
  assert.ok(binding.cursorMessageId, 'cursor committed after delivery')
  const cursorAfterFirst = binding.cursorMessageId
  // A subsequent failed followup (same cached handle) must not advance the cursor.
  await h.store.command('message.system.add', { roomId: 'room-general', content: 'MARKER_BEFORE_FOLLOWUP_FAIL', tone: 'info' })
  h.fake.followupFail = true
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '发送失败的一轮' })
  await waitIdle(orch)
  binding = JSON.parse(readFileSync(bindingFile, 'utf8')).bindings['room-general:emp-eula']
  assert.equal(binding.cursorMessageId, cursorAfterFirst, 'followup throw must not commit a new cursor')
  h.fake.followupFail = false
  h.fake.behaviors.push('text:FOLLOWUP_RETRY_OK')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '重发成功' })
  await waitIdle(orch)
  assert.match(promptTextOf(firstAgent), /MARKER_BEFORE_FOLLOWUP_FAIL/)
  // Resume fails -> fresh session must not inherit old cursor and must see full room delta.
  await h.store.command('message.system.add', { roomId: 'room-general', content: 'MARKER_FOR_FRESH_SESSION', tone: 'info' })
  h.fake.resumeFail = true
  const orch2 = h.makeOrchestrator()
  h.fake.behaviors.push('text:FRESH_AFTER_RESUME_FAIL')
  const createdBefore = h.fake.created
  orch2.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '新会话重试' })
  await waitIdle(orch2)
  assert.equal(h.fake.created, createdBefore + 1)
  const newSid = [...orch2.handles.values()][0].sessionId
  assert.notEqual(newSid, firstSession)
  const newAgent = h.fake.handles.get(newSid).agent
  assert.match(promptTextOf(newAgent), /MARKER_FOR_FRESH_SESSION/, 'fresh session after failed resume gets full room delta, not old cursor')
  binding = JSON.parse(readFileSync(bindingFile, 'utf8')).bindings['room-general:emp-eula']
  assert.equal(binding.sessionId, newSid)
  assert.ok(binding.cursorMessageId && binding.cursorMessageId !== cursorAfterFirst)
})

test('Crew questions stay in the room: parallel employees produce in-room HITL cards, not native conversations', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  const ids = ['emp-eula', 'emp-test-arch', 'emp-test-writer']
  for (const id of ids) {
    h.fake.behaviors.push(`text:${id} 已就绪`)
    orch.enqueueTurn({ roomId: 'room-general', employeeId: id, userText: '一起开工' })
  }
  await waitIdle(orch)
  assert.equal(h.fake.created, 3)
  assert.equal(h.fake.attachCalls.length, 0, 'no employee session is attached to the native sidebar')
  const sessions = new Map()
  for (const rec of h.fake.handles.values()) {
    const tool = rec.registered.find(t => t.name === 'crew_ask_user')
    assert.ok(tool)
    // The handles map is keyed by session; resolve each employee from its binding.
    const entry = Object.entries(readBindingsOf(h)).find(([, b]) => b.sessionId === rec.sessionId)
    sessions.set(entry[0].split(':')[1], { rec, tool })
  }
  const asks = ids.map(id => {
    const { rec, tool } = sessions.get(id)
    return tool.execute({ questions: [{ question: `${id} 需要确认方案？`, options: [{ label: '确认' }, { label: '再等等' }] }] }, { agent: rec.agent })
  })
  let pending = []
  for (let i = 0; i < 300; i++) {
    pending = orch.pendingRequests().filter(p => p.kind === 'question')
    if (pending.length === 3) break
    await new Promise(r => setTimeout(r, 5))
  }
  assert.equal(pending.length, 3, 'three employees asking at once produce three in-room question cards')
  assert.deepEqual(pending.map(p => p.roomId), ['room-general', 'room-general', 'room-general'])
  assert.equal(new Set(pending.map(p => p.employeeId)).size, 3)
  assert.equal(h.fake.userQuestionRequests.length, 0, 'never routed to the native DSH question UI')
  assert.equal(h.fake.created, 3, 'asking a question does not open a native conversation/session')
  for (const p of pending) orch.answerHitl(p.id, { answers: [{ id: 'q1', selected: ['确认'] }] })
  const answers = await Promise.all(asks)
  for (const text of answers) assert.match(text, /"selected":\["确认"\]/)
  assert.equal(orch.pendingRequests().length, 0)
})

test('a later native turn in the same DSH session does not leak into the group chat reply', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('two-turns')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '只回复第一轮' })
  await waitIdle(orch)
  const snap = await h.store.snapshot()
  const replies = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo && m.senderId === 'emp-eula')
  assert.equal(replies.length, 1)
  assert.match(replies[0].content, /第一轮群聊回复/)
  assert.doesNotMatch(replies[0].content, /私聊后续回复/)
  assert.ok(!snap.state.messages.some(m => /私聊后续回复/.test(m.content || '')), 'second-turn text never appears in the room')
  assert.equal(replies[0].trace.usage.inputTokens, 10, 'only the Crew turn usage is recorded')
})

test('a first Crew turn with no text does not fall back to a later native follow-up turn', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('no-text-native-followup')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '首轮不输出文字' })
  await waitIdle(orch)
  const snap = await h.store.snapshot()
  const replies = snap.state.messages.filter(m => m.type === 'assistant' && !m.demo && m.senderId === 'emp-eula')
  assert.equal(replies.length, 1)
  assert.match(replies[0].content, /本轮没有生成可显示的文字回复/)
  assert.ok(!snap.state.messages.some(m => String(m.content || '').includes('原生人工后续回复')), 'later native human turn text must not leak into the room')
  assert.equal(replies[0].trace.usage.inputTokens, 0, 'usage from the native follow-up turn is not mixed into the Crew turn trace')
})

test('legacy attached Crew sessions are detached from native workspaces; user sessions are preserved', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('text:ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '准备会话' })
  await waitIdle(orch)
  const sid = [...orch.handles.values()][0].sessionId
  const workspaceLike = (id, title, ids) => ({
    id, title, sessionIds: ids.slice(),
    async detachSession(sessionId) {
      h.fake.detachCalls.push({ workspaceId: id, sessionId })
      this.sessionIds = this.sessionIds.filter(x => x !== sessionId)
    },
  })
  h.fake.workspaces = [
    workspaceLike('ws-user', '我的项目', ['user-session', sid]),
    workspaceLike('ws-crew', '测试群 · Crew 员工会话', [sid]),
  ]
  await orch.cleanupNativeSidebar()
  assert.ok(h.fake.detachCalls.some(c => c.workspaceId === 'ws-user' && c.sessionId === sid))
  assert.deepEqual(h.fake.workspaces.find(w => w.id === 'ws-user').sessionIds, ['user-session'], 'unrelated user sessions stay')
  assert.ok(h.fake.deletedWorkspaces.includes('ws-crew'), 'empty legacy Crew-only workspace registration removed')
  assert.deepEqual(h.fake.attachCalls, [])
})

test('cleanupNativeSidebar removes orphan Crew-only workspaces and sessions without any binding/handle reference', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  // No turns, no bindings and no handles: these are pure legacy orphans.
  const workspaceLike = (id, title, ids) => ({
    id, title, sessionIds: ids.slice(),
    async detachSession(sessionId) {
      h.fake.detachCalls.push({ workspaceId: id, sessionId })
      this.sessionIds = this.sessionIds.filter(x => x !== sessionId)
    },
  })
  h.fake.workspaces = [
    workspaceLike('ws-orphan-crew', '测试群 · Crew 员工会话', ['orphan-a', 'orphan-b']),
    workspaceLike('ws-empty-crew', '旧群 · Crew 员工会话', []),
    workspaceLike('ws-user', '我的项目', ['user-session']),
  ]
  await orch.cleanupNativeSidebar()
  assert.deepEqual(
    h.fake.detachCalls.filter(c => c.workspaceId === 'ws-orphan-crew').map(c => c.sessionId).sort(),
    ['orphan-a', 'orphan-b'],
    'every orphan session in a Crew-only workspace is detached',
  )
  assert.ok(h.fake.deletedWorkspaces.includes('ws-orphan-crew'), 'emptied orphan Crew workspace is deleted')
  assert.ok(h.fake.deletedWorkspaces.includes('ws-empty-crew'), 'fully orphaned empty Crew workspace is deleted')
  assert.deepEqual(h.fake.workspaces.find(w => w.id === 'ws-user').sessionIds, ['user-session'])
  assert.ok(!h.fake.deletedWorkspaces.includes('ws-user'), 'ordinary user workspace is never deleted')
  assert.deepEqual(h.fake.detachCalls.filter(c => c.workspaceId === 'ws-user'), [], 'ordinary user workspace session is untouched')
})

test('cleanupNativeSidebar keeps a Crew-only workspace when detaching one of its sessions fails', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  const crewWs = {
    id: 'ws-partial-crew', title: '测试群 · Crew 员工会话', sessionIds: ['orphan-a', 'orphan-b'],
    async detachSession(sessionId) {
      if (sessionId === 'orphan-b') throw new Error('模拟 detach 失败')
      h.fake.detachCalls.push({ workspaceId: this.id, sessionId })
      this.sessionIds = this.sessionIds.filter(x => x !== sessionId)
    },
  }
  h.fake.workspaces = [crewWs]
  await orch.cleanupNativeSidebar()
  assert.deepEqual(h.fake.detachCalls.map(c => c.sessionId), ['orphan-a'])
  assert.deepEqual(crewWs.sessionIds, ['orphan-b'], 'failed session stays recorded in the workspace')
  assert.ok(!h.fake.deletedWorkspaces.includes('ws-partial-crew'), 'workspace is not deleted while a Crew session remains')
})

test('host routes Crew approval and question waterfalls ahead of native UI answerers', () => {
  const source = readFileSync(new URL('../src/host/index.js', import.meta.url), 'utf8')
  assert.match(source, /ctx\.on\('approval\/request',[^\n]*\{ prepend: true \}\)/)
  assert.match(source, /ctx\.on\('user-questions\/request',[^\n]*\{ prepend: true \}\)/)
})

test('room stage summaries archive hidden project docs and roll DSH sessions with handoff while preserving archives', async () => {
  const h = makeHarness()
  const ws = join(h.dir, 'summary-workspace')
  mkdirSync(ws, { recursive: true })
  await h.pk.ensureInit(ws, { name: '群聊总结项目' })
  const originalGet = h.ctx.get
  let summaryCalls = 0
  h.ctx.get = name => name === 'llm' ? {
    async resolveModelInfo() { return { context: { contextWindow: 100 } } },
    async *stream() {
      summaryCalls += 1
      yield { type: 'text-delta', text: JSON.stringify({ title: '阶段总结标题', summary: '阶段总结正文原话', requirements: ['用户要求保留'], decisions: ['决定保留'], progress: ['完成一部分'], openItems: ['继续推进'], nextSteps: ['下一步'], risks: [] }) }
      yield { type: 'finish', reason: { kind: 'end' } }
    },
  } : originalGet(name)
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: ws, projectId: '', summaryEnabled: true, summaryIntervalRounds: 1, summaryModel: null, sessionTokenPercent: 50 } })

  const text1 = '@优菈 请开始第一项任务'
  const sent1 = await h.store.command('message.send', { roomId: 'room-general', text: text1, availabilityIds: ['emp-eula'] })
  h.fake.behaviors.push('ok')
  await orch.handleUserMessage('room-general', text1, sent1.result)
  await waitIdle(orch)
  await orch.waitForRoomMaintenance('room-general')
  let snap = await h.store.snapshot()
  let room = snap.state.rooms.find(r => r.id === 'room-general')
  assert.equal(room.humanRounds, 1, 'one human message + all resulting AI handoffs counts as one round')
  assert.equal(room.summaryAfterRound, 1)
  assert.equal(summaryCalls, 1)
  assert.ok(room.summaryLastPath && room.summaryLastPath.startsWith('summaries/'))
  const ov = await h.pk.overview(ws)
  assert.equal(ov.files.some(f => f.path.startsWith('summaries/')), false, 'archived summaries stay out of visible project files')
  assert.match((await h.pk.readFile(ws, room.summaryLastPath)).content, /用户要求保留/)
  const bindingBefore = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8')).bindings['room-general:emp-eula']
  assert.ok(bindingBefore.sessionId)
  assert.equal(summaryCalls, 1, 'periodic summary alone does not rotate sessions')

  // Lower the per-employee threshold to force a rollover on the next round.
  await h.store.command('room.update', { roomId: 'room-general', patch: { summaryIntervalRounds: 100, sessionTokenPercent: 10 } })
  const text2 = '@优菈 继续第二项任务'
  const sent2 = await h.store.command('message.send', { roomId: 'room-general', text: text2, availabilityIds: ['emp-eula'] })
  h.fake.behaviors.push('ok')
  await orch.handleUserMessage('room-general', text2, sent2.result)
  await waitIdle(orch)
  await orch.waitForRoomMaintenance('room-general')
  const bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
  const rotated = bindings.bindings['room-general:emp-eula']
  assert.equal(rotated.sessionId, undefined, 'rotated binding has no active session until the next turn')
  assert.ok(rotated.handoffSummaryPath, 'rotation keeps a handoff summary path')
  assert.ok(Array.isArray(bindings.archives) && bindings.archives.some(a => a.sessionId === bindingBefore.sessionId && a.employeeId === 'emp-eula'), 'old DSH session is kept in archives')

  // Keep the normal threshold for the following turn so it does not immediately
  // rotate the freshly created session again.
  await h.store.command('room.update', { roomId: 'room-general', patch: { sessionTokenPercent: 50, summaryEnabled: false } })
  const text3 = '@优菈 请继续第三阶段的收尾工作'
  const sent3 = await h.store.command('message.send', { roomId: 'room-general', text: text3, availabilityIds: ['emp-eula'] })
  h.fake.behaviors.push('ok')
  await orch.handleUserMessage('room-general', text3, sent3.result)
  await waitIdle(orch)
  await orch.waitForRoomMaintenance('room-general')
  const newBinding = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8')).bindings['room-general:emp-eula']
  assert.ok(newBinding.sessionId && newBinding.sessionId !== bindingBefore.sessionId, 'next turn uses a fresh DSH session')
  assert.equal(newBinding.handoffSummaryPath, null, 'handoff injection is consumed once')
  const newSessionEvents = h.fake.logs.get(newBinding.sessionId) || []
  const firstUserEvent = newSessionEvents.find(ev => ev.type === 'user/message')
  assert.ok(firstUserEvent, 'fresh session received a prompt')
  const promptText = JSON.stringify(firstUserEvent.data)
  assert.match(promptText, /上一阶段交接摘要/)
  assert.match(promptText, /阶段总结标题/)
  snap = await h.store.snapshot()
  room = snap.state.rooms.find(r => r.id === 'room-general')
  assert.ok(room.summaryAfterRound >= 2, 'rollover summary records the covered rounds')
})

test('unmentioned "开始新任务" still summarizes and rotates members; reset fences an in-flight summary', async () => {
  const h = makeHarness()
  const ws = join(h.dir, 'new-task-workspace')
  mkdirSync(ws, { recursive: true })
  await h.pk.ensureInit(ws, { name: '新任务项目' })
  const originalGet = h.ctx.get
  let summaryCalls = 0
  h.ctx.get = name => name === 'llm' ? {
    async resolveModelInfo() { return { context: { contextWindow: 100000 } } },
    async *stream() {
      summaryCalls += 1
      yield { type: 'text-delta', text: JSON.stringify({ title: '新任务阶段', summary: '新任务阶段总结', requirements: [], decisions: [], progress: [], openItems: [], nextSteps: [], risks: [] }) }
      yield { type: 'finish', reason: { kind: 'end' } }
    },
  } : originalGet(name)
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: ws, projectId: '', summaryEnabled: true, summaryIntervalRounds: 100, summaryModel: null, sessionTokenPercent: 50 } })
  const sent = await h.store.command('message.send', { roomId: 'room-general', text: '开始新任务', availabilityIds: ['emp-eula'] })
  assert.deepEqual(sent.result.targets, [], 'the fixture message mentions nobody')
  await orch.handleUserMessage('room-general', '开始新任务', sent.result)
  await waitIdle(orch)
  await orch.waitForRoomMaintenance('room-general')
  let snap = await h.store.snapshot()
  let room = snap.state.rooms.find(r => r.id === 'room-general')
  assert.equal(summaryCalls, 1)
  assert.equal(room.summaryAfterRound, room.humanRounds)
  assert.ok(room.summaryLastPath && room.summaryLastPath.startsWith('summaries/'))
  let bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
  for (const m of room.members) assert.ok(bindings.bindings[`room-general:${m.employeeId}`].handoffSummaryPath, 'all members receive handoff binding without an @ mention')

  // Reset while a summary model stream is in flight: the old job must not mark
  // the round summarized, rotate, or write archive after reset.
  const h2 = makeHarness()
  const ws2 = join(h2.dir, 'race-workspace')
  mkdirSync(ws2, { recursive: true })
  await h2.pk.ensureInit(ws2, { name: '竞态项目' })
  const orig2 = h2.ctx.get
  let releaseStream
  let startedResolve
  const started = new Promise(res => { startedResolve = res })
  const gate = new Promise(res => { releaseStream = res })
  h2.ctx.get = name => name === 'llm' ? {
    async resolveModelInfo() { return { context: { contextWindow: 100000 } } },
    async *stream() {
      startedResolve()
      await gate
      yield { type: 'text-delta', text: JSON.stringify({ title: '旧任务总结', summary: '旧任务', requirements: [], decisions: [], progress: [], openItems: [], nextSteps: [], risks: [] }) }
      yield { type: 'finish', reason: { kind: 'end' } }
    },
  } : orig2(name)
  const orch2 = h2.makeOrchestrator()
  await h2.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: ws2, projectId: '', summaryEnabled: true, summaryIntervalRounds: 1, summaryModel: null, sessionTokenPercent: 50 } })
  const sent2 = await h2.store.command('message.send', { roomId: 'room-general', text: '开始新任务', availabilityIds: ['emp-eula'] })
  await orch2.handleUserMessage('room-general', '开始新任务', sent2.result)
  await started
  orch2.resetForNewState()
  releaseStream()
  await new Promise(r => setTimeout(r, 40))
  await orch2.waitForRoomMaintenance('room-general')
  const snap2 = await h2.store.snapshot()
  const room2 = snap2.state.rooms.find(r => r.id === 'room-general')
  assert.equal(Number(room2.summaryAfterRound) || 0, 0, 'reset invalidated the in-flight summary before it could commit')
  assert.ok(!room2.summaryLastPath)
  assert.equal(orch2.roomMaintenance.size, 0)
  assert.equal(orch2.summaryFailureNotified.size, 0)
  let hasSummary = false
  try { hasSummary = (await h2.pk.overview(ws2)).files.some(f => f.path.startsWith('summaries/')) } catch { hasSummary = false }
  assert.equal(hasSummary, false)
})

test('reset during a delayed summary file write removes the orphan archive; reset during a failed stream suppresses stale failure messages', async () => {
  const h = makeHarness()
  const ws = join(h.dir, 'delayed-write-workspace')
  mkdirSync(ws, { recursive: true })
  await h.pk.ensureInit(ws, { name: '延迟写入项目' })
  const origGet = h.ctx.get
  h.ctx.get = name => name === 'llm' ? {
    async resolveModelInfo() { return { context: { contextWindow: 100000 } } },
    async *stream() {
      yield { type: 'text-delta', text: JSON.stringify({ title: '延迟写入', summary: '即将写入但会被重置', requirements: [], decisions: [], progress: [], openItems: [], nextSteps: [], risks: [] }) }
      yield { type: 'finish', reason: { kind: 'end' } }
    },
  } : origGet(name)
  let releaseWrite
  let markWriteStarted
  const writeStarted = new Promise(resolve => { markWriteStarted = resolve })
  const gate = new Promise(resolve => { releaseWrite = resolve })
  const originalWrite = h.pk.writeGroupSummary.bind(h.pk)
  let writeCalls = 0
  h.pk.writeGroupSummary = async (...args) => {
    writeCalls += 1
    markWriteStarted()
    await gate
    return originalWrite(...args)
  }
  let markCleanup
  const cleanupDone = new Promise(resolve => { markCleanup = resolve })
  let cleanupCalls = 0
  const originalRemove = h.pk.removeGroupSummary.bind(h.pk)
  h.pk.removeGroupSummary = async (...args) => {
    const out = await originalRemove(...args)
    cleanupCalls += 1
    markCleanup()
    return out
  }
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: ws, projectId: '', summaryEnabled: true, summaryIntervalRounds: 1, summaryModel: null, sessionTokenPercent: 50 } })
  const sent = await h.store.command('message.send', { roomId: 'room-general', text: '开始新任务', availabilityIds: ['emp-eula'] })
  await orch.handleUserMessage('room-general', '开始新任务', sent.result)
  await writeStarted
  assert.equal(writeCalls, 1)
  orch.resetForNewState()
  releaseWrite()
  await Promise.race([cleanupDone, new Promise(resolve => setTimeout(resolve, 5000))])
  assert.equal(cleanupCalls, 1, 'the archive created after reset is removed through the safe cleanup API')
  assert.deepEqual(readdirSync(join(ws, '.project', 'summaries')), [], 'no orphan summary file remains after reset')
  const snap = await h.store.snapshot()
  assert.equal(Number(snap.state.rooms.find(r => r.id === 'room-general').summaryAfterRound) || 0, 0)

  const h2 = makeHarness()
  const ws2 = join(h2.dir, 'failure-race-workspace')
  mkdirSync(ws2, { recursive: true })
  await h2.pk.ensureInit(ws2, { name: '失败竞态项目' })
  const orig2 = h2.ctx.get
  let releaseError
  let markStreamStarted
  const streamStarted = new Promise(resolve => { markStreamStarted = resolve })
  const errorGate = new Promise(resolve => { releaseError = resolve })
  h2.ctx.get = name => name === 'llm' ? {
    async resolveModelInfo() { return { context: { contextWindow: 100000 } } },
    async *stream() {
      markStreamStarted()
      await errorGate
      throw new Error('late summary failure after reset')
    },
  } : orig2(name)
  const orch2 = h2.makeOrchestrator()
  await h2.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: ws2, projectId: '', summaryEnabled: true, summaryIntervalRounds: 1, summaryModel: null, sessionTokenPercent: 50 } })
  const sent2 = await h2.store.command('message.send', { roomId: 'room-general', text: '开始新任务', availabilityIds: ['emp-eula'] })
  await orch2.handleUserMessage('room-general', '开始新任务', sent2.result)
  await streamStarted
  orch2.resetForNewState()
  releaseError()
  await new Promise(resolve => setTimeout(resolve, 250))
  const snap2 = await h2.store.snapshot()
  assert.equal(snap2.state.messages.some(m => String(m.content || '').includes('群聊自动总结失败')), false, 'a stale failure must not add a system message after reset')
  assert.equal(orch2.summaryFailureNotified.size, 0)
  assert.equal(Number(snap2.state.rooms.find(r => r.id === 'room-general').summaryAfterRound) || 0, 0)
})

test('a failed room.summaryDone commit with an active maintenance token removes the just-written archive and reports failure', async () => {
  const h = makeHarness()
  const ws = join(h.dir, 'commit-failure-workspace')
  mkdirSync(ws, { recursive: true })
  await h.pk.ensureInit(ws, { name: '提交失败项目' })
  const origGet = h.ctx.get
  h.ctx.get = name => name === 'llm' ? {
    async resolveModelInfo() { return { context: { contextWindow: 100000 } } },
    async *stream() {
      yield { type: 'text-delta', text: JSON.stringify({ title: '不会登记的总结', summary: '提交失败后应清理', requirements: [], decisions: [], progress: [], openItems: [], nextSteps: [], risks: [] }) }
      yield { type: 'finish', reason: { kind: 'end' } }
    },
  } : origGet(name)
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: ws, projectId: '', summaryEnabled: true, summaryIntervalRounds: 1, summaryModel: null, sessionTokenPercent: 50 } })
  const originalCommand = h.store.command.bind(h.store)
  let commitAttempts = 0
  h.store.command = async (name, payload, options) => {
    if (name === 'room.summaryDone') {
      commitAttempts += 1
      throw new Error('simulated summaryDone commit failure')
    }
    return originalCommand(name, payload, options)
  }
  const sent = await h.store.command('message.send', { roomId: 'room-general', text: '开始新任务', availabilityIds: ['emp-eula'] })
  await orch.handleUserMessage('room-general', '开始新任务', sent.result)
  await orch.waitForRoomMaintenance('room-general')
  assert.equal(commitAttempts, 1)
  assert.deepEqual(readdirSync(join(ws, '.project', 'summaries')), [], 'failed summaryDone must not leave an orphan archive even while the maintenance token is active')
  const snap = await h.store.snapshot()
  const room = snap.state.rooms.find(r => r.id === 'room-general')
  assert.ok(!room.summaryLastPath)
  assert.equal(Number(room.summaryAfterRound) || 0, 0)
  assert.equal(snap.state.messages.some(m => String(m.content || '').includes('群聊自动总结失败')), true, 'the active failure is still reported in the room')
})

test('context overflow auto-rescues an employee to a fresh session with bounded handoff and one retry', async () => {
  const h = makeHarness()
  const ws = join(h.dir, 'overflow-rescue-workspace')
  mkdirSync(ws, { recursive: true })
  await h.pk.ensureInit(ws, { name: '上下文救援项目' })
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: ws, projectId: '', summaryEnabled: true, summaryIntervalRounds: 100, sessionTokenPercent: 50 } })
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('error:400 {"code":"context_length_exceeded","message":"prompt is too long: your prompt exceeds the model\'s context window"}', 'ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '请清理并继续当前任务' })
  await waitIdle(orch)
  const snap = await h.store.snapshot()
  const systemNotices = snap.state.messages.filter(m => m.type === 'system').map(m => m.content).join('\n')
  assert.match(systemNotices, /上下文超限，已换新会话/)
  assert.match(systemNotices, /将自动在新会话重试当前任务/)
  assert.ok(snap.state.messages.some(m => m.type === 'assistant' && String(m.content || '').includes('假回复：ok')), 'the fresh session completes the retried turn')
  assert.equal(snap.state.runtimeFaults && snap.state.runtimeFaults['emp-eula'], undefined, 'rescue clears the old overflow fault')
  const bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
  const binding = bindings.bindings['room-general:emp-eula']
  const archived = (bindings.archives || []).find(a => a.employeeId === 'emp-eula' && a.reason === 'context_overflow')
  assert.ok(archived && archived.sessionId, 'the overfull DSH session is archived')
  assert.ok(binding.sessionId && binding.sessionId !== archived.sessionId, 'the retried turn uses a brand-new DSH session')
  const handoffFiles = readdirSync(join(ws, '.project', 'summaries'))
  assert.ok(handoffFiles.some(f => f.startsWith('rescue-')), 'a rescue handoff was written inside the project summaries folder')
  const promptText = JSON.stringify((h.fake.logs.get(binding.sessionId) || []).find(ev => ev.type === 'user/message'))
  assert.match(promptText, /会话救援交接/, 'the new session receives the bounded rescue handoff')
  assert.match(promptText, /当前任务卡/, 'the handoff includes project/system anchors')
})

test('manual session rescue rotates a healthy or stuck employee, archives the old session, and the next turn uses a fresh session', async () => {
  const h = makeHarness()
  const ws = join(h.dir, 'manual-rescue-workspace')
  mkdirSync(ws, { recursive: true })
  await h.pk.ensureInit(ws, { name: '手动救援项目' })
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: ws, projectId: '', summaryEnabled: false, summaryIntervalRounds: 100, sessionTokenPercent: 50 } })
  const orch = h.makeOrchestrator()
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '先做一轮' })
  await waitIdle(orch)
  const before = (await h.store.snapshot()).state
  const oldBindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
  const oldBinding = oldBindings.bindings['room-general:emp-eula']
  assert.ok(oldBinding.sessionId)
  const result = await orch.rescueEmployeeSession('room-general', 'emp-eula')
  assert.equal(result.ok, true)
  assert.equal(result.archivedSessionId, oldBinding.sessionId)
  let bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
  let binding = bindings.bindings['room-general:emp-eula']
  assert.equal(binding.sessionId, undefined, 'rescue removes the old active session')
  assert.ok(binding.handoffSummaryPath, 'manual rescue produces a handoff')
  assert.ok(bindings.archives.some(a => a.sessionId === oldBinding.sessionId && a.reason === 'manual'))
  const after = await h.store.snapshot()
  assert.ok(after.state.messages.some(m => m.type === 'system' && String(m.content || '').includes('换新 DSH 会话')))
  assert.equal(after.state.runtimeFaults && after.state.runtimeFaults['emp-eula'], undefined)
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '换新后继续' })
  await waitIdle(orch)
  bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
  binding = bindings.bindings['room-general:emp-eula']
  assert.ok(binding.sessionId && binding.sessionId !== oldBinding.sessionId, 'the next turn creates a fresh session')
  assert.equal(binding.handoffSummaryPath, null, 'the handoff is consumed by the first fresh-session turn')
  assert.equal(before.employees.find(e => e.id === 'emp-eula').name, '优菈')
})

test('summary commit compensation preserves an archive when state verification fails, then verifies and cleans it later', async () => {
  const h = makeHarness()
  const ws = join(h.dir, 'uncertain-state-workspace')
  mkdirSync(ws, { recursive: true })
  await h.pk.ensureInit(ws, { name: '状态未知补偿项目' })
  const origGet = h.ctx.get
  h.ctx.get = name => name === 'llm' ? {
    async resolveModelInfo() { return { context: { contextWindow: 100000 } } },
    async *stream() {
      yield { type: 'text-delta', text: JSON.stringify({ title: '状态未知总结', summary: '尚未确认是否已登记', requirements: [], decisions: [], progress: [], openItems: [], nextSteps: [], risks: [] }) }
      yield { type: 'finish', reason: { kind: 'end' } }
    },
  } : origGet(name)
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: ws, projectId: '', summaryEnabled: true, summaryIntervalRounds: 1, summaryModel: null, sessionTokenPercent: 50 } })
  const originalSnapshot = h.store.snapshot.bind(h.store)
  let snapshotUnavailable = false
  h.store.snapshot = async (...args) => {
    if (snapshotUnavailable) throw new Error('simulated snapshot IO failure')
    return originalSnapshot(...args)
  }
  const originalCommand = h.store.command.bind(h.store)
  h.store.command = async (name, payload, options) => {
    if (name === 'room.summaryDone') {
      snapshotUnavailable = true
      throw new Error('simulated summaryDone commit failure')
    }
    return originalCommand(name, payload, options)
  }
  const sent = await h.store.command('message.send', { roomId: 'room-general', text: '开始新任务', availabilityIds: ['emp-eula'] })
  await orch.handleUserMessage('room-general', '开始新任务', sent.result)
  await orch.waitForRoomMaintenance('room-general')
  let bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
  const queued = (bindings.summaryCleanup || []).find(e => e.roomId === 'room-general')
  assert.ok(queued && queued.verify === true, 'unknown registration state queues a verify-before-delete entry')
  assert.equal(readdirSync(join(ws, '.project', 'summaries')).length, 1, 'the archive is preserved while its registration is unknown')

  snapshotUnavailable = false
  let cleaned = false
  for (let i = 0; i < 50; i++) {
    await new Promise(resolve => setTimeout(resolve, 100))
    bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
    if (!(bindings.summaryCleanup || []).length) { cleaned = true; break }
  }
  assert.equal(cleaned, true, 'delayed verification retries and clears the cleanup queue')
  assert.deepEqual(readdirSync(join(ws, '.project', 'summaries')), [], 'the unregistered archive is deleted only after state can be verified')
})

test('failed orphan-summary deletion is persisted in the cleanup queue and retried successfully', async () => {
  const h = makeHarness()
  const ws = join(h.dir, 'cleanup-retry-workspace')
  mkdirSync(ws, { recursive: true })
  await h.pk.ensureInit(ws, { name: '删除重试项目' })
  const origGet = h.ctx.get
  h.ctx.get = name => name === 'llm' ? {
    async resolveModelInfo() { return { context: { contextWindow: 100000 } } },
    async *stream() {
      yield { type: 'text-delta', text: JSON.stringify({ title: '删除重试总结', summary: '删除失败后重试', requirements: [], decisions: [], progress: [], openItems: [], nextSteps: [], risks: [] }) }
      yield { type: 'finish', reason: { kind: 'end' } }
    },
  } : origGet(name)
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: ws, projectId: '', summaryEnabled: true, summaryIntervalRounds: 1, summaryModel: null, sessionTokenPercent: 50 } })
  const originalCommand = h.store.command.bind(h.store)
  h.store.command = async (name, payload, options) => {
    if (name === 'room.summaryDone') throw new Error('simulated summaryDone commit failure')
    return originalCommand(name, payload, options)
  }
  const originalRemove = h.pk.removeGroupSummary.bind(h.pk)
  let removeAttempts = 0
  h.pk.removeGroupSummary = async (...args) => {
    removeAttempts += 1
    if (removeAttempts === 1) throw new Error('simulated remove failure')
    return originalRemove(...args)
  }
  const sent = await h.store.command('message.send', { roomId: 'room-general', text: '开始新任务', availabilityIds: ['emp-eula'] })
  await orch.handleUserMessage('room-general', '开始新任务', sent.result)
  await orch.waitForRoomMaintenance('room-general')
  let bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
  const queued = (bindings.summaryCleanup || []).find(e => e.roomId === 'room-general')
  assert.ok(queued && queued.verify === false, 'a failed deletion is queued after registration has been confirmed absent')
  assert.equal(readdirSync(join(ws, '.project', 'summaries')).length, 1)
  let cleaned = false
  for (let i = 0; i < 50; i++) {
    await new Promise(resolve => setTimeout(resolve, 100))
    bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
    if (!(bindings.summaryCleanup || []).length) { cleaned = true; break }
  }
  assert.equal(cleaned, true)
  assert.ok(removeAttempts >= 2, 'the pending cleanup retries deletion')
  assert.deepEqual(readdirSync(join(ws, '.project', 'summaries')), [])
})

test('pending summary cleanup matches both workspace and relative path, not path alone across workspaces', async () => {
  const h = makeHarness()
  const wsA = join(h.dir, 'cleanup-workspace-a')
  const wsB = join(h.dir, 'cleanup-workspace-b')
  mkdirSync(wsA, { recursive: true })
  mkdirSync(wsB, { recursive: true })
  await h.pk.ensureInit(wsA, { name: '清理工作区 A' })
  await h.pk.ensureInit(wsB, { name: '清理工作区 B' })
  await h.store.command('room.update', { roomId: 'room-general', patch: { workspacePath: wsB, projectId: '', summaryEnabled: false, summaryIntervalRounds: 100, sessionTokenPercent: 50 } })
  await h.store.command('message.send', { roomId: 'room-general', text: '记录一条消息', availabilityIds: [] })
  await h.store.command('room.roundDone', { roomId: 'room-general' })
  const snap = await h.store.snapshot()
  const userMessage = snap.state.messages.filter(m => m.roomId === 'room-general' && m.type === 'user').at(-1)
  await h.store.command('room.summaryDone', { roomId: 'room-general', round: 1, messageId: userMessage.id, path: 'summaries/shared.md', title: 'B 项目同名摘要' })
  await h.pk.writeGroupSummary(wsA, { filename: 'shared.md', content: '# A 工作区待清理的孤儿摘要' })
  const bindingsFile = join(h.dataDir, 'agent-bindings.json')
  const bindings = existsSync(bindingsFile) ? JSON.parse(readFileSync(bindingsFile, 'utf8')) : { version: 1, bindings: {}, archives: [] }
  bindings.summaryCleanup = [{ workspacePath: wsA, path: 'summaries/shared.md', roomId: 'room-general', verify: true, attempts: 0, createdAt: Date.now() }]
  writeFileSync(bindingsFile, JSON.stringify(bindings, null, 2))
  const orch = h.makeOrchestrator()
  const fileA = join(wsA, '.project', 'summaries', 'shared.md')
  let cleaned = false
  for (let i = 0; i < 50; i++) {
    await new Promise(resolve => setTimeout(resolve, 100))
    const current = JSON.parse(readFileSync(bindingsFile, 'utf8'))
    if (!(current.summaryCleanup || []).length) { cleaned = true; break }
  }
  orch.disposeAll()
  assert.equal(cleaned, true)
  assert.equal(existsSync(fileA), false, 'B workspace registering the same relative path must not protect A workspace orphan file')
  const after = await h.store.snapshot()
  const room = after.state.rooms.find(r => r.id === 'room-general')
  assert.equal(room.summaryLastPath, 'summaries/shared.md', 'B workspace registration remains intact')
})

test('custom danger-full-access sandbox with approval ask still requires Crew HITL approval, while approval never is recognized as full access', async () => {
  const h = makeHarness()
  h.fake.permissionPresetSpecs['custom-danger-ask'] = { sandbox: 'danger-full-access', approval: 'ask' }
  h.fake.permissionPresetSpecs['custom-danger-never'] = { sandbox: 'danger-full-access', approval: 'never' }
  const orch = h.makeOrchestrator()
  await h.store.command('room.update', { roomId: 'room-general', patch: { permissionPreset: 'custom-danger-ask' } })
  h.fake.approvalOutcome = 'allowed-once'
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '自定义危险沙箱' })
  await waitIdle(orch)
  let rec = h.fake.lastAgentCtx
  let tools = new Map(rec.registered.map(t => [t.name, t]))
  let before = h.fake.approvalRequests.length
  const created = await tools.get('crew_task_create').execute({ title: '自定义危险沙箱需要审批' }, { agent: rec.agent })
  assert.match(created, /已创建任务卡/)
  assert.equal(h.fake.approvalRequests.length, before + 1, 'danger sandbox with approval ask must still request HITL approval')
  h.fake.approvalOutcome = 'rejected'
  await assert.rejects(() => tools.get('crew_task_create').execute({ title: '不应创建' }, { agent: rec.agent }), /权限请求未通过/)

  await h.store.command('room.update', { roomId: 'room-general', patch: { permissionPreset: 'custom-danger-never' } })
  h.fake.approvalOutcome = 'rejected'
  h.fake.behaviors.push('ok')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '自定义全权限' })
  await waitIdle(orch)
  rec = h.fake.lastAgentCtx
  tools = new Map(rec.registered.map(t => [t.name, t]))
  before = h.fake.approvalRequests.length
  const direct = await tools.get('crew_task_create').execute({ title: '自定义全权限直接写入' }, { agent: rec.agent })
  assert.match(direct, /已创建任务卡/)
  assert.equal(h.fake.approvalRequests.length, before, 'same danger sandbox with approval never skips Crew approval')
})

test('status removal failure keeps the status row for retry and removes it after the store recovers', async () => {
  const h = makeHarness()
  const orch = h.makeOrchestrator()
  const originalCommand = h.store.command.bind(h.store)
  let failOnce = true
  h.store.command = async (name, payload, options) => {
    if (name === 'message.status.remove' && failOnce) {
      failOnce = false
      throw new Error('simulated status remove failure')
    }
    return originalCommand(name, payload, options)
  }
  h.fake.behaviors.push('fail')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '触发状态清理失败' })
  await waitIdle(orch)
  let snap = await h.store.snapshot()
  assert.ok(snap.state.messages.some(m => m.type === 'status' && m.senderId === 'emp-eula'), 'a failed removal must not drop the only status id')
  assert.equal(orch.statusRemoveRetries.size, 1)
  let removed = false
  for (let i = 0; i < 50; i++) {
    await new Promise(resolve => setTimeout(resolve, 100))
    snap = await h.store.snapshot()
    if (!snap.state.messages.some(m => m.type === 'status' && m.senderId === 'emp-eula')) { removed = true; break }
  }
  assert.equal(removed, true, 'the retained status row is removed by the retry timer')
  assert.equal(orch.statusRemoveRetries.size, 0)
})

test('exhausted status-removal retries are persisted and cleaned by a new orchestrator', async () => {
  const h = makeHarness()
  let orch = h.makeOrchestrator()
  const originalCommand = h.store.command.bind(h.store)
  let remainingFailures = 6
  h.store.command = async (name, payload, options) => {
    if (name === 'message.status.remove' && remainingFailures > 0) {
      remainingFailures -= 1
      throw new Error('simulated persistent status remove failure')
    }
    return originalCommand(name, payload, options)
  }
  h.fake.behaviors.push('fail')
  orch.enqueueTurn({ roomId: 'room-general', employeeId: 'emp-eula', userText: '触发状态清理持续失败' })
  await waitIdle(orch)
  let exhausted = false
  for (let i = 0; i < 80; i++) {
    if ([...orch.statusRemoveRetries.values()].some(p => p.attempts >= 5 && !p.timer)) { exhausted = true; break }
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.equal(exhausted, true, 'retry budget exhaustion leaves a persistent marker instead of silently dropping it')
  const snap = await h.store.snapshot()
  const status = snap.state.messages.find(m => m.type === 'status' && m.senderId === 'emp-eula')
  assert.ok(status, 'the status row is still retained while cleanup is exhausted')
  let bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
  assert.ok(Array.isArray(bindings.statusCleanup) && bindings.statusCleanup.includes(status.id), 'status cleanup id is persisted in agent-bindings.json')
  remainingFailures = 0
  orch.disposeAll()
  orch = h.makeOrchestrator()
  let cleaned = false
  for (let i = 0; i < 80; i++) {
    await new Promise(resolve => setTimeout(resolve, 50))
    const current = await h.store.snapshot()
    bindings = JSON.parse(readFileSync(join(h.dataDir, 'agent-bindings.json'), 'utf8'))
    if (!current.state.messages.some(m => m.type === 'status' && m.id === status.id) && !(bindings.statusCleanup || []).includes(status.id)) {
      cleaned = true
      break
    }
  }
  assert.equal(cleaned, true, 'a fresh orchestrator restores the persisted status cleanup and removes the row')
  orch.disposeAll()
})
