import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { CrewStore } from '../src/host/store.js'
import { applyCommand, CrewError } from '../src/host/domain.js'
import { createReleaseSeedState } from './support/test-seed.mjs'
import { createSeedState } from '../src/host/seed.js'
import { buildEmployeePackage, normalizeImportPayload } from '../src/host/employee-format.js'
import { cleanSkillTags, searchSkillEntries, normalizeCustomSkills } from '../src/host/skills.js'
import { createApiHandler } from '../src/host/index.js'

async function callHandler(handler, { method = 'GET', url = '/dsh-crew/api/skills', body = null } = {}) {
  const raw = body === null ? '' : JSON.stringify(body)
  const req = Readable.from(raw ? [Buffer.from(raw, 'utf8')] : [])
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:12345', 'content-type': 'application/json' }
  const res = {
    status: 0, headers: {}, body: '', writableEnded: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v },
    writeHead(status) { this.status = status },
    end(text) { this.body = text || ''; this.writableEnded = true },
    destroy() { this.writableEnded = true },
  }
  await handler(req, res)
  let parsed = null
  try { parsed = JSON.parse(res.body) } catch { /* leave null */ }
  return { status: res.status, json: parsed }
}

test('skill tags are trimmed, deduplicated, limited to 10 and editable on employees', () => {
  assert.deepEqual(cleanSkillTags([' Vue ', 'vue', '#前端', '', 'Vue']), ['Vue', '前端'])
  const many = Array.from({ length: 12 }, (_, i) => `tag-${i + 1}`)
  const s = createReleaseSeedState()
  const saved = applyCommand(s, 'employee.save', { isNew: true, draft: { id: 'tagUser', name: '标签员工', skillTags: ['Vue', '前端', 'vue', ' 项目管理 ', '', 'a'.repeat(40), ...many] } })
  assert.equal(saved.result.id, 'tagUser')
  const created = saved.state.employees.find(e => e.id === 'tagUser')
  assert.equal(created.skillTags.length, 10)
  assert.deepEqual(created.skillTags.slice(0, 3), ['Vue', '前端', '项目管理'])
  assert.equal(created.skillTags[3].length, 32)
  applyCommand(saved.state, 'employee.save', { isNew: false, draft: { id: 'tagUser', name: '改名后的员工', skillTags: ['前端', 'Vue', '测试'] } })
  const edited = saved.state.employees.find(e => e.id === 'tagUser')
  assert.equal(edited.name, '改名后的员工')
  assert.deepEqual(edited.skillTags, ['前端', 'Vue', '测试'])
})

test('custom skill packs support create, update, validation, delete and persistence', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-skills-'))
  const file = join(dir, 'state.json')
  const store = new CrewStore({ file, createSeed: createSeedState })
  await store.snapshot()
  const created = await store.command('skill.save', { isNew: true, draft: { name: 'vue-review', description: 'Vue 代码评审清单', whenToUse: '评审 Vue 表单与响应式代码时', tags: ['Vue', '前端', '代码评审'], version: '1.2.0', body: '# Vue Review\n\n1. 检查响应式依赖。\n2. 检查组件卸载后的清理。' } })
  assert.equal(created.result.created, true)
  assert.equal(created.state.customSkills.length, 1)
  assert.deepEqual(created.state.customSkills[0].tags, ['Vue', '前端', '代码评审'])
  await assert.rejects(() => store.command('skill.save', { isNew: true, draft: { name: 'vue-review', description: '重复', body: 'x' } }), err => err.code === 'skill_duplicate')
  await assert.rejects(() => store.command('skill.save', { isNew: true, draft: { name: 'research', description: '保留名称', body: 'x' } }), err => err.code === 'skill_name_reserved')
  await assert.rejects(() => store.command('skill.save', { isNew: true, draft: { name: 'Vue Review', description: '非法名称', body: 'x' } }), err => err.code === 'skill_name_invalid')
  await assert.rejects(() => store.command('skill.save', { isNew: true, draft: { name: 'empty-body', description: '缺正文', body: '   ' } }), err => err.code === 'skill_body_required')
  const updated = await store.command('skill.save', { isNew: false, draft: { name: 'vue-review', description: 'Vue 3 评审清单', whenToUse: '评审 Vue 3 组件时', tags: ['Vue'], version: '1.3.0', body: '# Vue Review v2\n\n检查响应式与生命周期。' } })
  assert.equal(updated.state.customSkills.length, 1)
  assert.equal(updated.state.customSkills[0].description, 'Vue 3 评审清单')
  // Persistence + old-state normalization.
  const reloaded = await new CrewStore({ file, createSeed: createSeedState }).snapshot()
  assert.equal(reloaded.state.customSkills.length, 1)
  assert.equal(reloaded.state.customSkills[0].version, '1.3.0')
  const legacyFile = join(dir, 'legacy.json')
  writeFileSync(legacyFile, JSON.stringify({ version: 2, employees: [{ id: 'emp-old', name: '旧员工' }], rooms: [], tasks: [], messages: [] }), 'utf8')
  const legacy = await new CrewStore({ file: legacyFile, createSeed: createSeedState }).snapshot()
  assert.deepEqual(legacy.state.customSkills, [])
  assert.deepEqual(legacy.state.employees[0].skillTags, [])
  assert.deepEqual(legacy.state.employees[0].skills, [])
  const deleted = await store.command('skill.delete', { name: 'vue-review' })
  assert.equal(deleted.state.customSkills.length, 0)
  await assert.rejects(() => store.command('skill.delete', { name: 'vue-review' }), err => err.code === 'skill_not_found' && err.status === 404)
})

test('employee packages export/import skillTags and reject malformed skillTags in strict v2', () => {
  const pkg = buildEmployeePackage({ name: '标签员工', skillTags: ['Vue', '前端'], memory: '', memoryCapacity: 4000, model: { provider: 'deepseek-account', model: 'deepseek-flash' } })
  assert.deepEqual(pkg.employee.skillTags, ['Vue', '前端'])
  const out = normalizeImportPayload(pkg)
  assert.equal(out.items.length, 1)
  assert.deepEqual(out.items[0].skillTags, ['Vue', '前端'])
  const bad = JSON.parse(JSON.stringify(pkg))
  bad.employee.skillTags = 'Vue,前端'
  const rejected = normalizeImportPayload(bad)
  assert.equal(rejected.items.length, 0)
  assert.ok(rejected.skipped[0].includes('invalid_skill_tags_type'))
  const tooMany = JSON.parse(JSON.stringify(pkg))
  tooMany.employee.skillTags = Array.from({ length: 15 }, (_, i) => `t${i}`)
  const capped = normalizeImportPayload(tooMany)
  assert.equal(capped.items.length, 1)
  assert.equal(capped.items[0].skillTags.length, 10)
})

test('DSH skill library viewer API lists sources, loads DSH/Crew skills and manages custom packs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-skillapi-'))
  const store = new CrewStore({ file: join(dir, 'state.json'), createSeed: createSeedState })
  await store.snapshot()
  await store.command('skill.save', { isNew: true, draft: { name: 'my-crew-skill', description: 'Crew 自定义方法', tags: ['Vue'], body: '# My Crew Skill\n\n自定义正文。' } })
  const lookups = []
  const dshSkills = [
    { name: 'dsh-doc', description: 'DeepSeek Harness 文档', whenToUse: '需要确认 DSH API 时', source: 'user-dsh', provider: 'filesystem', invocation: { modelInvocable: true, userInvocable: true }, content: '# dsh-doc\n\nRead installed docs first.' },
    { name: 'user-only-skill', description: '仅用户可调用', source: 'user-dsh', provider: 'filesystem', invocation: { modelInvocable: false, userInvocable: true }, content: '# user-only\n\n仅用户调用。' },
  ]
  const service = {
    async snapshot(options = {}) { lookups.push({ kind: 'snapshot', ...options }); return { skills: dshSkills.map(({ content, ...summary }) => summary), complete: true } },
    async get(name, options = {}) { lookups.push({ kind: 'get', name, ...options }); return dshSkills.find(s => s.name === name) },
  }
  const handler = createApiHandler(store, { logger: { warn() {} }, skills: service })
  const workspace = join(dir, 'project')
  const listed = await callHandler(handler, { url: `/dsh-crew/api/skills?cwd=${encodeURIComponent(workspace)}` })
  assert.equal(listed.status, 200)
  assert.equal(listed.json.ok, true)
  assert.equal(listed.json.available, true)
  assert.equal(listed.json.complete, true)
  assert.deepEqual(listed.json.skills.map(s => s.name), ['dsh-doc', 'user-only-skill'])
  assert.equal(listed.json.skills.find(s => s.name === 'user-only-skill').invocation.modelInvocable, false)
  assert.ok(listed.json.builtin.some(s => s.name === 'software-development'))
  assert.ok(listed.json.custom.some(s => s.name === 'my-crew-skill'))
  assert.ok(lookups.some(l => l.kind === 'snapshot' && l.cwd === workspace))
  // DSH detail
  const dshDetail = await callHandler(handler, { url: `/dsh-crew/api/skill?name=dsh-doc&cwd=${encodeURIComponent(workspace)}` })
  assert.equal(dshDetail.status, 200)
  assert.equal(dshDetail.json.skill.source, 'user-dsh')
  assert.match(dshDetail.json.skill.content, /Read installed docs first/)
  // Crew built-in detail
  const builtin = await callHandler(handler, { url: '/dsh-crew/api/skill?name=software-development&source=crew' })
  assert.equal(builtin.status, 200)
  assert.equal(builtin.json.skill.source, 'builtin')
  assert.match(builtin.json.skill.content, /工程实现工作法/)
  // Crew custom detail
  const custom = await callHandler(handler, { url: '/dsh-crew/api/skill?name=my-crew-skill&source=crew' })
  assert.equal(custom.status, 200)
  assert.equal(custom.json.skill.source, 'custom')
  assert.match(custom.json.skill.content, /自定义正文/)
  const missing = await callHandler(handler, { url: '/dsh-crew/api/skill?name=missing-skill&source=crew' })
  assert.equal(missing.status, 404)
  assert.equal(missing.json.error.code, 'skill_not_found')
  // Missing DSH skills service: viewer still returns Crew packs with an explicit unavailable error.
  const noService = createApiHandler(store, { logger: { warn() {} } })
  const noList = await callHandler(noService, { url: '/dsh-crew/api/skills' })
  assert.equal(noList.status, 200)
  assert.equal(noList.json.available, false)
  assert.match(noList.json.error, /未提供技能库服务/)
  assert.ok(noList.json.builtin.length >= 5)
  const noDetail = await callHandler(noService, { url: '/dsh-crew/api/skill?name=dsh-doc&source=dsh' })
  assert.equal(noDetail.status, 503)
  assert.equal(noDetail.json.error.code, 'skills_unavailable')
})

test('skill search ranks relevant entries by query and employee tags', () => {
  const entries = [
    { name: 'vue-optimization', description: 'Vue 页面性能分析', whenToUse: 'Vue 页面卡顿时', tags: ['Vue', '前端'], source: 'user-dsh' },
    { name: 'generic-project-management', description: '需求拆解与计划推进', whenToUse: '项目管理与任务拆分', tags: ['项目管理'], source: 'builtin' },
    { name: 'unrelated-skill', description: '图片处理', tags: ['图像'], source: 'user-dsh' },
  ]
  const vue = searchSkillEntries(entries, { query: 'Vue 性能', tags: ['前端'], title: '前端工程师', limit: 5 })
  assert.equal(vue[0].name, 'vue-optimization')
  assert.ok(vue[0]._score > 0)
  const byTag = searchSkillEntries(entries, { query: '', tags: ['项目管理'], title: '项目经理', limit: 3 })
  assert.equal(byTag[0].name, 'generic-project-management')
  assert.deepEqual(normalizeCustomSkills([{ name: 'Bad Name', description: 'x', body: 'y' }, { name: 'good-skill', description: 'ok', body: 'body', tags: ['a', 'a'] }]).map(s => s.name), ['good-skill'])
})
