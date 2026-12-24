// Regression tests for the lightweight employee-create flow, templates and
// the memory-detail dialog. Pure draft helpers are exercised directly and the
// real built client components run in a tiny dependency-free React renderer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createMiniRenderer } from './support/mini-react.mjs';
import { applyCommand } from '../src/host/domain.js';
import { createTestSeedState } from './support/test-seed.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundlePath = join(rootDir, 'lib', 'client.js');
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const deepEq = (actual, expected, message) => assert.deepEqual(plain(actual), expected, message);

function loadClient() {
  const renderer = createMiniRenderer();
  let definition = null;
  renderer.fakeWindow.__ModuleLoader__ = { load(def) { definition = def; } };
  renderer.fakeWindow.location = { reload() {} };
  const sandbox = {
    window: renderer.fakeWindow,
    document: renderer.fakeDocument,
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    TextEncoder, TextDecoder, URL, URLSearchParams,
    AbortController, AbortSignal,
    FileReader: class { readAsDataURL() {} },
    navigator: { userAgent: 'node-test' },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  let code = readFileSync(bundlePath, 'utf8');
  const tailRe = /\nreturn module\.exports;\}\}\);?\s*$/;
  assert.match(code, tailRe, 'unexpected bundle tail');
  const hook = `\nreturn { EMPLOYEE_TEMPLATES, QUICK_TAG_SUGGESTIONS, quickTagSuggestions, templateById, applyEmployeeTemplate, defaultQuickEmployeeModel, validateQuickEmployeeDraft, buildQuickEmployeeDraft, buildMemorySavePatch, mergeMemorySave, personaAssistContext, mergePersonaSkillTags, AiPersonaAssist, QuickCreateEmployee, EmployeeEditor, EmployeesView, Modal, SkillTagInput, EMP_COLORS, DEFAULT_MEMORY_CAPACITY, MODEL_CATALOG: (typeof MODEL_CATALOG !== 'undefined' ? MODEL_CATALOG : null), applyLiveCatalog: (typeof applyLiveCatalog !== 'undefined' ? applyLiveCatalog : null), reasoningOptionsForModel: (typeof reasoningOptionsForModel !== 'undefined' ? reasoningOptionsForModel : null), defaultReasoningEffortForModel: (typeof defaultReasoningEffortForModel !== 'undefined' ? defaultReasoningEffortForModel : null) };}});`;
  code = code.replace(tailRe, hook);
  vm.runInContext(code, sandbox, { filename: 'client.test.bundle.js' });
  assert.ok(definition, 'bundle did not register');
  const client = definition.factory(name => {
    if (name === 'react') return renderer.React;
    if (name === 'react-dom') return {};
    throw new Error(`unexpected client require: ${name}`);
  });
  return { renderer, client };
}

const P = { EMP_COLORS: ['#3b82f6', '#8b5cf6'], DEFAULT_MEMORY_CAPACITY: 4000 };
function pure() {
  const { client } = loadClient();
  return { ...P, ...client };
}

function context(client, overrides = {}) {
  return {
    employees: [], palette: client.EMP_COLORS, catalog: [
      { id: 'deepseek-account', models: [{ id: 'deepseek-flash' }] },
      { id: 'yitian', models: [{ id: 'gpt-6.1-sol' }] },
    ],
    memoryCapacity: 4000, skillTagMax: 10, ...overrides,
  };
}

test('nine requested employee templates exist with editable duty text and tag presets', () => {
  const { EMPLOYEE_TEMPLATES } = pure();
  deepEq(
    EMPLOYEE_TEMPLATES.map(t => t.label),
    ['前端工程师', '后端工程师', '项目经理', '测试', '代码审核', '文案写手', '财务助理', '英语辅导老师', '健康咨询'],
  );
  assert.equal(new Set(EMPLOYEE_TEMPLATES.map(t => t.id)).size, 9);
  for (const t of EMPLOYEE_TEMPLATES) {
    assert.ok(t.title && t.duty && t.skillTags.length >= 2, `${t.label} missing preset content`);
    assert.ok(t.skillTags.length <= 10);
  }
  const finance = EMPLOYEE_TEMPLATES.find(t => t.label === '财务助理');
  assert.match(finance.duty, /不代.*付款|不代我付款/);
  const health = EMPLOYEE_TEMPLATES.find(t => t.label === '健康咨询');
  assert.match(health.duty, /不做疾病诊断|不替代医生/);
  assert.match(health.duty, /急救|就医/);
});

test('templates only fill a draft: identity/avatar/model stay, no mutation and no side effects', () => {
  const { EMPLOYEE_TEMPLATES, applyEmployeeTemplate } = pure();
  const base = {
    templateId: '', id: 'lin01', name: '小禾', avatar: 'data:image/png;base64,xx', color: '#8b5cf6',
    title: '', soul: '', skillTags: [], model: { provider: 'kept', model: 'kept' },
  };
  const before = JSON.stringify(base);
  for (const t of EMPLOYEE_TEMPLATES) {
    const next = applyEmployeeTemplate(base, t);
    assert.equal(JSON.stringify(base), before, 'template application must not mutate the draft');
    assert.equal(next.id, 'lin01');
    assert.equal(next.name, '小禾');
    assert.equal(next.avatar, base.avatar);
    assert.equal(next.color, base.color);
    deepEq(next.model, base.model);
    assert.equal(next.templateId, t.id);
    assert.equal(next.title, t.title);
    assert.equal(next.soul, t.duty);
    deepEq(next.skillTags, plain(t.skillTags));
  }
});

test('quick-create validation requires only a valid unique ID and nickname', () => {
  const { validateQuickEmployeeDraft } = pure();
  const employees = [{ id: 'eula' }];
  assert.match(validateQuickEmployeeDraft({ id: '', name: '小禾' }, employees), /员工 ID/);
  assert.match(validateQuickEmployeeDraft({ id: '1abc', name: '小禾' }, employees), /英文字母开头/);
  assert.match(validateQuickEmployeeDraft({ id: 'abc-1', name: '小禾' }, employees), /英文字母开头/);
  assert.match(validateQuickEmployeeDraft({ id: 'abc_1', name: '小禾' }, employees), /英文字母开头/);
  assert.match(validateQuickEmployeeDraft({ id: 'eula', name: '小禾' }, employees), /已存在/);
  assert.match(validateQuickEmployeeDraft({ id: 'lin01', name: '   ' }, employees), /昵称/);
  assert.equal(validateQuickEmployeeDraft({ id: 'lin01', name: ' 小禾 ' }, employees), '');
  assert.equal(validateQuickEmployeeDraft({ id: 'lin01', name: '小禾' }, employees), '', 'no avatar, duty, tag or model required');
});

test('minimal quick draft gets safe defaults and binds the first live model only when available', () => {
  const { buildQuickEmployeeDraft, defaultQuickEmployeeModel, EMP_COLORS } = pure();
  const clean = buildQuickEmployeeDraft({ id: ' lin01 ', name: ' 小禾 ', title: '', soul: '  ', skillTags: [], avatar: '' }, {
    employees: [{ id: 'eula' }], palette: EMP_COLORS, catalog: [{ id: 'deepseek-account', models: [{ id: 'deepseek-flash', reasoning: { defaultEffort: 'high', efforts: [{ id: 'low' }, { id: 'high' }] } }] }],
    memoryCapacity: 4000, skillTagMax: 10,
  });
  deepEq(clean, {
    id: 'lin01', name: '小禾', title: '团队成员', color: EMP_COLORS[1], avatar: '', soul: '',
    model: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'high' },
    skillTags: [], memory: '', memoryCapacity: 4000,
  });
  const noCatalog = buildQuickEmployeeDraft({ id: 'lin02', name: '空白', avatar: 'data:image/png;base64,a' }, {
    employees: [], palette: EMP_COLORS, catalog: [], memoryCapacity: 4000,
  });
  deepEq(noCatalog.model, { provider: '', model: '', reasoningEffort: '' }, 'empty catalog must not block or invent a model');
  assert.equal(noCatalog.avatar, 'data:image/png;base64,a');
  assert.equal(noCatalog.color, EMP_COLORS[0]);
  deepEq(defaultQuickEmployeeModel([{ id: 'empty', models: [] }, { id: 'ok', models: [{ id: 'm1', reasoning: { defaultEffort: 'high', efforts: [{ id: 'low' }, { id: 'high' }] } }] }]), { provider: 'ok', model: 'm1', reasoningEffort: 'high' });
  const tags = buildQuickEmployeeDraft({ id: 'lin03', name: '标签', skillTags: [' React ', 'react', '', '前端', 'a'.repeat(40), 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9', 'x10', 'x11'] }, {
    employees: [], palette: EMP_COLORS, catalog: [],
  });
  assert.equal(tags.skillTags.length, 10, 'quick draft tags are deduped and capped at 10');
  assert.equal(tags.skillTags[0], 'React');
  assert.equal(tags.skillTags[1], '前端');
  assert.equal(tags.skillTags[2].length, 32);
});

test('tag suggestions are clickable presets that hide already-selected tags and stay bounded', () => {
  const { quickTagSuggestions, EMPLOYEE_TEMPLATES } = pure();
  const frontend = EMPLOYEE_TEMPLATES[0];
  const all = quickTagSuggestions(frontend, []);
  assert.ok(all.length <= 8 && all.length >= 4);
  assert.ok(all.includes('TypeScript'));
  assert.ok(all.includes('前端'), 'preset tags are clickable suggestions before they are selected');
  assert.ok(!quickTagSuggestions(frontend, ['前端']).includes('前端'), 'already selected presets are hidden');
  assert.ok(!quickTagSuggestions(frontend, ['typescript', '前端']).includes('TypeScript'), 'selected suggestions are hidden case-insensitively');
  assert.ok(quickTagSuggestions(null, []).includes('项目管理'));
  assert.equal(quickTagSuggestions(null, []).length, 8);
});

test('host accepts the minimal quick-created employee and stores safe defaults', () => {
  const { buildQuickEmployeeDraft } = pure();
  const state = createTestSeedState();
  const draft = buildQuickEmployeeDraft({ id: 'newbie01', name: '小禾' }, {
    employees: state.employees, catalog: [], memoryCapacity: 4000, skillTagMax: 10,
  });
  applyCommand(state, 'employee.save', { draft, isNew: true });
  const saved = state.employees.find(e => e.id === 'newbie01');
  assert.ok(saved, 'host created the employee');
  assert.equal(saved.name, '小禾');
  assert.equal(saved.title, '团队成员');
  assert.equal(saved.soul, '');
  assert.equal(saved.memory, '');
  assert.equal(saved.memoryCapacity, 4000);
  deepEq(saved.skillTags, []);
  deepEq(saved.model, { provider: '', model: '', reasoningEffort: '' });
  assert.throws(() => applyCommand(state, 'employee.save', { draft, isNew: true }), err => /已存在|exists/.test(String(err.code) + String(err.message)));
});

test('memory patch builder: no-op, memory-only, capacity-only and combined saves keep concurrency tokens', () => {
  const { buildMemorySavePatch, mergeMemorySave } = pure();
  const base = { id: 'eula', name: '优菈', memory: '旧记忆\r\n第二条', memoryCapacity: 4000, memoryUpdatedAt: 12345, memoryVersion: 3 };
  const same = buildMemorySavePatch(base, { memory: '旧记忆\n第二条  ', memoryCapacity: 4000 }, { min: 100, max: 200000 });
  assert.equal(same.unchanged, true);
  deepEq(same.patch, { id: 'eula' });

  const onlyMemory = buildMemorySavePatch(base, { memory: '  新的记忆\n内容  ', memoryCapacity: 4000 }, { min: 100, max: 200000 });
  assert.equal(onlyMemory.memoryChanged, true);
  assert.equal(onlyMemory.capacityChanged, false);
  deepEq(onlyMemory.patch, {
    id: 'eula', memory: '新的记忆\n内容', expectedMemoryUpdatedAt: 12345, expectedMemoryVersion: 3,
  });
  const merged = mergeMemorySave(base, onlyMemory, null, 50000);
  assert.equal(merged.memory, '新的记忆\n内容');
  assert.equal(merged.memoryUpdatedAt, 50000);
  assert.equal(merged.memoryVersion, 4);
  assert.equal('expectedMemoryVersion' in merged, false);
  assert.equal('expectedMemoryUpdatedAt' in merged, false);
  assert.equal(base.memoryVersion, 3, 'baseline is not mutated');

  const hostEmployee = { ...base, memory: 'Host 版本', memoryUpdatedAt: 99999, memoryVersion: 7 };
  assert.equal(mergeMemorySave(base, onlyMemory, hostEmployee, 50000), hostEmployee, 'Host employee is authoritative when returned');

  const onlyCapacity = buildMemorySavePatch(base, { memory: base.memory, memoryCapacity: 6000 }, { min: 100, max: 200000 });
  deepEq(onlyCapacity.patch, { id: 'eula', memoryCapacity: 6000 });
  const both = buildMemorySavePatch(base, { memory: '新', memoryCapacity: 6000 }, { min: 100, max: 200000 });
  deepEq(both.patch, {
    id: 'eula', memory: '新', expectedMemoryUpdatedAt: 12345, expectedMemoryVersion: 3, memoryCapacity: 6000,
  });
  const legacyNoVersion = buildMemorySavePatch({ id: 'e2', memory: 'a', memoryCapacity: 4000 }, { memory: 'b', memoryCapacity: 4000 }, { min: 100, max: 200000 });
  assert.equal(legacyNoVersion.patch.expectedMemoryVersion, 0);
});

test('memory patch builder rejects bad capacity and over-capacity text without truncating; Unicode counts as code points', () => {
  const { buildMemorySavePatch } = pure();
  const base = { id: 'eula', memory: 'a', memoryCapacity: 4000, memoryUpdatedAt: 1, memoryVersion: 0 };
  for (const bad of ['', null, undefined, 50, 200001, 12.5, 'abc']) {
    const plan = buildMemorySavePatch(base, { memory: 'x', memoryCapacity: bad }, { min: 100, max: 200000 });
    assert.match(plan.error || '', /记忆容量需为 100–200000 之间的整数/);
  }
  const overReal = buildMemorySavePatch(base, { memory: '字'.repeat(120), memoryCapacity: 100 }, { min: 100, max: 200000 });
  assert.match(overReal.error, /已用 120 字符 \/ 容量 100 字符，超出 20 字符/);
  const emoji = buildMemorySavePatch(base, { memory: '😀😀😀', memoryCapacity: 100 }, { min: 100, max: 200000 });
  assert.equal(emoji.used, 3);
  assert.equal(emoji.error, undefined);
  const cleared = buildMemorySavePatch(base, { memory: '   ', memoryCapacity: 4000 }, { min: 100, max: 200000 });
  assert.equal(cleared.patch.memory, '');
  assert.equal(buildMemorySavePatch(null, { memory: '', memoryCapacity: 4000 }).error, '找不到要保存的员工');
});

function mountQuick(client, renderer, props = {}) {
  const calls = { saves: [], closes: 0, notices: [] };
  const employees = props.employees || [{ id: 'eula', name: '优菈' }];
  const utils = renderer.mount(renderer.React.createElement(client.QuickCreateEmployee, {
    employees,
    hostMode: Boolean(props.hostMode),
    notify: (msg, tone) => calls.notices.push({ msg, tone }),
    onClose: () => { calls.closes += 1; },
    onSave: props.onSave || (async (draft, isNew) => { calls.saves.push({ draft, isNew }); return { ok: true }; }),
  }));
  return { utils, calls, employees };
}

test('UI: new employee opens the compact modal with only avatar, ID, nickname, duty and tags', async () => {
  const { renderer, client } = loadClient();
  const { utils, calls } = mountQuick(client, renderer);
  const text = renderer.textOf(renderer.root());
  assert.match(text, /新建员工/);
  assert.match(text, /从模板开始/);
  for (const label of ['自由填写', '前端工程师', '后端工程师', '项目经理', '测试', '代码审核', '文案写手', '财务助理', '英语辅导老师', '健康咨询']) {
    assert.ok(utils.button(label), `template chip missing: ${label}`);
  }
  assert.ok(utils.input('员工 ID'));
  assert.ok(utils.input('昵称'));
  assert.ok(utils.input('职责描述'));
  assert.ok(utils.input('员工技能标签'));
  assert.ok(utils.find(n => n.props.type === 'file' && n.props.accept === 'image/*'), 'avatar upload exists');
  for (const hidden of ['模型绑定', '推理强度', '长期记忆', '员工长期记忆内容', '灵魂 · 人设与性格']) {
    assert.equal(text.includes(hidden), false, `quick create must not show advanced field: ${hidden}`);
  }
  assert.equal(utils.find(n => n.type === 'select'), null, 'no model selects in quick create');
  assert.equal(utils.find(n => n.type === 'textarea' && n.props['aria-label'] === '员工长期记忆内容'), null);

  await utils.click(utils.button('创建员工'));
  assert.equal(calls.saves.length, 0);
  assert.match(renderer.textOf(renderer.root()), /员工 ID 必须以英文字母开头/);
  utils.change(utils.input('员工 ID'), '1bad');
  utils.change(utils.input('昵称'), '小禾');
  await utils.click(utils.button('创建员工'));
  assert.equal(calls.saves.length, 0);
  assert.match(renderer.textOf(renderer.root()), /员工 ID 必须以英文字母开头/);
  utils.change(utils.input('员工 ID'), 'eula');
  await utils.click(utils.button('创建员工'));
  assert.equal(calls.saves.length, 0);
  assert.match(renderer.textOf(renderer.root()), /员工 ID 已存在/);
});

test('UI: only ID + nickname create successfully; failure keeps the filled draft open', async () => {
  const { renderer, client } = loadClient();
  const { utils, calls } = mountQuick(client, renderer);
  utils.change(utils.input('员工 ID'), 'lin01');
  utils.change(utils.input('昵称'), '小禾');
  await utils.click(utils.button('创建员工'));
  assert.equal(calls.saves.length, 1);
  assert.equal(calls.saves[0].isNew, true);
  assert.equal(calls.saves[0].draft.id, 'lin01');
  assert.equal(calls.saves[0].draft.name, '小禾');
  assert.equal(calls.saves[0].draft.soul, '');
  deepEq(calls.saves[0].draft.skillTags, []);
  assert.equal(calls.saves[0].draft.avatar, '');
  assert.equal(calls.saves[0].draft.title, '团队成员');
  deepEq(calls.saves[0].draft.model, { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'high' });
  assert.equal(calls.closes, 1);

  const failed = mountQuick(client, renderer, { onSave: async () => false });
  failed.utils.change(failed.utils.input('员工 ID'), 'lin02');
  failed.utils.change(failed.utils.input('昵称'), '保留输入');
  failed.utils.change(failed.utils.input('职责描述'), '负责整理资料');
  await failed.utils.click(failed.utils.button('创建员工'));
  assert.equal(failed.calls.closes, 0, 'failed save must not close the modal');
  assert.equal(failed.utils.input('员工 ID').props.value, 'lin02');
  assert.equal(failed.utils.input('昵称').props.value, '保留输入');
  assert.equal(failed.utils.input('职责描述').props.value, '负责整理资料');
  assert.match(renderer.textOf(renderer.root()), /保存失败，填写内容已保留/);
});

test('UI: template selection fills duty/title/tags only in the draft and preserves ID/nickname; save is explicit', async () => {
  const { renderer, client } = loadClient();
  const { utils, calls } = mountQuick(client, renderer);
  utils.change(utils.input('员工 ID'), 'writer01');
  utils.change(utils.input('昵称'), '阿笔');
  await utils.click(utils.button('前端工程师'));
  assert.equal(calls.saves.length, 0, 'selecting a template never auto-saves');
  assert.equal(calls.closes, 0);
  assert.equal(utils.input('员工 ID').props.value, 'writer01');
  assert.equal(utils.input('昵称').props.value, '阿笔');
  assert.equal(utils.input('职责描述').props.value, client.EMPLOYEE_TEMPLATES[0].duty);
  assert.ok(utils.find(n => n.props['aria-label'] === '移除标签 前端'));
  assert.ok(utils.find(n => n.props['aria-label'] === '移除标签 React'));
  assert.match(renderer.textOf(renderer.root()), /已套用「前端工程师」模板/);

  await utils.click(utils.button('健康咨询'));
  assert.equal(calls.saves.length, 0);
  assert.equal(utils.input('员工 ID').props.value, 'writer01');
  assert.equal(utils.input('昵称').props.value, '阿笔');
  assert.equal(utils.input('职责描述').props.value, client.EMPLOYEE_TEMPLATES.find(t => t.label === '健康咨询').duty);
  assert.equal(utils.find(n => n.props['aria-label'] === '移除标签 前端'), null, 'old template tags are replaced in draft');

  await utils.click(utils.button('创建员工'));
  assert.equal(calls.saves.length, 1);
  assert.equal(calls.saves[0].draft.title, '健康咨询');
  assert.match(calls.saves[0].draft.soul, /不做疾病诊断/);
  deepEq(calls.saves[0].draft.skillTags, ['健康科普', '生活方式', '就医准备']);
  assert.equal(calls.closes, 1);
});

test('UI: clickable tag suggestions add once, tag input caps at 10 and IME Enter does not add prematurely', async () => {
  const { renderer, client } = loadClient();
  const { utils: u } = mountQuick(client, renderer);
  await u.click(u.buttonContaining('+ 项目管理'));
  assert.ok(u.find(n => n.props['aria-label'] === '移除标签 项目管理'));
  assert.equal(u.buttonContaining('项目管理'), null, 'selected suggestion disappears from suggestions');

  const tagInput = u.input('员工技能标签');
  u.keyDown(tagInput, 'Enter', { isComposing: true, keyCode: 229 });
  assert.equal(u.find(n => n.props['aria-label'] === '移除标签 项目管理').props.disabled, undefined);
  assert.equal(u.input('员工技能标签').props.value, '');
  u.change(u.input('员工技能标签'), '英语');
  u.keyDown(u.input('员工技能标签'), 'Enter', { isComposing: true, keyCode: 229 });
  assert.equal(u.find(n => n.props['aria-label'] === '移除标签 英语'), null, 'IME confirm must not add a tag');
  assert.equal(u.input('员工技能标签').props.value, '英语');
  u.keyDown(u.input('员工技能标签'), 'Enter');
  assert.ok(u.find(n => n.props['aria-label'] === '移除标签 英语'), 'normal Enter adds the tag');
  assert.equal(u.input('员工技能标签').props.value, '');

  for (const tag of ['t2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11']) {
    u.change(u.input('员工技能标签'), tag);
    u.keyDown(u.input('员工技能标签'), 'Enter');
  }
  assert.equal(u.find(n => n.props['aria-label'] === '移除标签 t10'), null, '11th tag is rejected');
  assert.ok(u.find(n => n.props['aria-label'] === '移除标签 t9'));
  assert.equal(u.input('员工技能标签').props.disabled, true);
});

function makeEmployee(overrides = {}) {
  return {
    id: 'eula', name: '优菈', title: '项目统筹', color: '#3b82f6', avatar: '', soul: '冷静、清楚、先给结论。',
    model: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'medium' },
    skillTags: ['项目管理'], memory: '我偏好简洁回答。\n请记住：周五复盘。', memoryCapacity: 4000,
    memoryUpdatedAt: 12345, memoryVersion: 3, ...overrides,
  };
}

function mountEditor(client, renderer, options = {}) {
  const calls = { saves: [], closes: 0, notices: [] };
  let employee = options.employee || makeEmployee();
  const original = employee;
  const onSave = async (patch, isNew) => {
    calls.saves.push({ patch, isNew });
    if (options.onSave) return options.onSave(patch, isNew);
    const memoryChanged = Object.prototype.hasOwnProperty.call(patch, 'memory');
    employee = {
      ...employee, ...patch,
      ...(memoryChanged ? { memoryUpdatedAt: Math.max(Date.now(), (employee.memoryUpdatedAt || 0) + 1), memoryVersion: (employee.memoryVersion || 0) + 1 } : {}),
    };
    delete employee.expectedMemoryVersion; delete employee.expectedMemoryUpdatedAt;
    return { ok: true, id: employee.id, employee };
  };
  const utils = renderer.mount(renderer.React.createElement(client.EmployeeEditor, {
    employee: original, employees: [original], hostMode: Boolean(options.hostMode),
    notify: (msg, tone) => calls.notices.push({ msg, tone }),
    onClose: () => { calls.closes += 1; },
    onSave,
    onDelete: () => {}, onExport: () => {},
    onRefreshModels: null, onOpenSkills: null,
  }));
  return { utils, calls, getEmployee: () => employee };
}

test('UI: editor drawer shows memory usage only; details live in a separate dialog', async () => {
  const { renderer, client } = loadClient();
  const { utils } = mountEditor(client, renderer);
  const drawerText = renderer.textOf(renderer.root());
  assert.match(drawerText, /长期记忆/);
  assert.match(drawerText, /已用 18 字符/);
  assert.match(drawerText, /容量 4000 字符/);
  assert.ok(utils.button('记忆详情'), 'memory details button');
  assert.equal(drawerText.includes('周五复盘'), false, 'memory body must not be rendered directly in the drawer');
  assert.equal(utils.find(n => n.props['aria-label'] === '员工长期记忆内容'), null);
  assert.equal(utils.allHosts(n => n.props.role === 'dialog').length, 1);

  await utils.click(utils.button('记忆详情'));
  assert.equal(utils.allHosts(n => n.props.role === 'dialog').length, 2, 'memory dialog opens over the drawer');
  const textarea = utils.input('员工长期记忆内容');
  assert.ok(textarea);
  assert.equal(textarea.props.value, '我偏好简洁回答。\n请记住：周五复盘。');
  assert.match(renderer.textOf(renderer.root()), /18 \/ 4000 字符/);
});

test('UI: memory dialog saves through employee.save with optimistic concurrency, keeps the drawer baseline and draft', async () => {
  const { renderer, client } = loadClient();
  const { utils, calls, getEmployee } = mountEditor(client, renderer);
  // Unsaved profile edit in the drawer must survive opening/saving/closing memory details.
  const nameInput = utils.find(n => n.type === 'input' && n.props.placeholder === '例如：优菈');
  utils.change(nameInput, '优菈草稿');

  await utils.click(utils.button('记忆详情'));
  utils.change(utils.input('员工长期记忆内容'), '  新的记忆\r\n内容  ');
  utils.change(utils.input('记忆容量（字符）'), '5000');
  await utils.click(utils.button('保存记忆'));
  assert.equal(calls.saves.length, 1);
  assert.equal(calls.saves[0].isNew, false);
  deepEq(calls.saves[0].patch, {
    id: 'eula', memory: '新的记忆\n内容', expectedMemoryUpdatedAt: 12345, expectedMemoryVersion: 3, memoryCapacity: 5000,
  });
  assert.equal(calls.closes, 0, 'saving memory must not close the drawer');
  assert.equal(utils.allHosts(n => n.props.role === 'dialog').length, 1, 'memory dialog closes after save');
  const drawerText = renderer.textOf(renderer.root());
  assert.match(drawerText, /已用 7 字符/);
  assert.match(drawerText, /容量 5000 字符/);
  assert.equal(drawerText.includes('新的记忆'), false, 'saved memory body stays out of the drawer');
  assert.equal(utils.find(n => n.type === 'input' && n.props.placeholder === '例如：优菈').props.value, '优菈草稿', 'unsaved profile field keeps its local draft');
  assert.equal(getEmployee().memoryVersion, 4);
  assert.equal(getEmployee().memoryUpdatedAt !== 12345, true);
  // Saving the drawer afterwards only patches the changed profile field, not memory again.
  await utils.click(utils.button('保存'));
  assert.equal(calls.saves.length, 2);
  deepEq(calls.saves[1].patch, { id: 'eula', name: '优菈草稿' });
  assert.equal(calls.closes, 1);
});

test('UI: memory dialog Escape only closes the top dialog, preserves drawer draft, and backdrop follows the same rule', async () => {
  const { renderer, client } = loadClient();
  const { utils, calls } = mountEditor(client, renderer);
  const nameInput = utils.find(n => n.type === 'input' && n.props.placeholder === '例如：优菈');
  utils.change(nameInput, '未保存的昵称');
  await utils.click(utils.button('记忆详情'));
  utils.change(utils.input('员工长期记忆内容'), '临时修改，不保存');
  assert.equal(utils.allHosts(n => n.props.role === 'dialog').length, 2);

  renderer.windowKeyDown('Escape');
  assert.equal(calls.closes, 0, 'Escape in the nested dialog must not close the editor drawer');
  assert.equal(utils.allHosts(n => n.props.role === 'dialog').length, 1);
  assert.equal(utils.find(n => n.type === 'input' && n.props.placeholder === '例如：优菈').props.value, '未保存的昵称');
  assert.equal(calls.saves.length, 0);

  await utils.click(utils.button('记忆详情'));
  assert.equal(utils.input('员工长期记忆内容').props.value, '我偏好简洁回答。\n请记住：周五复盘。', 'discarded memory draft is not applied');
  renderer.windowKeyDown('Escape');
  assert.equal(calls.closes, 0);
  assert.equal(utils.allHosts(n => n.props.role === 'dialog').length, 1);
  renderer.windowKeyDown('Escape');
  assert.equal(calls.closes, 1, 'second Escape closes the drawer once the memory dialog is gone');
  renderer.mount(null);
  assert.equal(renderer.windowListenerCount('keydown'), 0, 'modal unmount cleans up every keydown listener');
});

test('UI: memory save failure/validation keeps the dialog and edited text; over-capacity blocks save', async () => {
  const { renderer, client } = loadClient();
  const { utils, calls } = mountEditor(client, renderer, { onSave: async () => false });
  await utils.click(utils.button('记忆详情'));
  const draftText = '保留这次修改\n' + '内容'.repeat(70);
  utils.change(utils.input('员工长期记忆内容'), draftText);
  utils.change(utils.input('记忆容量（字符）'), '100');
  const save = utils.button('保存记忆');
  assert.equal(save.props.disabled, true, 'over-capacity draft cannot be submitted');
  assert.match(renderer.textOf(renderer.root()), /记忆内容超出容量/);
  assert.equal(calls.saves.length, 0);

  utils.change(utils.input('记忆容量（字符）'), '');
  // With an empty capacity the over-capacity guard is off; submitting hits capacity validation.
  await utils.click(utils.button('保存记忆'));
  assert.equal(calls.saves.length, 0);
  assert.match(renderer.textOf(renderer.root()), /记忆容量需为 100–200000 之间的整数/);
  assert.equal(utils.input('员工长期记忆内容').props.value, draftText, 'draft text is retained after validation failure');

  utils.change(utils.input('记忆容量（字符）'), '4000');
  await utils.click(utils.button('保存记忆'));
  assert.equal(calls.saves.length, 1);
  assert.equal(calls.saves[0].patch.memory, draftText.trim());
  assert.equal(utils.allHosts(n => n.props.role === 'dialog').length, 2, 'failed save leaves the memory dialog open');
  assert.match(renderer.textOf(renderer.root()), /保存失败，修改已保留/);
  assert.equal(utils.input('员工长期记忆内容').props.value, draftText);
  assert.equal(String(utils.input('记忆容量（字符）').props.value), '4000');
});

test('UI: unchanged memory closes without submitting; capacity-only save omits memory and concurrency tokens', async () => {
  const { renderer, client } = loadClient();
  const { utils, calls } = mountEditor(client, renderer);
  await utils.click(utils.button('记忆详情'));
  const cancelButtons = utils.allHosts(n => n.type === 'button' && renderer.textOf(n).trim() === '取消');
  assert.ok(cancelButtons.length >= 2, 'drawer and memory dialog both have a cancel button');
  await utils.click(cancelButtons[cancelButtons.length - 1]);
  assert.equal(calls.saves.length, 0);
  assert.equal(utils.allHosts(n => n.props.role === 'dialog').length, 1);

  await utils.click(utils.button('记忆详情'));
  await utils.click(utils.button('保存记忆'));
  assert.equal(calls.saves.length, 0, 'no-op memory save does not call employee.save');
  assert.equal(utils.allHosts(n => n.props.role === 'dialog').length, 1);

  await utils.click(utils.button('记忆详情'));
  utils.change(utils.input('记忆容量（字符）'), '5000');
  await utils.click(utils.button('保存记忆'));
  assert.equal(calls.saves.length, 1);
  deepEq(calls.saves[0].patch, { id: 'eula', memoryCapacity: 5000 }, 'capacity-only save must not resubmit memory or expected tokens');
  assert.equal(utils.find(n => n.props['aria-label'] === '员工长期记忆内容'), null);
});

test('UI: reasoning controls use live per-model efforts; unsupported saved effort is not offered or resubmitted', async () => {
  const { renderer, client } = loadClient();
  const firstModel = client.MODEL_CATALOG[0].models[0];
  assert.equal(firstModel.id, 'deepseek-flash');
  const employee = makeEmployee({
    model: { provider: client.MODEL_CATALOG[1].id, model: 'gpt-6.1-sol', reasoningEffort: 'medium' },
  });
  const opened = mountEditor(client, renderer, { employee });
  const effortSelect = opened.utils.input('推理强度');
  assert.ok(effortSelect, 'models with multiple live effort choices use a selector');
  const optionValues = effortSelect.children.map(c => c && c.props ? c.props.value : undefined).filter(v => v !== undefined);
  assert.deepEqual(optionValues, ['', 'low', 'high']);
  assert.equal(effortSelect.props.value, '', 'unsupported persisted effort falls back to the model default in the UI');
  const modelSelect = opened.utils.input('模型');
  opened.utils.change(modelSelect, 'deepseek-v4.1-flash');
  const restrictedSelect = opened.utils.input('推理强度');
  const restrictedValues = restrictedSelect.children.map(c => c && c.props ? c.props.value : undefined).filter(v => v !== undefined);
  assert.deepEqual(restrictedValues, ['', 'off', 'medium'], 'model switch rebuilds its effort options');
  assert.equal(restrictedSelect.props.value, '', 'new model default is selected');
  await opened.utils.click(opened.utils.button('保存'));
  deepEq(opened.calls.saves[0].patch.model, {
    provider: client.MODEL_CATALOG[1].id, model: 'deepseek-v4.1-flash', reasoningEffort: '',
  }, 'a model switch clears an unsupported old effort so Host uses the new model default');
  assert.ok(firstModel.reasoning.efforts.some(e => e.id === 'max'), 'demo catalog contains a non-generic effort too');
});

test('UI: the employee library routes both new buttons to the compact modal and cards to the edit drawer', async () => {
  const { renderer, client } = loadClient();
  const state = { employees: [makeEmployee()], rooms: [], activeRoomId: '' };
  const saved = [];
  const utils = renderer.mount(renderer.React.createElement(client.EmployeesView, {
    state, notify: () => {},
    onSaveEmployee: async (draft, isNew) => { saved.push({ draft, isNew }); return { ok: true }; },
    onDeleteEmployee: () => {}, onExportEmployee: () => {}, onExportAll: () => {}, onImportText: () => {},
    onSaveCustomSkill: () => {}, onDeleteCustomSkill: () => {}, liveCatalog: false, hostMode: false, onRefreshModels: null,
  }));
  const plusButtons = utils.allHosts(n => n.type === 'button' && renderer.textOf(n).trim() === '新建员工');
  assert.equal(plusButtons.length, 2, 'header button and grid-end tile both exist');
  await utils.click(plusButtons[0]);
  assert.equal(utils.allHosts(n => n.props.className === 'crew-modal').length, 1);
  assert.equal(utils.allHosts(n => String(n.props.className || '').includes('crew-modal drawer')).length, 0, 'quick create is a centered modal, not the full drawer');
  assert.equal(utils.find(n => n.props['aria-label'] === '员工长期记忆内容'), null);
  // Close the quick modal, then open the existing employee card -> full drawer.
  renderer.windowKeyDown('Escape');
  const card = utils.find(n => n.type === 'button' && String(n.props.className || '').includes('crew-emp-card'));
  assert.ok(card);
  await utils.click(card);
  assert.equal(utils.allHosts(n => String(n.props.className || '').includes('crew-modal drawer')).length, 1, 'existing employee opens the full edit drawer');
  assert.ok(utils.button('记忆详情'));
  assert.equal(renderer.textOf(renderer.root()).includes('周五复盘'), false);
  // The grid-end new button also opens quick create after closing the drawer.
  renderer.windowKeyDown('Escape');
  const again = utils.allHosts(n => n.type === 'button' && renderer.textOf(n).trim() === '新建员工');
  await utils.click(again[1]);
  assert.equal(utils.allHosts(n => n.props.className === 'crew-modal').length, 1);
});

test('live model catalogs retain reasoning metadata and employee options mirror each model capability', () => {
  const { client } = loadClient();
  const models = {
    source: 'dsh', agents: true,
    groups: [{ id: 'provider-a', name: 'A', models: [
      { id: 'with-reasoning', name: 'Reasoning', reasoning: { defaultEffort: 'high', efforts: [{ id: 'off', name: '关' }, { id: 'low', name: '低' }, { id: 'high', name: '高' }, { id: 'xhigh', name: '超高' }] } },
      { id: 'single', name: 'Single', reasoning: { efforts: [{ id: 'off', name: '关闭' }] } },
      { id: 'no-reasoning', name: 'No reasoning' },
    ] }],
  };
  assert.ok(client.applyLiveCatalog(models));
  const group = client.MODEL_CATALOG.find(g => g.id === 'provider-a');
  const rich = group.models.find(m => m.id === 'with-reasoning');
  deepEq(rich.reasoning, models.groups[0].models[0].reasoning);
  models.groups[0].models[0].reasoning.efforts[3].name = '改动原始对象';
  assert.equal(rich.reasoning.efforts[3].name, '超高', 'the live catalog copy is detached from the response object');
  deepEq(client.reasoningOptionsForModel(rich), [
    { id: '', name: '默认（高）' }, { id: 'off', name: '关' }, { id: 'low', name: '低' }, { id: 'high', name: '高' }, { id: 'xhigh', name: '超高' },
  ]);
  assert.equal(client.reasoningOptionsForModel(rich)[0].id, '', 'empty selection lets the model apply its advertised default');
  const single = group.models.find(m => m.id === 'single');
  deepEq(client.reasoningOptionsForModel(single), [{ id: '', name: '默认（跟随模型）' }, { id: 'off', name: '关闭' }]);
  deepEq(client.reasoningOptionsForModel(group.models.find(m => m.id === 'no-reasoning')), []);
  deepEq(client.reasoningOptionsForModel(null), []);
});

// ── AI persona assistant UI (fetch and model are faked) ─────────────────────
const AI_MODEL = { provider: 'deepseek-account', model: 'deepseek-flash', providerName: 'DeepSeek', modelName: 'DeepSeek Flash', label: 'DeepSeek / DeepSeek Flash' };
const flushAsync = async () => { await new Promise(resolve => setTimeout(resolve, 0)); };
function jsonRes(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get: () => 'application/json' }, async json() { return data; } };
}
const errorRes = (code, message, status = 502) => jsonRes({ ok: false, error: { code, message } }, status);
const aiDraftPayload = (duty, skillTags) => jsonRes({ ok: true, mode: 'host', draft: { duty, skillTags }, model: AI_MODEL });
function installAiMock(renderer, plan = {}) {
  const calls = [];
  renderer.fakeWindow.fetch = async (url, options = {}) => {
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url, method, body, signal: options.signal });
    if (method === 'GET') return plan.status || jsonRes({ ok: true, mode: 'host', available: true, reason: '', model: AI_MODEL });
    if (plan.draft) return plan.draft(body, options.signal);
    return aiDraftPayload('AI 建议：先确认目标，再给出清晰、可执行的回复。', ['沟通', '结构化']);
  };
  return calls;
}

test('AI UI: status is a non-generating GET showing the live default model; only an explicit click sends the draft', async () => {
  const { renderer, client } = loadClient();
  const calls = installAiMock(renderer);
  const { utils } = mountQuick(client, renderer, { hostMode: true });
  await flushAsync();
  assert.equal(calls.length, 1, 'opening the modal only checks availability');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].body, null);
  const button = utils.buttonContaining('AI 帮我完善');
  assert.ok(button);
  assert.equal(button.props.disabled, false);
  const text = renderer.textOf(renderer.root());
  assert.match(text, /使用 DeepSeek \/ DeepSeek Flash/);
  assert.match(text, /只有点击才会调用，可能消耗模型额度/);
  assert.match(text, /将发送昵称、岗位、职责草稿和技能标签/);
  assert.equal(calls.some(c => c.method === 'POST'), false, 'opening/typing must not call the model');
});

test('AI UI: local demo mode never fetches and shows a disabled button with the connection hint', async () => {
  const { renderer, client } = loadClient();
  let fetched = false;
  renderer.fakeWindow.fetch = async () => { fetched = true; return jsonRes({}); };
  const { utils } = mountQuick(client, renderer);
  await flushAsync();
  assert.equal(fetched, false);
  const button = utils.buttonContaining('AI 帮我完善');
  assert.equal(button.props.disabled, true);
  assert.match(renderer.textOf(renderer.root()), /连接 Host 后可用（当前为本地演示）/);
});

test('AI UI: unavailable model status disables the button and explains why', async () => {
  const { renderer, client } = loadClient();
  installAiMock(renderer, { status: jsonRes({ ok: true, mode: 'host', available: false, reason: '当前 DSH 未提供模型服务（llm）', model: null }) });
  const { utils } = mountQuick(client, renderer, { hostMode: true });
  await flushAsync();
  assert.equal(utils.buttonContaining('AI 帮我完善').props.disabled, true);
  assert.match(renderer.textOf(renderer.root()), /AI 完善暂不可用：当前 DSH 未提供模型服务（llm）/);
});

test('AI UI: quick-create preview never auto-applies; apply only edits local draft, merges tags and preserves manual ones', async () => {
  const { renderer, client } = loadClient();
  const calls = installAiMock(renderer, {
    draft: async () => aiDraftPayload('AI 润色后的前端职责：交付可访问、性能可靠的页面。', ['React', '性能优化', '可访问性', '可访问性']),
  });
  const { utils, calls: saved } = mountQuick(client, renderer, { hostMode: true });
  await flushAsync();
  await utils.click(utils.button('前端工程师'));
  utils.change(utils.input('员工 ID'), 'fe01');
  utils.change(utils.input('昵称'), '小禾');
  utils.change(utils.input('职责描述'), '我想更突出性能优化，请帮我写清楚。');
  await utils.click(utils.buttonContaining('AI 帮我完善'));
  const post = calls.find(c => c.method === 'POST');
  assert.ok(post);
  deepEq(post.body, {
    context: { name: '小禾', title: '前端工程师', duty: '我想更突出性能优化，请帮我写清楚。', skillTags: ['前端', 'React', '界面设计'] },
  });
  assert.equal(JSON.stringify(post.body).includes('memory'), false);
  assert.equal(JSON.stringify(post.body).includes('avatar'), false);
  assert.equal(JSON.stringify(post.body).includes('fe01'), false, 'employee ID is not sent to the model');
  const text = renderer.textOf(renderer.root());
  assert.match(text, /AI 建议/);
  assert.match(text, /AI 润色后的前端职责/);
  assert.match(text, /由 DeepSeek \/ DeepSeek Flash 生成/);
  assert.equal(utils.input('职责描述').props.value, '我想更突出性能优化，请帮我写清楚。', 'preview must not overwrite the textarea automatically');
  assert.equal(utils.find(n => n.props['aria-label'] === '移除标签 性能优化'), null, 'suggested tags are not merged until apply');
  assert.equal(saved.saves.length, 0);
  assert.equal(saved.closes, 0);

  await utils.click(utils.button('丢弃'));
  assert.equal(renderer.textOf(renderer.root()).includes('AI 润色后的前端职责'), false);
  assert.equal(utils.input('职责描述').props.value, '我想更突出性能优化，请帮我写清楚。');
  assert.equal(saved.saves.length, 0);

  await utils.click(utils.buttonContaining('AI 帮我完善'));
  await utils.click(utils.button('应用为草稿'));
  assert.equal(utils.input('职责描述').props.value, 'AI 润色后的前端职责：交付可访问、性能可靠的页面。');
  for (const tag of ['前端', 'React', '界面设计', '性能优化', '可访问性']) {
    assert.ok(utils.find(n => n.props['aria-label'] === `移除标签 ${tag}`), `merged tag missing: ${tag}`);
  }
  assert.equal(renderer.textOf(renderer.root()).includes('AI 建议'), false, 'preview was closed after apply');
  assert.equal(saved.saves.length, 0, 'apply is only a draft action; no employee.save yet');
  assert.equal(saved.closes, 0);
  assert.match(renderer.textOf(renderer.root()), /已应用到草稿（尚未保存）/);

  await utils.click(utils.button('创建员工'));
  assert.equal(saved.saves.length, 1);
  assert.equal(saved.saves[0].draft.soul, 'AI 润色后的前端职责：交付可访问、性能可靠的页面。');
  deepEq(saved.saves[0].draft.skillTags, ['前端', 'React', '界面设计', '性能优化', '可访问性']);
  assert.equal(saved.saves[0].draft.title, '前端工程师');
  assert.equal(saved.saves[0].draft.memory, '');
  assert.equal(saved.closes, 1);
});

test('AI UI: editor assist updates only the local soul/tags draft, never saves or touches memory/model/ID', async () => {
  const { renderer, client } = loadClient();
  const calls = installAiMock(renderer, {
    draft: async () => aiDraftPayload('更稳重的人设：先给结论，再列依据，遇到重大不确定先问我。', ['沟通', '结构化', '项目管理']),
  });
  const { utils, calls: saved } = mountEditor(client, renderer, { hostMode: true });
  await flushAsync();
  const soul = utils.input('职责描述与人设');
  assert.equal(soul.props.value, '冷静、清楚、先给结论。');
  await utils.click(utils.buttonContaining('AI 帮我完善'));
  const post = calls.find(c => c.method === 'POST');
  deepEq(post.body, { context: { name: '优菈', title: '项目统筹', duty: '冷静、清楚、先给结论。', skillTags: ['项目管理'] } });
  assert.equal(JSON.stringify(post.body).includes('周五复盘'), false, 'memory body must never be sent');
  assert.equal(JSON.stringify(post.body).includes('eula'), false, 'employee ID is not sent');
  assert.equal(JSON.stringify(post.body).includes('deepseek-flash'), false, 'model binding is not sent');
  assert.equal(utils.input('职责描述与人设').props.value, '冷静、清楚、先给结论。', 'preview does not replace the draft');
  assert.equal(saved.saves.length, 0);

  await utils.click(utils.button('应用为草稿'));
  assert.equal(utils.input('职责描述与人设').props.value, '更稳重的人设：先给结论，再列依据，遇到重大不确定先问我。');
  assert.ok(utils.find(n => n.props['aria-label'] === '移除标签 结构化'));
  assert.ok(utils.find(n => n.props['aria-label'] === '移除标签 项目管理'), 'existing tags are preserved');
  assert.equal(saved.saves.length, 0, 'apply did not call employee.save');
  assert.equal(saved.closes, 0, 'drawer stays open');
  await utils.click(utils.button('记忆详情'));
  assert.equal(utils.input('员工长期记忆内容').props.value, '我偏好简洁回答。\n请记住：周五复盘。', 'memory content is untouched by AI draft');
  const cancelButtons = utils.allHosts(n => n.type === 'button' && renderer.textOf(n).trim() === '取消');
  await utils.click(cancelButtons[cancelButtons.length - 1]);
  assert.equal(utils.input('员工 ID').props.value, 'eula');
  await utils.click(utils.button('保存'));
  assert.equal(saved.saves.length, 1);
  deepEq(saved.saves[0].patch, {
    id: 'eula', soul: '更稳重的人设：先给结论，再列依据，遇到重大不确定先问我。', skillTags: ['项目管理', '沟通', '结构化'],
  });
  assert.equal('memory' in saved.saves[0].patch, false);
  assert.equal('expectedMemoryVersion' in saved.saves[0].patch, false);
  assert.equal('model' in saved.saves[0].patch, false);
});

test('AI UI: hand edits during generation are not overwritten; stale warning shows and apply is explicit', async () => {
  const { renderer, client } = loadClient();
  let resolveDraft;
  installAiMock(renderer, {
    draft: (body, signal) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      resolveDraft = () => resolve(aiDraftPayload('AI 草稿：负责收集周报并整理待办。', ['周报整理', '待办跟进']));
    }),
  });
  const { utils, calls: saved } = mountQuick(client, renderer, { hostMode: true });
  await flushAsync();
  utils.change(utils.input('职责描述'), '生成前的草稿');
  const pending = utils.click(utils.buttonContaining('AI 帮我完善'));
  await flushAsync();
  assert.match(renderer.textOf(renderer.root()), /AI 生成中/);
  assert.ok(utils.button('取消生成'));
  utils.change(utils.input('职责描述'), '我在生成期间手改的内容');
  resolveDraft();
  await pending;
  assert.equal(utils.input('职责描述').props.value, '我在生成期间手改的内容', 'hand edit is retained after the response arrives');
  assert.match(renderer.textOf(renderer.root()), /生成期间你修改了当前草稿：应用会替换当前的职责描述/);
  assert.equal(saved.saves.length, 0);
  await utils.click(utils.button('丢弃'));
  assert.equal(utils.input('职责描述').props.value, '我在生成期间手改的内容');
  assert.equal(utils.find(n => n.props['aria-label'] === '移除标签 周报整理'), null);
});

test('AI UI: cancel aborts the request, restores the button and shows no error; failures keep the draft and allow retry', async () => {
  const { renderer, client } = loadClient();
  let aborted = false;
  installAiMock(renderer, {
    draft: (body, signal) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => { aborted = true; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true });
    }),
  });
  const first = mountQuick(client, renderer, { hostMode: true });
  await flushAsync();
  first.utils.change(utilsInput(first.utils, '职责描述'), '保留草稿');
  const pending = first.utils.click(first.utils.buttonContaining('AI 帮我完善'));
  await flushAsync();
  await first.utils.click(first.utils.button('取消生成'));
  await pending;
  await flushAsync();
  assert.equal(aborted, true);
  assert.equal(first.utils.button('取消生成'), null);
  assert.ok(first.utils.buttonContaining('AI 帮我完善'));
  assert.equal(first.utils.input('职责描述').props.value, '保留草稿');
  assert.equal(renderer.textOf(renderer.root()).includes('AI 生成失败'), false);
  assert.equal(first.calls.saves.length, 0);

  const failedRun = loadClient();
  let attempts = 0;
  installAiMock(failedRun.renderer, {
    draft: async () => {
      attempts += 1;
      if (attempts === 1) return errorRes('ai_failed', 'AI 生成失败，请检查 DSH 模型配置或稍后重试', 502);
      return aiDraftPayload('重试成功后的职责建议', ['沟通']);
    },
  });
  const second = mountQuick(failedRun.client, failedRun.renderer, { hostMode: true });
  await flushAsync();
  second.utils.change(utilsInput(second.utils, '职责描述'), '失败前的草稿');
  await second.utils.click(second.utils.buttonContaining('AI 帮我完善'));
  let text = failedRun.renderer.textOf(failedRun.renderer.root());
  assert.match(text, /AI 生成失败，请检查 DSH 模型配置或稍后重试/);
  assert.equal(second.utils.input('职责描述').props.value, '失败前的草稿');
  assert.equal(second.calls.saves.length, 0);
  await second.utils.click(second.utils.buttonContaining('AI 帮我完善'));
  await flushAsync();
  text = failedRun.renderer.textOf(failedRun.renderer.root());
  assert.match(text, /重试成功后的职责建议/);
  assert.equal(text.includes('AI 生成失败'), false, 'error clears after a successful retry');
  assert.equal(second.calls.saves.length, 0);
});

function utilsInput(utils, label) { return utils.input(label); }
