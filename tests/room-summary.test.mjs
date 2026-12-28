import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { applyCommand, cleanSummaryModel } from '../src/host/domain.js'
import { createTestSeedState } from './support/test-seed.mjs'
import { ProjectKnowledge } from '../src/host/project.js'
import { PROJECT_TEMPLATE_VERSION, PROJECT_README_TEMPLATE } from '../src/host/project-templates.js'
import { buildRoomSummaryPrompt, generateRoomSummary, isNewTaskMessage, parseRoomSummary, renderRoomSummary, resolveRoomSummaryModel, summaryMessageStart } from '../src/host/room-summary-ai.js'
import { CrewStore } from '../src/host/store.js'
import { createApiHandler } from '../src/host/index.js'

test('room summary AI defines task phrases, strict JSON parsing, rendered archive sections, default and pinned model resolution', async () => {
  for (const text of ['开始新任务：实现导出', '新的任务，请整理数据', '我们进入新阶段吧', '新任务']) assert.equal(isNewTaskMessage(text), true, text)
  for (const text of ['继续上一项工作', '这个功能先不要改', '把旧任务收个尾']) assert.equal(isNewTaskMessage(text), false, text)
  const raw = { title: '导出功能实现', summary: '完成了导出任务', requirements: ['用户：导出必须保留原话'], decisions: ['使用 CSV'], progress: ['已接好接口'], openItems: ['补测试'], nextSteps: ['提交测试'], risks: ['编码'] }
  assert.deepEqual(parseRoomSummary(JSON.stringify(raw)), raw)
  assert.equal(parseRoomSummary('{}'), null)
  assert.equal(parseRoomSummary('not json'), null)
  const rendered = renderRoomSummary(raw, { roomId: 'room-1', roomName: '研发群', rounds: '1–20', createdAt: '2026-12-28T00:00:00.000Z', model: 'p/m' })
  assert.match(rendered, /# 导出功能实现/)
  for (const s of ['用户：导出必须保留原话', '使用 CSV', '已接好接口', '补测试', '提交测试', '编码']) assert.ok(rendered.includes(s), s)

  const streams = []
  const ctx = {
    get(name) {
      if (name === 'modelController') return { catalog: async () => ({ groups: [{ id: 'p', name: 'Provider', models: [{ id: 'm', name: 'Default', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } }] }], default: { provider: 'p', model: 'm', reasoningEffort: 'high' } }) }
      if (name === 'llm') return {
        resolveModelInfo: async (provider, model) => { assert.equal(provider, 'p'); assert.equal(model, 'm'); return { context: { contextWindow: 100000 } } },
        async *stream(options) { streams.push(options); yield { type: 'text-delta', text: JSON.stringify(raw) }; yield { type: 'finish', reason: { kind: 'end' } } },
      }
      return null
    },
  }
  const def = await generateRoomSummary({ ctx, room: { name: '群', topic: '主题' }, messages: [{ id: 'm1', type: 'user', content: '需求原话' }], rounds: '1–2' })
  assert.equal(def.section.title, '导出功能实现')
  assert.equal(streams.at(-1).provider, 'p')
  assert.equal(streams.at(-1).model, 'm')
  assert.equal(streams.at(-1).reasoningEffort, 'high', 'default model reasoning effort is passed through')
  const pinned = await resolveRoomSummaryModel(ctx, { summaryModel: { provider: 'p', model: 'm' } })
  assert.equal(pinned.label, 'p / m')
  const pinnedHigh = await resolveRoomSummaryModel(ctx, { summaryModel: { provider: 'p', model: 'm', reasoningEffort: 'high' } })
  assert.equal(pinnedHigh.selection.reasoningEffort, 'high')
  const pinnedRun = await generateRoomSummary({ ctx, room: { name: '群', summaryModel: { provider: 'p', model: 'm', reasoningEffort: 'high' } }, messages: [{ id: 'm1', type: 'user', content: 'x' }] })
  assert.equal(pinnedRun.section.title, '导出功能实现')
  assert.equal(streams.at(-1).reasoningEffort, 'high', 'pinned reasoning effort is passed through')
  await assert.rejects(() => resolveRoomSummaryModel(ctx, { summaryModel: { provider: 'p', model: 'm', reasoningEffort: 'max' } }), err => err.code === 'summary_model_unavailable')
  await assert.rejects(() => resolveRoomSummaryModel(ctx, { summaryModel: { provider: 'missing', model: 'x' } }), err => err.code === 'summary_model_unavailable')
  await assert.rejects(() => resolveRoomSummaryModel(ctx, { summaryModel: { provider: 'p', model: 'unknown-model' } }), err => err.code === 'summary_model_unavailable')
  // A lost summary cursor must not replay the whole history: only a bounded
  // recent window is summarized with an explicit missing-cursor marker.
  const msgs = Array.from({ length: 100 }, (_, i) => ({ id: `m${i}` }))
  assert.deepEqual(summaryMessageStart(msgs, 'm50'), { start: 51, cursorFound: true })
  assert.deepEqual(summaryMessageStart(msgs, 'gone'), { start: 60, cursorFound: false })
  assert.deepEqual(summaryMessageStart(msgs, ''), { start: 0, cursorFound: true })
  assert.deepEqual(cleanSummaryModel({ provider: 'p', model: 'm', reasoningEffort: 'high' }), { provider: 'p', model: 'm', reasoningEffort: 'high' })
  assert.deepEqual(cleanSummaryModel({ provider: 'p', model: 'm', reasoningEffort: 'bad value!' }), { provider: 'p', model: 'm' })

  const lostRun = await generateRoomSummary({ ctx, room: { name: '群' }, messages: [{ id: 'm1', type: 'user', content: '窗口' }], cursorLost: true })
  assert.equal(lostRun.section.title, '导出功能实现')
  const lostOptions = streams.at(-1)
  assert.match(lostOptions.system, /游标已丢失/)
  assert.equal(JSON.parse(lostOptions.messages[0].content[0].text).cursorLost, true)
})

test('project summaries folder is created by init, written safely, hidden from overview files/items, and documented in README template', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-room-summary-'))
  mkdirSync(dir, { recursive: true })
  const pk = new ProjectKnowledge()
  const initial = await pk.ensureInit(dir, { name: '总结归档项目' })
  assert.equal(initial.manifest.templateVersion, PROJECT_TEMPLATE_VERSION)
  assert.match(PROJECT_README_TEMPLATE, /summaries\//)
  assert.match(initial.summary, /知识模板版本/)
  const saved = await pk.writeGroupSummary(dir, { filename: 'room-1-1-r20.md', content: '# 阶段总结\n\n总结原话' })
  assert.equal(saved.path, 'summaries/room-1-1-r20.md')
  const ov = await pk.overview(dir)
  assert.equal(ov.files.some(f => f.path.startsWith('summaries/')), false, 'AI-only summaries are hidden from UI files')
  assert.equal(ov.items.docs.some(d => d.file.startsWith('summaries/')), false)
  assert.equal((await pk.readFile(dir, saved.path)).content, '# 阶段总结\n\n总结原话')
  await assert.rejects(() => pk.writeGroupSummary(dir, { filename: '../escape.md', content: 'x' }), err => err.code === 'invalid_filename')
})

test('room summary settings default in old/new state, update persists and round/summary cursors advance', () => {
  const seed = createTestSeedState()
  const room = seed.rooms[0]
  seed.messages.push({ id: 'msg-last', roomId: room.id, type: 'assistant', senderId: 'emp-eula', content: '最后回复', minRank: 0, time: Date.now() })
  const updated = applyCommand(seed, 'room.update', { roomId: room.id, patch: { summaryEnabled: false, summaryIntervalRounds: 5, summaryModel: { provider: 'p', model: 'm' }, sessionTokenPercent: 60 } })
  assert.equal(updated.state.rooms[0].summaryEnabled, false)
  assert.equal(updated.state.rooms[0].summaryIntervalRounds, 5)
  assert.deepEqual(updated.state.rooms[0].summaryModel, { provider: 'p', model: 'm' })
  assert.equal(updated.state.rooms[0].sessionTokenPercent, 60)
  const r1 = applyCommand(updated.state, 'room.roundDone', { roomId: room.id })
  const r2 = applyCommand(r1.state, 'room.roundDone', { roomId: room.id })
  assert.equal(r2.state.rooms[0].humanRounds, 2)
  const done = applyCommand(r2.state, 'room.summaryDone', { roomId: room.id, round: 2, messageId: 'msg-last', path: 'summaries/x.md', title: '阶段标题' })
  assert.equal(done.state.rooms[0].summaryAfterRound, 2)
  assert.equal(done.state.rooms[0].summaryLastMessageId, 'msg-last')
  assert.equal(done.state.rooms[0].summaryLastPath, 'summaries/x.md')
  assert.equal(done.state.rooms[0].summaryLastTitle, '阶段标题')
  assert.ok(done.state.rooms[0].summaryLastAt > 0)
  const sameRoundAgain = applyCommand(done.state, 'room.summaryDone', { roomId: room.id, round: 2, messageId: 'msg-last', path: 'summaries/x.md', title: '阶段标题' })
  assert.equal(sameRoundAgain.state.rooms[0].summaryLastPath, 'summaries/x.md')
  assert.equal(sameRoundAgain.state.rooms[0].summaryLastAt, done.state.rooms[0].summaryLastAt, 'identical same-round metadata is idempotent')
  assert.throws(() => applyCommand(done.state, 'room.summaryDone', { roomId: room.id, round: 2, messageId: 'msg-last', path: 'summaries/other.md', title: '阶段标题' }), err => err.code === 'summary_already_recorded')
  assert.equal(done.state.rooms[0].summaryLastPath, 'summaries/x.md', 'a conflicting same-round commit must not overwrite the cursor')
  const invalid = { ...seed, rooms: [{ ...room, summaryIntervalRounds: 0 }] }
  assert.throws(() => applyCommand(invalid, 'room.update', { roomId: room.id, patch: { summaryIntervalRounds: 0 } }), err => err.code === 'invalid_summary_interval')
  assert.throws(() => applyCommand(updated.state, 'room.update', { roomId: room.id, patch: { sessionTokenPercent: 0 } }), err => err.code === 'invalid_session_token_percent')
  assert.throws(() => applyCommand(updated.state, 'room.update', { roomId: room.id, patch: { sessionTokenPercent: 96 } }), err => err.code === 'invalid_session_token_percent')
  assert.throws(() => applyCommand(done.state, 'room.summaryDone', { roomId: room.id, round: 3, messageId: 'msg-last', path: 'summaries/x.md', title: '阶段标题' }), err => err.code === 'invalid_summary_round')
  assert.throws(() => applyCommand(done.state, 'room.summaryDone', { roomId: room.id, round: 2, messageId: 'missing', path: 'summaries/x.md', title: '阶段标题' }), err => err.code === 'message_not_found')
  assert.throws(() => applyCommand(done.state, 'room.summaryDone', { roomId: room.id, round: 2, messageId: 'msg-last', path: '../escape.md', title: '阶段标题' }), err => err.code === 'invalid_summary_path')
  assert.throws(() => applyCommand(done.state, 'room.summaryDone', { roomId: room.id, round: 2, messageId: 'msg-last', path: 'summaries/x.md', title: '' }), err => err.code === 'invalid_summary_title')
})

test('Host command route rejects forging internal round/summary completion commands', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-summary-auth-'))
  const store = new CrewStore({ file: join(dir, 'state.json'), createSeed: createTestSeedState })
  const room = (await store.snapshot()).state.rooms[0]
  await store.command('room.roundDone', { roomId: room.id })
  const handler = createApiHandler(store, { logger: { warn() {} } })
  const call = async body => {
    const raw = JSON.stringify(body)
    const req = Readable.from([Buffer.from(raw, 'utf8')])
    req.method = 'POST'; req.url = '/dsh-crew/api/command'
    req.headers = { host: '127.0.0.1:12345', 'content-type': 'application/json' }
    const res = { status: 0, body: '', writableEnded: false, setHeader() {}, writeHead(status) { this.status = status }, end(text) { this.body = text || ''; this.writableEnded = true }, destroy() { this.writableEnded = true } }
    await handler(req, res)
    return { status: res.status, json: JSON.parse(res.body) }
  }
  for (const command of ['room.roundDone', 'room.summaryDone']) {
    const out = await call({ command, payload: { roomId: room.id, round: 1, messageId: 'forged', path: 'summaries/forged.md', title: '伪造' } })
    assert.equal(out.status, 403, JSON.stringify(out.json))
    assert.equal(out.json.error.code, 'internal_command_forbidden')
  }
  const after = await store.snapshot()
  assert.equal(after.state.rooms[0].humanRounds, 1)
  assert.ok(!after.state.rooms[0].summaryLastPath)
})

test('Host room settings save validates the pinned summary model reasoning effort against the live catalog', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-summary-effort-'))
  const store = new CrewStore({ file: join(dir, 'state.json'), createSeed: createTestSeedState })
  const room = (await store.snapshot()).state.rooms[0]
  const orchestrator = {
    async getModelsPayload() { return { catalog: { groups: [{ id: 'p', models: [{ id: 'm', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } }] }] } } },
    activeTurns() { return [] }, pendingRequests() { return [] }, async availableEmployeeIds() { return [] },
  }
  const handler = createApiHandler(store, { logger: { warn() {} }, orchestrator })
  const call = async body => {
    const raw = JSON.stringify(body)
    const req = Readable.from([Buffer.from(raw, 'utf8')])
    req.method = 'POST'; req.url = '/dsh-crew/api/command'
    req.headers = { host: '127.0.0.1:12345', 'content-type': 'application/json' }
    const res = { status: 0, body: '', writableEnded: false, setHeader() {}, writeHead(status) { this.status = status }, end(text) { this.body = text || ''; this.writableEnded = true }, destroy() { this.writableEnded = true } }
    await handler(req, res)
    return { status: res.status, json: JSON.parse(res.body) }
  }
  const invalid = await call({ command: 'room.update', payload: { roomId: room.id, patch: { summaryModel: { provider: 'p', model: 'm', reasoningEffort: 'max' } } } })
  assert.equal(invalid.status, 400, JSON.stringify(invalid.json))
  assert.equal(invalid.json.error.code, 'summary_model_unavailable')
  const valid = await call({ command: 'room.update', payload: { roomId: room.id, patch: { summaryModel: { provider: 'p', model: 'm', reasoningEffort: 'high' } } } })
  assert.equal(valid.status, 200, JSON.stringify(valid.json))
  assert.deepEqual(valid.json.state.rooms.find(r => r.id === room.id).summaryModel, { provider: 'p', model: 'm', reasoningEffort: 'high' })
})

test('Host command route exposes manual session rescue with updated state', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-session-rescue-'))
  const store = new CrewStore({ file: join(dir, 'state.json'), createSeed: createTestSeedState })
  const room = (await store.snapshot()).state.rooms[0]
  const calls = []
  const orchestrator = {
    async rescueEmployeeSession(roomId, employeeId) { calls.push([roomId, employeeId]); return { ok: true, roomId, employeeId, handoffPath: 'summaries/rescue.md' } },
    activeTurns() { return [] }, pendingRequests() { return [] }, async availableEmployeeIds() { return [] },
  }
  const handler = createApiHandler(store, { logger: { warn() {} }, orchestrator })
  const raw = JSON.stringify({ command: 'employee.session.rescue', payload: { roomId: room.id, employeeId: 'emp-eula' } })
  const req = Readable.from([Buffer.from(raw, 'utf8')])
  req.method = 'POST'; req.url = '/dsh-crew/api/command'
  req.headers = { host: '127.0.0.1:12345', 'content-type': 'application/json' }
  const res = { status: 0, body: '', writableEnded: false, setHeader() {}, writeHead(status) { this.status = status }, end(text) { this.body = text || ''; this.writableEnded = true }, destroy() { this.writableEnded = true } }
  await handler(req, res)
  const out = JSON.parse(res.body)
  assert.equal(res.status, 200, JSON.stringify(out))
  assert.deepEqual(calls, [[room.id, 'emp-eula']])
  assert.equal(out.result.ok, true)
  assert.equal(out.state.rooms.some(r => r.id === room.id), true)
  assert.equal(typeof out.rev, 'number')
})

test('legacy fixed-token room threshold migrates to the default 50 percent and drops the obsolete field', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-threshold-migration-'))
  const legacy = createTestSeedState()
  legacy.rooms[0].sessionTokenLimit = 12345
  delete legacy.rooms[0].sessionTokenPercent
  const file = join(dir, 'state.json')
  // First start writes the legacy seed without normalization; the next load of
  // that existing state must migrate it like an upgraded installation.
  const legacyStore = new CrewStore({ file, createSeed: () => legacy })
  await legacyStore.snapshot()
  const migratedStore = new CrewStore({ file, createSeed: createTestSeedState })
  const snap = await migratedStore.snapshot()
  assert.equal(snap.state.rooms[0].sessionTokenPercent, 50)
  assert.equal(Object.prototype.hasOwnProperty.call(snap.state.rooms[0], 'sessionTokenLimit'), false)
})

test('room summary stream distinguishes timeout, failure and aborted finish; rejects oversized output', async () => {
  const base = (stream) => ({
    get(name) {
      if (name === 'modelController') return { catalog: async () => ({ groups: [{ id: 'p', models: [{ id: 'm' }] }], default: { provider: 'p', model: 'm' } }) }
      if (name === 'llm') return { resolveModelInfo: async () => ({}), stream }
      return null
    },
  })
  const room = { name: '群', topic: '' }
  await assert.rejects(() => generateRoomSummary({
    ctx: base(async function* (options) {
      await new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(new Error('stream aborted by signal')), { once: true }))
    }),
    room, messages: [], timeoutMs: 30,
  }), err => err.code === 'ai_timeout')
  await assert.rejects(() => generateRoomSummary({
    ctx: base(async function* () { throw new Error('upstream exploded') }),
    room, messages: [],
  }), err => err.code === 'ai_failed')
  await assert.rejects(() => generateRoomSummary({
    ctx: base(async function* () { yield { type: 'finish', reason: { kind: 'error', failure: { message: 'rate limited' } } } }),
    room, messages: [],
  }), err => err.code === 'ai_failed' && /rate limited/.test(err.message))
  await assert.rejects(() => generateRoomSummary({
    ctx: base(async function* () { yield { type: 'finish', reason: { kind: 'aborted' } } }),
    room, messages: [],
  }), err => err.code === 'ai_failed' && /中止/.test(err.message))
  await assert.rejects(() => generateRoomSummary({
    ctx: base(async function* () { yield { type: 'text-delta', text: 'x'.repeat(30001) }; yield { type: 'finish', reason: { kind: 'end' } } }),
    room, messages: [],
  }), err => err.code === 'ai_response_too_long')
})

test('room summary model resolution fails closed for unavailable default and failing pinned info lookup', async () => {
  const llm = { resolveModelInfo: async () => { throw new Error('lookup failed') }, stream: async function* () {} }
  const unavailable = { get(name) { if (name === 'llm') return llm; if (name === 'modelController') return { catalog: async () => ({ groups: [] }) }; return null } }
  await assert.rejects(() => generateRoomSummary({ ctx: unavailable, room: { name: '群' }, messages: [] }), err => err.code === 'ai_unavailable')
  const catalogDown = { get(name) { if (name === 'llm') return llm; if (name === 'modelController') return { catalog: async () => { throw new Error('catalog failed') } }; return null } }
  await assert.rejects(() => generateRoomSummary({ ctx: catalogDown, room: { name: '群' }, messages: [] }), err => err.code === 'ai_unavailable')
  const listed = { get(name) { if (name === 'llm') return llm; if (name === 'modelController') return { catalog: async () => ({ groups: [{ id: 'p', models: [{ id: 'm' }] }] }) }; return null } }
  await assert.rejects(() => generateRoomSummary({ ctx: listed, room: { name: '群', summaryModel: { provider: 'p', model: 'm' } }, messages: [] }), err => err.code === 'summary_model_unavailable')
})

test('room summary accepts fenced JSON and rejects invalid JSON or missing required fields', () => {
  const base = { title: '标题', summary: '概况' }
  assert.deepEqual(parseRoomSummary('```json\n' + JSON.stringify(base) + '\n```'), {
    title: '标题', summary: '概况', requirements: [], decisions: [], progress: [], openItems: [], nextSteps: [], risks: [],
  })
  for (const bad of [
    '```json\n{"title":\n```',
    '{"title":"只有标题"}',
    '{"summary":"只有概况"}',
    '{"title":"","summary":"概况"}',
    '[]',
    'null',
    '{"title":42,"summary":"概况"}',
  ]) assert.equal(parseRoomSummary(bad), null, bad)
  // Optional sections are sanitized: non-array sections become empty arrays,
  // and non-string array entries are dropped.
  assert.deepEqual(parseRoomSummary('{"title":"标题","summary":"概况","requirements":"不是数组"}'), {
    title: '标题', summary: '概况', requirements: [], decisions: [], progress: [], openItems: [], nextSteps: [], risks: [],
  })
  assert.deepEqual(parseRoomSummary('{"title":"标题","summary":"概况","decisions":["ok",3,null]}').decisions, ['ok'])
  assert.deepEqual(parseRoomSummary('下面是总结：\n```json\n{"title":"标题","summary":"概况","decisions":["保留",],}\n```\n结尾 {不影响解析}'), {
    title: '标题', summary: '概况', requirements: [], decisions: ['保留'], progress: [], openItems: [], nextSteps: [], risks: [],
  })
})

test('room summary retries once with a compact repair instruction when the first response is not valid JSON', async () => {
  const calls = []
  const ctx = {
    get(name) {
      if (name === 'modelController') return { catalog: async () => ({ groups: [{ id: 'p', models: [{ id: 'm' }] }], default: { provider: 'p', model: 'm' } }) }
      if (name === 'llm') return {
        resolveModelInfo: async () => ({}),
        async *stream(options) {
          calls.push(options)
          if (calls.length === 1) {
            yield { type: 'text-delta', text: '下面是总结，但不是 JSON。' }
            yield { type: 'finish', reason: { kind: 'end' } }
            return
          }
          yield { type: 'text-delta', text: JSON.stringify({ title: '重试后的总结', summary: '重试成功', requirements: [], decisions: [], progress: [], openItems: [], nextSteps: [], risks: [] }) }
          yield { type: 'finish', reason: { kind: 'end' } }
        },
      }
      return null
    },
  }
  const out = await generateRoomSummary({ ctx, room: { name: '群' }, messages: [{ id: 'm1', type: 'user', content: '原话' }] })
  assert.equal(calls.length, 2)
  assert.equal(out.section.title, '重试后的总结')
  assert.equal(calls[0].maxTokens, 8192)
  assert.match(calls[0].system, /每个数组最多 8 条/)
  assert.match(calls[1].system, /上一次输出不是可解析的总结 JSON/)
})

test('room summary prompt limits messages, clips each message and previous summary', () => {
  const long = 'a'.repeat(5000)
  const prompt = buildRoomSummaryPrompt({
    roomName: '长记录群', rounds: '1–200', previousSummary: 's'.repeat(20000),
    messages: Array.from({ length: 200 }, (_, i) => ({ id: `m${i}`, type: 'user', content: i === 199 ? long : `消息${i}` })),
  })
  assert.equal(prompt.messages.length, 1)
  const payload = JSON.parse(prompt.messages[0].content[0].text)
  assert.equal(payload.messages.length, 120)
  assert.equal(payload.messages[0].id, 'm80')
  assert.equal(payload.messages.at(-1).id, 'm199')
  assert.equal(payload.messages.at(-1).text.length, 3000)
  assert.ok(payload.messages.at(-1).text.endsWith('…'))
  assert.equal(payload.previousSummary.length, 12000)
  assert.ok(payload.previousSummary.endsWith('…'))
  assert.equal(payload.rounds, '1–200')
})
