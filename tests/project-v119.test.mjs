// v1.1.9 project naming, persistent notes, versioned README templates with
// per-folder guides, and the default-AI organize-docs preview/apply flow.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fsp from 'node:fs/promises'
import { ProjectKnowledge } from '../src/host/project.js'
import { parseYaml } from '../src/host/project-format.js'
import {
  PROJECT_README_TEMPLATE, FOLDER_README_TEMPLATES, PROJECT_GUIDE_KINDS, PROJECT_TEMPLATE_VERSION,
  folderGuidePath, projectGuideContent,
} from '../src/host/project-templates.js'
import { generateProjectOrganizeSuggestion, parseProjectOrganizeSuggestion } from '../src/host/project-ai.js'
import { createProjectCoordinator, createApiHandler } from '../src/host/index.js'
import { CrewStore } from '../src/host/store.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'

function tempDir(prefix = 'dsh-crew-v119-') { return mkdtempSync(join(tmpdir(), prefix)) }
function assertCode(fn, code) {
  return assert.rejects(fn, err => {
    assert.equal(err.code, code)
    return true
  })
}
function readProjectYaml(dir) { return parseYaml(readFileSync(join(dir, '.project', 'project.yaml'), 'utf8')) }

async function coordinatorFor(dir) {
  const home = tempDir('dsh-crew-v119-home-')
  const store = new CrewStore({ file: join(home, 'state.json'), createSeed: createSeedState })
  const pk = new ProjectKnowledge()
  const coordinator = createProjectCoordinator(store, pk, [])
  await store.snapshot()
  return { store, pk, coordinator }
}

async function callHandler(handler, { method = 'POST', url = '/dsh-crew/api/command', body = null } = {}) {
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
  return { status: res.status, json: res.body ? JSON.parse(res.body) : null, res }
}

async function legacyProjectForOrganize(label = '回滚测试项目') {
  const { coordinator, pk } = await coordinatorFor()
  const dir = tempDir()
  const projectDir = join(dir, '.project')
  for (const kind of PROJECT_GUIDE_KINDS) mkdirSync(join(projectDir, kind), { recursive: true })
  const custom = `## ${label}专属规则\n\n- 这一段必须逐字保留。`
  const oldReadme = `# .project\n\n旧模板。\n\n${custom}\n\n## 旧模板尾部\n\n旧通用规则。\n`
  const oldYaml = `name: ${label}\ndescription: 旧描述\n`
  const oldDocs = `# 用户文档索引\n\n${label} 的用户资料。\n`
  writeFileSync(join(projectDir, 'README.md'), oldReadme, 'utf8')
  writeFileSync(join(projectDir, 'project.yaml'), oldYaml, 'utf8')
  writeFileSync(join(projectDir, 'docs', 'README.md'), oldDocs, 'utf8')
  await coordinator.registerProject(dir, label)
  return {
    coordinator, pk, dir, projectDir, custom, oldReadme, oldYaml, oldDocs,
    suggest: async () => ({ suggestion: { customContent: custom }, model: null }),
  }
}

test('v1.1.9 init emits root + folder specs, keeps guides hidden, and persists verbatim notes in SUMMARY', async () => {
  const dir = tempDir()
  const pk = new ProjectKnowledge()
  const ov = await pk.ensureInit(dir, { name: '模板项目' })
  assert.equal(ov.manifest.templateVersion, PROJECT_TEMPLATE_VERSION)
  assert.equal(ov.manifest.notes, '')
  assert.equal(ov.templateOutdated, false)
  assert.equal(readFileSync(join(dir, '.project', 'README.md'), 'utf8'), PROJECT_README_TEMPLATE)
  assert.match(PROJECT_README_TEMPLATE, /写文档前必须先读对应目录的 README\.md/)
  assert.match(PROJECT_README_TEMPLATE, /目录与定位/)
  for (const kind of PROJECT_GUIDE_KINDS) {
    const guide = readFileSync(join(dir, '.project', kind, 'README.md'), 'utf8')
    assert.equal(guide, FOLDER_README_TEMPLATES[kind])
    assert.match(guide, /dsh-crew:folder-guide/)
  }
  assert.match(FOLDER_README_TEMPLATES.tasks, /tasks\/.*任务看板/)
  assert.match(FOLDER_README_TEMPLATES.decisions, /strict.*standard.*advisory/)
  assert.match(FOLDER_README_TEMPLATES.docs, /docs\/README\.md` 是目录规范/)
  // Guides are system specs, not project items/files; they remain readable.
  assert.deepEqual(ov.guideFiles.map(f => f.path).sort(), [...PROJECT_GUIDE_KINDS.map(folderGuidePath)].sort())
  assert.equal(ov.files.some(f => f.path.endsWith('/README.md')), false)
  assert.equal(ov.files.some(f => f.kind === 'guide'), false)
  for (const kind of PROJECT_GUIDE_KINDS) {
    assert.equal(ov.items[kind].length, 0, `${kind} must not list README as an item`)
    assert.equal(ov.counts[kind], 0, `${kind} count must ignore README`)
  }
  assert.match((await pk.readFile(dir, 'tasks/README.md')).content, /tasks\/ · 项目任务看板/)
  await assertCode(() => pk.writeFile(dir, 'tasks/README.md', 'tamper'), 'reserved_file')
  await assertCode(() => pk.deleteItem(dir, { kind: 'tasks', file: 'tasks/README.md' }), 'reserved_file')

  const notes = '项目第一行：保留 `原话` 与 "引号"。\n\n- 第二段不能改写\n- 第三行'
  const before = Date.now()
  const after = await pk.setProjectNotes(dir, notes)
  assert.equal(after.manifest.notes, notes)
  assert.equal(after.notes, notes)
  assert.match(after.summary, /## 项目笔记/)
  assert.ok(after.summary.includes(notes), 'SUMMARY must show project notes verbatim')
  const yaml = readProjectYaml(dir)
  assert.equal(yaml.notes, notes)
  assert.equal(Number(yaml.templateVersion), PROJECT_TEMPLATE_VERSION)
  assert.equal(yaml.name, '模板项目')
  const fresh = new ProjectKnowledge()
  const reloaded = await fresh.overview(dir)
  assert.equal(reloaded.manifest.notes, notes)
  assert.ok(Date.now() - before >= 0 && reloaded.generatedAt >= before)
})

test('v1.1.9 project naming: manifest is canonical, state mirrors it, registration/rename sync both, duplicates allowed', async () => {
  const { coordinator, store, pk } = await coordinatorFor()
  const work = tempDir()
  const dir = join(work, 'folder-name')
  mkdirSync(dir)
  await pk.ensureInit(dir, { name: 'folder-name' })

  const reg = await coordinator.registerProject(dir, '初始项目名')
  assert.equal(reg.result.created, true)
  assert.equal(reg.result.project.name, '初始项目名')
  assert.equal(readProjectYaml(dir).name, '初始项目名')
  assert.equal(coordinator.getOverview ? (await coordinator.getOverview(dir)).manifest.name : '', '初始项目名')
  let listed = (await coordinator.listProjects()).find(p => p.workspacePath.toLowerCase() === dir.toLowerCase())
  assert.equal(listed.name, '初始项目名')

  // Rename changes the display name and manifest, never the on-disk folder.
  const renamed = await coordinator.renameProject(dir, '新名字')
  assert.equal(renamed.result.project.name, '新名字')
  assert.equal(readProjectYaml(dir).name, '新名字')
  assert.ok(existsSync(dir), 'workspace directory stays at the original path')
  assert.equal(existsSync(join(work, '新名字')), false)
  assert.ok(existsSync(join(dir, '.project', 'SUMMARY.md')))
  assert.match(readFileSync(join(dir, '.project', 'SUMMARY.md'), 'utf8'), /新名字/)
  listed = (await coordinator.listProjects()).find(p => p.workspacePath.toLowerCase() === dir.toLowerCase())
  assert.equal(listed.name, '新名字')
  const snap = await store.snapshot()
  assert.equal(snap.state.projects.find(p => p.workspacePath.toLowerCase() === dir.toLowerCase()).name, '新名字')

  // Duplicate display names are allowed and distinguished by workspace path.
  const dir2 = join(tempDir(), 'another-folder')
  mkdirSync(dir2)
  await pk.ensureInit(dir2, { name: '另一项目' })
  await coordinator.registerProject(dir2, '新名字')
  const both = (await coordinator.listProjects()).filter(p => p.name === '新名字')
  assert.equal(both.length, 2)
  assert.notEqual(both[0].workspacePath, both[1].workspacePath)
  assert.equal(readProjectYaml(dir2).name, '新名字')

  // Uninitialized workspace keeps its registry name; init writes it into project.yaml.
  const dir3 = join(tempDir(), 'uninit-folder')
  mkdirSync(dir3)
  await coordinator.registerProject(dir3, '先登记的名字')
  let ov3 = await coordinator.getOverview(dir3)
  assert.equal(ov3.initialized, false)
  const init = await coordinator.execute('project.init', { path: dir3 })
  assert.equal(init.project.initialized, true)
  assert.equal(init.project.manifest.name, '先登记的名字')
  assert.equal(readProjectYaml(dir3).name, '先登记的名字')
  assert.match(init.project.summary, /先登记的名字/)
  ov3 = await coordinator.getOverview(dir3)
  assert.equal(ov3.manifest.name, '先登记的名字')
})

test('v1.1.9 organize docs: preview is side-effect free, apply backs up, preserves legacy user READMEs + notes verbatim, hides guides', async () => {
  const { coordinator, pk } = await coordinatorFor()
  const dir = tempDir()
  const projectDir = join(dir, '.project')
  mkdirSync(join(projectDir, 'docs'), { recursive: true })
  mkdirSync(join(projectDir, 'features'), { recursive: true })
  mkdirSync(join(projectDir, 'issues'), { recursive: true })
  mkdirSync(join(projectDir, 'plans'), { recursive: true })
  mkdirSync(join(projectDir, 'decisions'), { recursive: true })
  mkdirSync(join(projectDir, 'tasks'), { recursive: true })
  const custom = '## 项目专属规则\n\n- 必须保留这句话。\n- 第二行 **原文**。'
  const oldReadme = '# .project\n\n0 旧模板标题\n\n' + custom + '\n\n## 旧模板尾部\n\n普通规则。\n'
  const oldYaml = 'name: 旧项目\ndescription: 旧描述\n'
  const oldDocs = '# 用户自己的 docs 索引\n\n请先看这里，这是用户资料，不是系统指南。\n'
  const taskText = '---\nid: T-001\ntitle: 旧任务\nstatus: todo\n---\n\n# 旧任务\n\n旧格式正文保留。\n'
  writeFileSync(join(projectDir, 'README.md'), oldReadme, 'utf8')
  writeFileSync(join(projectDir, 'project.yaml'), oldYaml, 'utf8')
  writeFileSync(join(projectDir, 'docs', 'README.md'), oldDocs, 'utf8')
  writeFileSync(join(projectDir, 'tasks', 'T-001-old.md'), taskText, 'utf8')
  await coordinator.registerProject(dir, '旧项目')

  let called = 0
  const suggest = async args => {
    called += 1
    assert.equal(args.oldReadme, oldReadme)
    assert.equal(args.newTemplate, PROJECT_README_TEMPLATE)
    assert.equal(args.existingNotes, '')
    return { suggestion: { customContent: custom }, model: { label: 'Fake / Default', provider: 'fake', model: 'default' } }
  }
  const preview = await coordinator.previewOrganizeDocs(dir, suggest)
  assert.equal(called, 1)
  assert.equal(preview.templateVersion, 0)
  assert.equal(preview.templateLatest, PROJECT_TEMPLATE_VERSION)
  assert.equal(preview.templateOutdated, true)
  assert.equal(preview.notesAdded, custom)
  assert.equal(preview.notesNext, custom)
  assert.equal(preview.notesCurrent, '')
  assert.equal(preview.model.label, 'Fake / Default')
  assert.equal(preview.guides.docs.legacyUserFile, true)
  assert.deepEqual(preview.legacyUserReadmes, ['docs/README.md'])
  // Preview must not touch project files or create SUMMARY/guides.
  assert.equal(readFileSync(join(projectDir, 'README.md'), 'utf8'), oldReadme)
  assert.equal(readFileSync(join(projectDir, 'project.yaml'), 'utf8'), oldYaml)
  assert.equal(existsSync(join(projectDir, 'features', 'README.md')), false)
  assert.equal(existsSync(join(projectDir, 'SUMMARY.md')), false)

  const applied = await coordinator.applyOrganizeDocs(dir, preview.previewId)
  assert.equal(applied.project.manifest.name, '旧项目')
  assert.equal(applied.project.manifest.templateVersion, PROJECT_TEMPLATE_VERSION)
  assert.equal(applied.project.manifest.notes, custom)
  assert.equal(applied.project.templateOutdated, false)
  assert.equal(applied.result.notes, custom)
  assert.match(applied.result.backupDir, /^\.project\/\.backup\/organize-/)
  assert.equal(readFileSync(join(projectDir, 'README.md'), 'utf8'), PROJECT_README_TEMPLATE)
  assert.equal(readFileSync(join(projectDir, 'tasks', 'T-001-old.md'), 'utf8'), taskText, 'old business docs are not batch-rewritten')
  for (const kind of PROJECT_GUIDE_KINDS) assert.equal(readFileSync(join(projectDir, kind, 'README.md'), 'utf8'), projectGuideContent(kind))
  const yaml = readProjectYaml(dir)
  assert.equal(Number(yaml.templateVersion), PROJECT_TEMPLATE_VERSION)
  assert.equal(yaml.notes, custom)
  assert.equal(yaml.name, '旧项目')
  const summary = readFileSync(join(projectDir, 'SUMMARY.md'), 'utf8')
  assert.ok(summary.includes(custom))
  const backupAbs = join(dir, applied.result.backupDir)
  assert.equal(readFileSync(join(backupAbs, 'README.md'), 'utf8'), oldReadme)
  assert.equal(readFileSync(join(backupAbs, 'project.yaml'), 'utf8'), oldYaml)
  assert.equal(readFileSync(join(backupAbs, 'docs', 'README.md'), 'utf8'), oldDocs)
  // The legacy user README becomes a visible user doc rather than being lost.
  const moved = applied.result.movedLegacyFiles.find(x => x.from === 'docs/README.md')
  assert.ok(moved)
  assert.match(moved.to, /^docs\/README-user-/)
  assert.equal(readFileSync(join(projectDir, 'docs', moved.to.split('/').slice(1).join('/')), 'utf8'), oldDocs)
  assert.equal(applied.project.files.some(f => f.path.endsWith('/README.md')), false)
  assert.equal(applied.project.items.docs.some(d => d.file === 'docs/README.md'), false)
  assert.equal(applied.project.items.docs.some(d => d.file === 'T-001-old.md'), false)
  assert.ok(applied.project.items.docs.some(d => d.file === moved.to), 'moved legacy README is visible as user doc')

  // Stale preview after a file change is rejected instead of overwriting the change.
  const preview2 = await coordinator.previewOrganizeDocs(dir, async () => { throw new Error('AI should not be called when README already matches the latest template') })
  writeFileSync(join(projectDir, 'project.yaml'), readFileSync(join(projectDir, 'project.yaml'), 'utf8') + '# changed after preview\n', 'utf8')
  await assertCode(() => coordinator.applyOrganizeDocs(dir, preview2.previewId), 'organize_preview_stale')
  assert.equal(readProjectYaml(dir).notes, custom, 'stale apply did not write')
})

test('v1.1.9 organize docs preview merges new verbatim content after existing notes without duplicating it', async () => {
  const { coordinator, pk } = await coordinatorFor()
  const dir = tempDir()
  await pk.ensureInit(dir, { name: '笔记项目' })
  await pk.setProjectNotes(dir, '已有笔记原话')
  const oldReadme = '# .project\n\n旧模板\n\n仅用户添加的补充。\n'
  writeFileSync(join(dir, '.project', 'README.md'), oldReadme, 'utf8')
  // downgrade version to simulate an old template
  const yamlText = readFileSync(join(dir, '.project', 'project.yaml'), 'utf8').replace(/^templateVersion:.*$/m, 'templateVersion: 0')
  writeFileSync(join(dir, '.project', 'project.yaml'), yamlText, 'utf8')
  await coordinator.registerProject(dir, '笔记项目')
  const preview = await coordinator.previewOrganizeDocs(dir, async args => {
    assert.equal(args.existingNotes, '已有笔记原话')
    return { suggestion: { customContent: '仅用户添加的补充。' }, model: null }
  })
  assert.equal(preview.notesNext, '已有笔记原话\n\n仅用户添加的补充。')
  const applied = await coordinator.applyOrganizeDocs(dir, preview.previewId)
  assert.equal(applied.project.manifest.notes, '已有笔记原话\n\n仅用户添加的补充。')
  assert.ok(applied.project.summary.includes('已有笔记原话\n\n仅用户添加的补充。'))
})

test('v1.1.9 project organizer AI uses the DSH default model, validates verbatim excerpts, and reports unavailable', async () => {
  const messages = []
  const ctx = {
    get(name) {
      if (name === 'modelController') return { catalog: async () => ({ groups: [{ id: 'p', name: 'Provider', models: [{ id: 'm', name: 'Default' }] }], default: { provider: 'p', model: 'm' } }) }
      if (name === 'llm') return { async *stream(options) { messages.push(options); yield { type: 'text-delta', text: '```json\n{"customContent":"用户原话"}\n```' }; yield { type: 'finish', reason: { kind: 'end' } } } }
      return null
    },
  }
  const out = await generateProjectOrganizeSuggestion({ ctx, oldReadme: '模板\n\n用户原话\n', newTemplate: '模板', existingNotes: '' })
  assert.equal(out.suggestion.customContent, '用户原话')
  assert.equal(out.model.provider, 'p')
  assert.equal(out.model.model, 'm')
  assert.equal(messages[0].provider, 'p')
  assert.equal(messages[0].model, 'm')

  const badCtx = {
    get(name) {
      if (name === 'modelController') return { catalog: async () => ({ groups: [{ id: 'p', name: 'Provider', models: [{ id: 'm', name: 'Default' }] }], default: { provider: 'p', model: 'm' } }) }
      if (name === 'llm') return { async *stream() { yield { type: 'text-delta', text: '{"customContent":"AI 改写后的假原话"}' }; yield { type: 'finish', reason: { kind: 'end' } } } }
      return null
    },
  }
  await assertCode(() => generateProjectOrganizeSuggestion({ ctx: badCtx, oldReadme: '模板\n\n真正的用户原话', newTemplate: '模板', existingNotes: '' }), 'ai_invalid_response')
  await assertCode(() => generateProjectOrganizeSuggestion({ ctx: null, oldReadme: 'x', newTemplate: 'y' }), 'ai_unavailable')
  assert.deepEqual(parseProjectOrganizeSuggestion('```json\n{"customContent":"原文"}\n```'), { customContent: '原文' })
  assert.equal(parseProjectOrganizeSuggestion('not json'), null)
})

test('v1.1.9 organize endpoints: POST preview calls the organizer AI, POST apply writes only after confirmation, GET is rejected', async () => {
  const { store, coordinator } = await coordinatorFor()
  const dir = tempDir()
  mkdirSync(join(dir, '.project'), { recursive: true })
  for (const kind of PROJECT_GUIDE_KINDS) mkdirSync(join(dir, '.project', kind), { recursive: true })
  const custom = '项目 API 整理保留原话。'
  const oldReadme = '# 旧 README\n\n' + custom + '\n'
  writeFileSync(join(dir, '.project', 'README.md'), oldReadme, 'utf8')
  writeFileSync(join(dir, '.project', 'project.yaml'), 'name: API 项目\n', 'utf8')
  await coordinator.registerProject(dir, 'API 项目')
  let aiCalls = 0
  const handler = createApiHandler(store, {
    logger: { warn() {} }, projects: coordinator,
    projectOrganizeAi: async args => {
      aiCalls += 1
      assert.equal(args.oldReadme, oldReadme)
      return { suggestion: { customContent: custom }, model: { label: 'Fake / Default', provider: 'fake', model: 'default' } }
    },
  })
  const rejected = await callHandler(handler, { method: 'GET', url: '/dsh-crew/api/project/organize' })
  assert.equal(rejected.status, 405)
  const previewRes = await callHandler(handler, { url: '/dsh-crew/api/project/organize', body: { path: dir } })
  assert.equal(previewRes.status, 200, JSON.stringify(previewRes.json))
  assert.equal(aiCalls, 1)
  assert.equal(previewRes.json.preview.notesAdded, custom)
  assert.equal(readFileSync(join(dir, '.project', 'README.md'), 'utf8'), oldReadme, 'preview does not write')
  const applyRes = await callHandler(handler, {
    url: '/dsh-crew/api/project/organize/apply',
    body: { path: dir, previewId: previewRes.json.preview.previewId },
  })
  assert.equal(applyRes.status, 200, JSON.stringify(applyRes.json))
  assert.equal(applyRes.json.project.manifest.templateVersion, PROJECT_TEMPLATE_VERSION)
  assert.equal(applyRes.json.project.manifest.notes, custom)
  assert.equal(readFileSync(join(dir, '.project', 'README.md'), 'utf8'), PROJECT_README_TEMPLATE)
  assert.ok(existsSync(join(dir, applyRes.json.result.backupDir, 'README.md')))
  // Reusing the consumed preview is rejected.
  const again = await callHandler(handler, {
    url: '/dsh-crew/api/project/organize/apply',
    body: { path: dir, previewId: previewRes.json.preview.previewId },
  })
  assert.equal(again.status, 404)
  assert.equal(again.json.error.code, 'organize_preview_not_found')
})

test('v1.1.9 applyOrganizedDocs requires the complete exact preview hash set (empty/partial/extra maps are rejected)', async () => {
  const f = await legacyProjectForOrganize('哈希校验项目')
  const inspect = await f.pk.inspectOrganizeDocs(f.dir)
  const preview = await f.coordinator.previewOrganizeDocs(f.dir, f.suggest)
  const missingOne = { ...inspect.hashes }
  delete missingOne['features/README.md']
  const extra = { ...inspect.hashes, 'unexpected.md': 'abc' }
  for (const bad of [{}, missingOne, extra]) {
    await assertCode(() => f.pk.applyOrganizedDocs(f.dir, { notes: f.custom, expectedHashes: bad }), 'organize_preview_invalid')
    assert.equal(readFileSync(join(f.projectDir, 'README.md'), 'utf8'), f.oldReadme)
    assert.equal(readFileSync(join(f.projectDir, 'project.yaml'), 'utf8'), f.oldYaml)
    assert.equal(existsSync(join(f.projectDir, '.backup')), false)
  }
  await assertCode(() => f.pk.applyOrganizedDocs(f.dir, { notes: f.custom, expectedHashes: [] }), 'organize_preview_required')
  await assertCode(() => f.pk.applyOrganizedDocs(f.dir, { notes: f.custom }), 'organize_preview_required')
  // The skipped invalid attempts did not consume the valid preview.
  const applied = await f.coordinator.applyOrganizeDocs(f.dir, preview.previewId)
  assert.equal(applied.project.manifest.templateVersion, PROJECT_TEMPLATE_VERSION)
  assert.equal(applied.project.manifest.notes, f.custom)
})

test('v1.1.9 organize refuses junctioned .backup or guide directories without writing outside .project', async (t) => {
  const f = await legacyProjectForOrganize('备份越界项目')
  const preview = await f.coordinator.previewOrganizeDocs(f.dir, f.suggest)
  const outside = join(tempDir(), 'outside-backup')
  mkdirSync(outside, { recursive: true })
  let linked = false
  try { symlinkSync(outside, join(f.projectDir, '.backup'), 'junction'); linked = true } catch { /* platform may forbid links */ }
  if (!linked) { t.skip('junction creation is not permitted in this environment'); return }
  await assertCode(() => f.coordinator.applyOrganizeDocs(f.dir, preview.previewId), 'symlink_not_allowed')
  assert.deepEqual(readdirSync(outside), [], 'backup content must not escape to the junction target')
  assert.equal(readFileSync(join(f.projectDir, 'README.md'), 'utf8'), f.oldReadme)
  assert.equal(readFileSync(join(f.projectDir, 'project.yaml'), 'utf8'), f.oldYaml)
  assert.equal(readFileSync(join(f.projectDir, 'docs', 'README.md'), 'utf8'), f.oldDocs)
  assert.equal(existsSync(join(f.projectDir, 'features', 'README.md')), false)

  const g = await legacyProjectForOrganize('目录越界项目')
  const preview2 = await g.coordinator.previewOrganizeDocs(g.dir, g.suggest)
  const outFeatures = join(tempDir(), 'outside-features')
  mkdirSync(outFeatures, { recursive: true })
  await fsp.rm(join(g.projectDir, 'features'), { recursive: true, force: true })
  symlinkSync(outFeatures, join(g.projectDir, 'features'), 'junction')
  await assertCode(() => g.coordinator.applyOrganizeDocs(g.dir, preview2.previewId), 'symlink_not_allowed')
  assert.deepEqual(readdirSync(outFeatures), [], 'guide writes must not escape through a junctioned kind directory')
  assert.equal(readFileSync(join(g.projectDir, 'README.md'), 'utf8'), g.oldReadme)
  assert.equal(readFileSync(join(g.projectDir, 'project.yaml'), 'utf8'), g.oldYaml)
  assert.equal(existsSync(join(g.projectDir, '.backup')), false)
})

test('v1.1.9 organize apply rolls back guides/README/moved legacy docs when a later write fails, then retries cleanly', async () => {
  const f = await legacyProjectForOrganize('回滚事务项目')
  const preview = await f.coordinator.previewOrganizeDocs(f.dir, f.suggest)
  const summaryPath = join(f.projectDir, 'SUMMARY.md')
  const summaryBefore = existsSync(summaryPath) ? readFileSync(summaryPath, 'utf8') : null
  const originalRename = fsp.rename
  let injected = false
  fsp.rename = async (from, to) => {
    const normalized = String(to).replace(/\\/g, '/')
    if (!injected && normalized.endsWith('/.project/project.yaml')) {
      injected = true
      const err = new Error('injected organize project.yaml write failure')
      err.code = 'EIO'
      throw err
    }
    return originalRename(from, to)
  }
  let failure = null
  try {
    await assert.rejects(
      () => f.coordinator.applyOrganizeDocs(f.dir, preview.previewId),
      err => { failure = err; return /injected organize project.yaml write failure/.test(String(err && err.message)) },
    )
  } finally {
    fsp.rename = originalRename
  }
  assert.ok(injected, 'the injected failure actually fired')
  assert.equal(failure.rollbackFailures, undefined, 'rollback itself completed without failures')
  assert.equal(readFileSync(join(f.projectDir, 'README.md'), 'utf8'), f.oldReadme, 'root README restored')
  assert.equal(readFileSync(join(f.projectDir, 'project.yaml'), 'utf8'), f.oldYaml, 'project.yaml preserved')
  assert.equal(readFileSync(join(f.projectDir, 'docs', 'README.md'), 'utf8'), f.oldDocs, 'legacy docs README moved back')
  assert.deepEqual(readdirSync(join(f.projectDir, 'docs')), ['README.md'], 'no README-user-* file remains after rollback')
  for (const kind of PROJECT_GUIDE_KINDS) {
    assert.equal(existsSync(join(f.projectDir, kind, 'README.md')), kind === 'docs', `guide rollback for ${kind}`)
  }
  assert.equal(existsSync(join(f.projectDir, '.backup')), false, 'partial backup tree is removed after a full rollback')
  assert.equal(existsSync(summaryPath) ? readFileSync(summaryPath, 'utf8') : null, summaryBefore, 'SUMMARY restored to its prior state')
  // The preview was not consumed by the failed attempt; after rollback the
  // same preview can be retried and commits successfully.
  const applied = await f.coordinator.applyOrganizeDocs(f.dir, preview.previewId)
  assert.equal(applied.project.manifest.templateVersion, PROJECT_TEMPLATE_VERSION)
  assert.equal(applied.project.manifest.notes, f.custom)
  assert.equal(readFileSync(join(f.projectDir, 'README.md'), 'utf8'), PROJECT_README_TEMPLATE)
  assert.match(applied.project.summary, /回滚事务项目专属规则/)
  const moved = applied.result.movedLegacyFiles.find(m => m.from === 'docs/README.md')
  assert.ok(moved && existsSync(join(f.projectDir, moved.to)))
})

test('v1.1.9 init rejects a junctioned guide directory before writing; atomic writes remove temp files after a writeFile failure', async (t) => {
  const work = tempDir()
  const dir = join(work, 'init-junction-project')
  mkdirSync(join(dir, '.project'), { recursive: true })
  const outside = join(tempDir(), 'outside-init-features')
  mkdirSync(outside, { recursive: true })
  let linked = false
  try { symlinkSync(outside, join(dir, '.project', 'features'), 'junction'); linked = true } catch { /* platform may forbid links */ }
  if (!linked) { t.skip('junction creation is not permitted in this environment'); return }
  const pk = new ProjectKnowledge()
  await assertCode(() => pk.ensureInit(dir, { name: '初始化越界项目' }), 'symlink_not_allowed')
  assert.deepEqual(readdirSync(outside), [], 'init must not create features/README.md outside .project')
  assert.equal(existsSync(join(dir, '.project', 'features', 'README.md')), false)
  // It must also not have proceeded to write README/project.yaml or guides
  // after discovering the junction (all kind dirs are preflighted first).
  assert.equal(existsSync(join(dir, '.project', 'README.md')), false)
  assert.equal(existsSync(join(dir, '.project', 'project.yaml')), false)
  assert.equal(existsSync(join(dir, '.project', 'issues', 'README.md')), false)

  const clean = tempDir()
  const pk2 = new ProjectKnowledge()
  await pk2.ensureInit(clean, { name: '原子写清理项目' })
  const yamlPath = join(clean, '.project', 'project.yaml')
  const before = readFileSync(yamlPath, 'utf8')
  const originalWriteFile = fsp.writeFile
  let injected = false
  fsp.writeFile = async (file, data, encoding) => {
    if (!injected && String(file).replace(/\\/g, '/').includes('/.project/project.yaml.tmp-')) {
      injected = true
      await originalWriteFile(file, data, encoding)
      throw Object.assign(new Error('injected writeFile failure'), { code: 'ENOSPC' })
    }
    return originalWriteFile(file, data, encoding)
  }
  try {
    await assert.rejects(() => pk2.setProjectNotes(clean, '不应写入的笔记'), /injected writeFile failure/)
  } finally {
    fsp.writeFile = originalWriteFile
  }
  assert.ok(injected)
  assert.equal(readFileSync(yamlPath, 'utf8'), before, 'project.yaml is unchanged after the failed atomic write')
  const names = readdirSync(join(clean, '.project'))
  assert.equal(names.some(n => n.includes('.tmp-')), false, 'a failed writeFile leaves no temp file behind')
})

test('v1.1.9 scan and manifest paths reject junctioned kind directories and symlinked project.yaml without reading/writing outside', async (t) => {
  const pk = new ProjectKnowledge()
  const dir = tempDir()
  await pk.ensureInit(dir, { name: '扫描越界项目' })
  const outside = join(tempDir(), 'outside-kind-sentinel')
  mkdirSync(outside, { recursive: true })
  const secretFile = join(outside, 'SECRET.md')
  writeFileSync(secretFile, '---\nid: I-999\ntitle: EXTERNAL_SECRET\n---\n\nOUTSIDE_KIND_SENTINEL\n', 'utf8')
  await fsp.rm(join(dir, '.project', 'features'), { recursive: true, force: true })
  let linked = false
  try { symlinkSync(outside, join(dir, '.project', 'features'), 'junction'); linked = true } catch { /* platform may forbid links */ }
  if (!linked) { t.skip('junction creation is not permitted in this environment'); return }
  await assertCode(() => pk.overview(dir), 'symlink_not_allowed')
  assert.equal(readFileSync(secretFile, 'utf8').includes('OUTSIDE_KIND_SENTINEL'), true)

  // Organizer preview must reject before calling AI or reading the external
  // junction target (the validation now runs before walk / allKindFiles).
  const f = await legacyProjectForOrganize('扫描整理越界项目')
  const outside2 = join(tempDir(), 'outside-organize-kind-sentinel')
  mkdirSync(outside2, { recursive: true })
  writeFileSync(join(outside2, 'SECRET.md'), 'OUTSIDE_ORGANIZE_SENTINEL', 'utf8')
  await fsp.rm(join(f.projectDir, 'features'), { recursive: true, force: true })
  symlinkSync(outside2, join(f.projectDir, 'features'), 'junction')
  let aiCalls = 0
  await assertCode(() => f.coordinator.previewOrganizeDocs(f.dir, async () => { aiCalls += 1; throw new Error('AI must not be called') }), 'symlink_not_allowed')
  assert.equal(aiCalls, 0)
  assert.deepEqual(readdirSync(outside2), ['SECRET.md'])
  assert.equal(existsSync(join(f.projectDir, '.backup')), false)

  // project.yaml as a junction to an external directory must not be read or
  // overwritten by overview, notes editing or rename (all use #resolveSafe).
  const dir2 = tempDir()
  const pk2 = new ProjectKnowledge()
  await pk2.ensureInit(dir2, { name: '清单越界项目' })
  const outsideYamlDir = join(tempDir(), 'outside-manifest')
  mkdirSync(outsideYamlDir, { recursive: true })
  const outsideYamlFile = join(outsideYamlDir, 'secret.txt')
  const sentinel = 'OUTSIDE_MANIFEST_SECRET\n'
  writeFileSync(outsideYamlFile, sentinel, 'utf8')
  await fsp.rm(join(dir2, '.project', 'project.yaml'))
  symlinkSync(outsideYamlDir, join(dir2, '.project', 'project.yaml'), 'junction')
  await assertCode(() => pk2.overview(dir2), 'symlink_not_allowed')
  await assertCode(() => pk2.setProjectNotes(dir2, 'OUTSIDE_WRITE'), 'symlink_not_allowed')
  await assertCode(() => pk2.setManifestName(dir2, 'OUTSIDE_RENAME'), 'symlink_not_allowed')
  assert.equal(readFileSync(outsideYamlFile, 'utf8'), sentinel)
})

test('v1.1.9 organize preview fingerprint distinguishes a missing file from an existing empty file', async () => {
  const f = await legacyProjectForOrganize('空文件哈希项目')
  const inspectBefore = await f.pk.inspectOrganizeDocs(f.dir)
  assert.equal(inspectBefore.guides.features.exists, false)
  const preview = await f.coordinator.previewOrganizeDocs(f.dir, f.suggest)
  // Creating an empty file where preview saw a missing guide must invalidate
  // the preview even though both contents hash to the empty digest.
  writeFileSync(join(f.projectDir, 'features', 'README.md'), '', 'utf8')
  const inspectAfter = await f.pk.inspectOrganizeDocs(f.dir)
  assert.notEqual(inspectAfter.hashes['features/README.md'], inspectBefore.hashes['features/README.md'])
  await assertCode(() => f.coordinator.applyOrganizeDocs(f.dir, preview.previewId), 'organize_preview_stale')
  assert.equal(readFileSync(join(f.projectDir, 'README.md'), 'utf8'), f.oldReadme)
  assert.equal(readFileSync(join(f.projectDir, 'project.yaml'), 'utf8'), f.oldYaml)
  assert.equal(readFileSync(join(f.projectDir, 'features', 'README.md'), 'utf8'), '')
})

test('v1.1.9 internal junctions/reparse aliases are rejected by overview, init, organize and backup paths', async (t) => {
  // 1) A kind directory junction whose target is another real directory inside
  // the same .project (internal alias). realpath stays inside the project, so
  // this must rely on explicit link/reparse detection.
  const pk = new ProjectKnowledge()
  const dir = tempDir()
  await pk.ensureInit(dir, { name: '内部别名项目' })
  const projectDir = join(dir, '.project')
  writeFileSync(join(projectDir, 'docs', 'MARKER.md'), 'INTERNAL_ALIAS_SENTINEL', 'utf8')
  await fsp.rm(join(projectDir, 'features'), { recursive: true, force: true })
  let linked = false
  try { symlinkSync(join(projectDir, 'docs'), join(projectDir, 'features'), 'junction'); linked = true } catch { /* platform may forbid links */ }
  if (!linked) { t.skip('junction creation is not permitted in this environment'); return }
  await assertCode(() => pk.overview(dir), 'symlink_not_allowed')
  await assertCode(() => pk.ensureInit(dir, { name: '内部别名项目' }), 'symlink_not_allowed')

  // 2) Organizer preview on an internal kind-directory alias must reject before
  // walking/reading the alias and before calling the AI.
  const f = await legacyProjectForOrganize('内部整理别名项目')
  await fsp.rm(join(f.projectDir, 'features'), { recursive: true, force: true })
  symlinkSync(join(f.projectDir, 'docs'), join(f.projectDir, 'features'), 'junction')
  let aiCalls = 0
  await assertCode(() => f.coordinator.previewOrganizeDocs(f.dir, async () => { aiCalls += 1; throw new Error('AI must not be called') }), 'symlink_not_allowed')
  assert.equal(aiCalls, 0)
  assert.equal(readFileSync(join(f.projectDir, 'docs', 'README.md'), 'utf8'), f.oldDocs)
  assert.equal(existsSync(join(f.projectDir, '.backup')), false)

  // 3) A pre-existing .backup alias pointing to an internal kind directory:
  // overview, init, a fresh organize preview and applying an earlier preview
  // must all fail without writing into the alias target.
  const b = await legacyProjectForOrganize('内部备份别名项目')
  const backupPreview = await b.coordinator.previewOrganizeDocs(b.dir, b.suggest)
  symlinkSync(join(b.projectDir, 'docs'), join(b.projectDir, '.backup'), 'junction')
  await assertCode(() => b.pk.overview(b.dir), 'symlink_not_allowed')
  await assertCode(() => b.pk.ensureInit(b.dir, { name: '内部备份别名项目' }), 'symlink_not_allowed')
  await assertCode(() => b.coordinator.previewOrganizeDocs(b.dir, async () => { throw new Error('AI must not be called') }), 'symlink_not_allowed')
  await assertCode(() => b.coordinator.applyOrganizeDocs(b.dir, backupPreview.previewId), 'symlink_not_allowed')
  assert.equal(readFileSync(join(b.projectDir, 'docs', 'README.md'), 'utf8'), b.oldDocs)
  assert.deepEqual(readdirSync(join(b.projectDir, 'docs')).sort(), ['README.md'])
  assert.equal(readFileSync(join(b.projectDir, 'README.md'), 'utf8'), b.oldReadme)
  assert.equal(readFileSync(join(b.projectDir, 'project.yaml'), 'utf8'), b.oldYaml)
})
