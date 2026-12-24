// Host-side AI persona drafting: request whitelist, response validation,
// live model resolution, timeout/cancel/error handling and HTTP route wiring.
// All model calls are fakes; no network or paid provider is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePersonaDraftRequest, buildPersonaDraftPrompt, parsePersonaSuggestion,
  resolvePersonaAiStatus, generatePersonaDraft, PERSONA_AI_MAX_DUTY_CHARS,
} from '../src/host/persona-ai.js';
import { createApiHandler } from '../src/host/index.js';
import { CrewError } from '../src/host/domain.js';

function fakeCtx({ groups, defaultSelection, llm, includeLlm = true, includeCatalog = true } = {}) {
  const calls = [];
  const services = {
    llm: includeLlm ? (llm || { stream: async function* () { yield { type: 'text-delta', text: '{"duty":"负责整理资料","skillTags":["整理"]}' }; yield { type: 'finish', reason: { kind: 'stop' } }; } }) : null,
    modelController: includeCatalog ? {
      catalog: async () => ({
        default: defaultSelection === undefined ? { provider: 'p1', model: 'm1', reasoningEffort: 'low' } : defaultSelection,
        groups: groups === undefined ? [{ id: 'p1', name: 'Provider One', models: [{ id: 'm1', name: 'Model One' }] }, { id: 'p2', name: 'Provider Two', models: [{ id: 'm2', name: 'Model Two' }] }] : groups,
        failures: [],
      }),
    } : null,
  };
  return { get: name => services[name] || null, calls };
}

test('persona request accepts only persona fields and clips raw input', () => {
  const req = normalizePersonaDraftRequest({
    context: {
      name: ' 小禾 ', title: ' 前端工程师 ', duty: ' 负责页面开发 ', skillTags: ['前端', 'React', 'react', ''],
      memory: '绝不能发送的长期记忆', avatar: 'data:image/png;base64,xxx', model: { provider: 'secret', model: 'secret' },
      apiKey: 'sk-secret', messages: ['private chat'], project: 'private project',
    },
    extra: 'ignored',
  });
  assert.deepEqual(req, {
    context: { name: '小禾', title: '前端工程师', duty: '负责页面开发', skillTags: ['前端', 'React'] },
  });
  assert.equal(JSON.stringify(req).includes('绝不能发送'), false);
  assert.equal(JSON.stringify(req).includes('sk-secret'), false);
  assert.equal(JSON.stringify(req).includes('private'), false);
  const flat = normalizePersonaDraftRequest({ name: '平铺', soul: '职责', skillTags: ['文案'],
    memory: 'x', model: 'y', knowledge: 'z' });
  assert.deepEqual(flat.context, { name: '平铺', title: '', duty: '职责', skillTags: ['文案'] });
  const long = normalizePersonaDraftRequest({ context: { duty: '字'.repeat(7000), name: 'n'.repeat(100), title: 't'.repeat(200) } });
  assert.equal(Array.from(long.context.duty).length, 6000);
  assert.equal(long.context.name.length, 80);
  assert.equal(long.context.title.length, 120);
  assert.deepEqual(normalizePersonaDraftRequest(null).context, { name: '', title: '', duty: '', skillTags: [] });
  assert.deepEqual(normalizePersonaDraftRequest({ context: { skillTags: ['a', 'A', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k'] } }).context.skillTags.length, 10);
});

test('prompt sends only the four whitelisted fields and demands a strict JSON response', () => {
  const req = normalizePersonaDraftRequest({ context: { name: '小禾', title: '文案写手', duty: '写公众号', skillTags: ['文案'] } });
  const prompt = buildPersonaDraftPrompt(req.context);
  assert.match(prompt.system, /只输出一个 JSON 对象/);
  assert.match(prompt.system, /"duty"/);
  assert.match(prompt.system, /"skillTags"/);
  assert.match(prompt.system, /医疗诊断|付款/);
  assert.equal(prompt.messages.length, 1);
  assert.equal(prompt.messages[0].role, 'user');
  assert.equal(prompt.messages[0].content[0].type, 'text');
  const sent = JSON.parse(prompt.messages[0].content[0].text);
  assert.deepEqual(sent, { name: '小禾', title: '文案写手', duty: '写公众号', skillTags: ['文案'] });
});

test('suggestion parser accepts JSON/fenced JSON, strips control chars, caps duty and cleans tags', () => {
  assert.deepEqual(parsePersonaSuggestion('{"duty":"  负责页面开发。  ","skillTags":["前端","React","react","x"]}'),
    { duty: '负责页面开发。', skillTags: ['前端', 'React', 'x'] });
  assert.deepEqual(parsePersonaSuggestion('```json\n{"duty":"负责整理文档","skillTags":["资料整理"]}\n```'),
    { duty: '负责整理文档', skillTags: ['资料整理'] });
  assert.deepEqual(parsePersonaSuggestion('说明文字 {"duty":"职责","skillTags":["  #测试 ","  "],"model":"evil","memory":"x"} 结束'),
    { duty: '职责', skillTags: ['测试'] });
  assert.deepEqual(parsePersonaSuggestion('{"duty":"职责","skillTags":"不是数组"}'), { duty: '职责', skillTags: [] });
  assert.deepEqual(parsePersonaSuggestion('{"duty":"a\\u0000b\\u0007c\\nd\\te","skillTags":[]}'), { duty: 'abc\nd\te', skillTags: [] });
  const longDuty = parsePersonaSuggestion(JSON.stringify({ duty: '字'.repeat(PERSONA_AI_MAX_DUTY_CHARS + 500), skillTags: [] }));
  assert.equal(Array.from(longDuty.duty).length, PERSONA_AI_MAX_DUTY_CHARS);
  const manyTags = parsePersonaSuggestion(JSON.stringify({ duty: '职责', skillTags: ['1', '2', '3', '4', '5', '6', '7', '8'] }));
  assert.equal(manyTags.skillTags.length, 6);
  for (const bad of ['', '   ', '不是 JSON', '{"duty":""}', '{"duty":"   ","skillTags":[]}', '{"skillTags":["x"]}', '[]', 'null']) {
    assert.equal(parsePersonaSuggestion(bad), null, `should reject: ${bad}`);
  }
});

test('status resolves the live default model and reports unavailable without inventing a fallback', async () => {
  const ok = await resolvePersonaAiStatus(fakeCtx());
  assert.equal(ok.available, true);
  assert.deepEqual(ok.model, {
    provider: 'p1', model: 'm1', providerName: 'Provider One', modelName: 'Model One',
    label: 'Provider One / Model One', reasoningEffort: 'low',
  });
  const first = await resolvePersonaAiStatus(fakeCtx({ defaultSelection: null }));
  assert.equal(first.available, true);
  assert.equal(first.model.provider, 'p1');
  assert.equal(first.model.model, 'm1');
  assert.equal('reasoningEffort' in first.model, false, 'fallback first model does not inherit default reasoning effort');
  const staleDefault = await resolvePersonaAiStatus(fakeCtx({ defaultSelection: { provider: 'gone', model: 'gone' } }));
  assert.equal(staleDefault.available, true);
  assert.deepEqual({ provider: staleDefault.model.provider, model: staleDefault.model.model }, { provider: 'p1', model: 'm1' });
  const noLlm = await resolvePersonaAiStatus(fakeCtx({ includeLlm: false }));
  assert.equal(noLlm.available, false);
  assert.match(noLlm.reason, /llm/);
  const noCatalogService = await resolvePersonaAiStatus(fakeCtx({ includeCatalog: false }));
  assert.equal(noCatalogService.available, false);
  assert.match(noCatalogService.reason, /modelController/);
  const empty = await resolvePersonaAiStatus(fakeCtx({ groups: [] }));
  assert.equal(empty.available, false);
  assert.match(empty.reason, /模型目录为空/);
  const brokenCatalog = await resolvePersonaAiStatus({ get: name => name === 'llm' ? { stream() {} } : { catalog: async () => { throw new Error('boom') } } });
  assert.equal(brokenCatalog.available, false);
  assert.match(brokenCatalog.reason, /读取 DSH 模型目录失败/);
});

test('generation streams from the live default model, returns cleaned suggestion and sends no store write', async () => {
  let captured = null;
  const ctx = fakeCtx({
    llm: {
      stream: async function* (options) {
        captured = options;
        yield { type: 'block-start', index: 0, blockType: 'text' };
        yield { type: 'text-delta', index: 0, text: '```json\n{"duty":"负责整理会议纪要，先确认要' };
        yield { type: 'reasoning-delta', index: 1, text: 'ignored reasoning' };
        yield { type: 'text-delta', index: 0, text: '点。","skillTags":["会议整理","待办跟进","会议整理"]}\n```' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    },
  });
  const out = await generatePersonaDraft({
    ctx,
    body: { context: { name: '小禾', title: '项目经理', duty: '整理会议', skillTags: ['项目管理'], memory: '绝不能发送', apiKey: 'sk-secret' } },
  });
  assert.deepEqual(out.draft, { duty: '负责整理会议纪要，先确认要点。', skillTags: ['会议整理', '待办跟进'] });
  assert.equal(out.model.label, 'Provider One / Model One');
  assert.equal(captured.provider, 'p1');
  assert.equal(captured.model, 'm1');
  assert.equal(captured.reasoningEffort, 'low');
  assert.equal(captured.maxTokens, 2500);
  assert.ok(captured.signal && typeof captured.signal.aborted === 'boolean');
  assert.match(captured.system, /JSON/);
  const sentText = captured.messages[0].content[0].text;
  assert.equal(sentText.includes('绝不能发送'), false);
  assert.equal(sentText.includes('sk-secret'), false);
  assert.deepEqual(JSON.parse(sentText), { name: '小禾', title: '项目经理', duty: '整理会议', skillTags: ['项目管理'] });
  assert.equal('tools' in captured, false, 'no tool calls are offered to the drafting model');
  assert.equal('sessionId' in captured, false, 'auxiliary drafting is not attached to an employee session');
});

test('generation maps provider failure, finish error, invalid output and timeout to readable CrewErrors', async () => {
  const base = { get: name => name === 'modelController' ? { catalog: async () => ({ default: { provider: 'p1', model: 'm1' }, groups: [{ id: 'p1', name: 'P', models: [{ id: 'm1', name: 'M' }] }] }) } : null };
  const withLlm = llm => ({ get: name => name === 'llm' ? llm : base.get(name) });

  await assert.rejects(
    () => generatePersonaDraft({ ctx: withLlm({ stream: async function* () { throw new Error('provider secret detail sk-live-123') } }), body: { context: { name: 'x' } } }),
    err => err instanceof CrewError && err.code === 'ai_failed' && err.status === 502 && /AI 生成失败/.test(err.message) && !/sk-live/.test(err.message),
  );
  await assert.rejects(
    () => generatePersonaDraft({ ctx: withLlm({ stream: async function* () { yield { type: 'finish', reason: { kind: 'error', failure: { message: 'upstream secret detail' } } } } }), body: { context: { name: 'x' } } }),
    err => err instanceof CrewError && err.code === 'ai_failed' && !/secret/.test(err.message),
  );
  await assert.rejects(
    () => generatePersonaDraft({ ctx: withLlm({ stream: async function* () { yield { type: 'text-delta', text: '不是 JSON' }; yield { type: 'finish', reason: { kind: 'stop' } } } }), body: { context: { name: 'x' } } }),
    err => err instanceof CrewError && err.code === 'ai_invalid_response' && err.status === 502 && /没有返回可用的职责描述/.test(err.message),
  );
  await assert.rejects(
    () => generatePersonaDraft({ ctx: withLlm({ stream: async function* () { yield { type: 'text-delta', text: '{"duty":"x"}' } ; yield { type: 'finish', reason: { kind: 'aborted', failure: { message: 'aborted' } } } } }), body: { context: { name: 'x' } } }),
    err => err instanceof CrewError && err.code === 'ai_failed',
  );
  await assert.rejects(
    () => generatePersonaDraft({ ctx: withLlm({ stream: async function* () { yield { type: 'text-delta', text: 'x'.repeat(20001) } } }), body: { context: { name: 'x' } } }),
    err => err instanceof CrewError && err.code === 'ai_response_too_long',
  );
  const broken = { get: name => name === 'llm' ? { stream() { throw new Error('sync stream failure') } } : base.get(name) };
  await assert.rejects(() => generatePersonaDraft({ ctx: broken, body: { context: {} } }), err => err.code === 'ai_failed');
});

test('generation timeout aborts the upstream signal and becomes ai_timeout', async () => {
  let upstreamAborted = false;
  const ctx = fakeCtx({
    llm: {
      stream: async function* (options) {
        await new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => { upstreamAborted = true; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true });
        });
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    },
  });
  const started = Date.now();
  await assert.rejects(
    () => generatePersonaDraft({ ctx, body: { context: { name: 'x' } }, timeoutMs: 1 }),
    err => err instanceof CrewError && err.code === 'ai_timeout' && err.status === 504 && /超时/.test(err.message),
  );
  assert.equal(upstreamAborted, true);
  assert.ok(Date.now() - started >= 900, 'timeout has a safe minimum');
});

test('generation external cancel becomes ai_aborted and unavailable llm is a 503 before any call', async () => {
  let aborted = false;
  const ctx = fakeCtx({
    llm: {
      stream: async function* (options) {
        await new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => { aborted = true; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true });
        });
      },
    },
  });
  const controller = new AbortController();
  const pending = generatePersonaDraft({ ctx, body: { context: { name: 'x' } }, signal: controller.signal, timeoutMs: 5000 });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(() => pending, err => err instanceof CrewError && err.code === 'ai_aborted' && err.status === 499);
  assert.equal(aborted, true);

  const preAborted = new AbortController(); preAborted.abort();
  let called = false;
  const ctx2 = fakeCtx({ llm: { stream: async function* () { called = true; } } });
  await assert.rejects(() => generatePersonaDraft({ ctx: ctx2, body: { context: {} }, signal: preAborted.signal }), err => err.code === 'ai_aborted');
  assert.equal(called, true, 'pre-aborted signals still flow into stream, whose abort handling maps to ai_aborted');

  const noModel = fakeCtx({ groups: [] });
  await assert.rejects(() => generatePersonaDraft({ ctx: noModel, body: { context: {} } }), err => err.code === 'ai_unavailable' && err.status === 503);
});

function resFixture() {
  return {
    status: 0, headers: {}, body: '', writableEnded: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    writeHead(code, headers) { this.status = code; Object.assign(this.headers, headers); },
    end(text) { this.body = text || ''; this.writableEnded = true; },
  };
}
async function call(handler, { method = 'GET', url = '/dsh-crew/api/ai/persona-draft', body = null, headers = {} } = {}) {
  const payload = body === null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const req = {
    url, method, headers: { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1', ...(payload ? { 'content-type': 'application/json' } : {}), ...headers },
    async *[Symbol.asyncIterator]() { if (payload) yield payload; },
  };
  const res = resFixture();
  await handler(req, res);
  let json = null;
  try { json = JSON.parse(res.body); } catch { /* non-JSON */ }
  return { status: res.status, json, res };
}

test('HTTP route: GET status, POST draft with whitelisted context, and method/media/error/cross-origin handling', async () => {
  const store = { snapshot: async () => ({ rev: 1, state: {} }) };
  const calls = [];
  const ai = {
    status: async () => ({ available: true, reason: '', model: { provider: 'p1', model: 'm1', label: 'P / M' } }),
    draft: async (body, options) => {
      calls.push({ body, hasSignal: Boolean(options && options.signal && typeof options.signal.aborted === 'boolean') });
      return { draft: { duty: '负责整理资料', skillTags: ['整理'] }, model: { provider: 'p1', model: 'm1', label: 'P / M' } };
    },
  };
  const handler = createApiHandler(store, { logger: { warn() {} }, ai });
  const status = await call(handler);
  assert.equal(status.status, 200);
  assert.deepEqual(status.json, { ok: true, mode: 'host', available: true, reason: '', model: { provider: 'p1', model: 'm1', label: 'P / M' } });

  const posted = await call(handler, { method: 'POST', body: { context: { name: '小禾', title: 'PM', duty: '整理会议', skillTags: ['项目管理'], memory: 'should be ignored by host generator' } } });
  assert.equal(posted.status, 200);
  assert.equal(posted.json.ok, true);
  assert.equal(posted.json.mode, 'host');
  assert.deepEqual(posted.json.draft, { duty: '负责整理资料', skillTags: ['整理'] });
  assert.equal(posted.json.model.label, 'P / M');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.context.name, '小禾');
  assert.equal(calls[0].hasSignal, true);
  const before = await store.snapshot();
  assert.equal(before.rev, 1, 'AI routes do not mutate the Crew store');

  const wrongMethod = await call(handler, { method: 'DELETE' });
  assert.equal(wrongMethod.status, 405);
  const wrongType = await call(handler, { method: 'POST', body: { context: {} }, headers: { 'content-type': 'text/plain' } });
  assert.equal(wrongType.status, 415);
  const crossOrigin = await call(handler, { headers: { origin: 'http://evil.example' } });
  assert.equal(crossOrigin.status, 403);
  const noAi = createApiHandler(store, { logger: { warn() {} } });
  assert.equal((await call(noAi)).status, 503);
  assert.equal((await call(noAi, { method: 'POST', body: { context: {} } })).status, 503);

  const failing = createApiHandler(store, { logger: { warn() {} }, ai: { status: ai.status, draft: async () => { throw new CrewError('ai_timeout', 'AI 生成超时，请稍后重试', 504) } } });
  const timeout = await call(failing, { method: 'POST', body: { context: {} } });
  assert.equal(timeout.status, 504);
  assert.equal(timeout.json.error.code, 'ai_timeout');
  assert.match(timeout.json.error.message, /超时/);
  assert.equal(timeout.json.draft, undefined);
});
