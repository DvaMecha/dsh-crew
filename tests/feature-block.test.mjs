// Feature blocks ("功能块"): structured fields, versions/archiving and legacy parsing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import fsp from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ProjectKnowledge } from '../src/host/project.js'
import { splitFrontmatter } from '../src/host/project-format.js'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('feature blocks: saveFeature writes title, version, module tags, summary, files, related refs and body sections', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-feature-'))
  const pk = new ProjectKnowledge()
  await pk.ensureInit(dir, { name: '功能块测试' })
  const saved = await pk.saveFeature(dir, {
    title: '项目工作区列表可收起',
    version: 'v1.2',
    modules: ['项目页', '布局'],
    summary: '左侧项目工作区列表支持收起与展开。',
    files: ['src/client/projects-host.js', 'src/client/styles.js'],
    related: ['P-001', 'T-009'],
    description: '点击收起按钮后左侧工作区列表变为窄轨道，点击展开恢复。',
    implementation: 'HostProjectsView 保存 listCollapsed 状态，并用 localStorage 记忆。',
    relatedContent: '关联方案 P-001 与任务 T-009。',
    notes: '收起时仍保留添加工作区与展开入口，避免用户无法操作。',
  })
  assert.equal(saved.id, 'F-001')
  assert.equal(saved.file, 'features/F-001-项目工作区列表可收起.md')
  assert.equal(saved.created, true)
  assert.equal(saved.version, '1.2')
  assert.equal(saved.status, 'done')
  assert.deepEqual(saved.modules, ['项目页', '布局'])
  const text = readFileSync(join(dir, '.project', saved.file), 'utf8')
  const parsed = splitFrontmatter(text)
  assert.equal(parsed.data.id, 'F-001')
  assert.equal(parsed.data.title, '项目工作区列表可收起')
  assert.equal(parsed.data.status, 'done')
  assert.equal(parsed.data.version, '1.2')
  assert.deepEqual(parsed.data.modules, ['项目页', '布局'])
  assert.equal(parsed.data.summary, '左侧项目工作区列表支持收起与展开。')
  assert.deepEqual(parsed.data.files, ['src/client/projects-host.js', 'src/client/styles.js'])
  assert.deepEqual(parsed.data.related, ['P-001', 'T-009'])
  assert.equal(parsed.data.supersedes, undefined)
  for (const heading of ['功能描述', '实现方法', '关联内容', '处理说明']) assert.match(parsed.body, new RegExp(`## ${heading}`))
  assert.match(parsed.body, /点击收起按钮后左侧工作区列表变为窄轨道/)
  assert.match(parsed.body, /localStorage 记忆/)
  assert.match(parsed.body, /收起时仍保留添加工作区/)

  const ov = await pk.overview(dir)
  assert.equal(ov.counts.features, 1)
  const feature = ov.items.features[0]
  assert.equal(feature.id, 'F-001')
  assert.equal(feature.version, '1.2')
  assert.deepEqual(feature.modules, ['项目页', '布局'])
  assert.equal(feature.summary, '左侧项目工作区列表支持收起与展开。')
  assert.deepEqual(feature.files, ['src/client/projects-host.js', 'src/client/styles.js'])
  assert.deepEqual(feature.related, ['P-001', 'T-009'])
  assert.deepEqual(feature.supersedes, [])
  assert.equal(feature.archived, false)
  assert.match(feature.description, /点击收起按钮/)
  assert.match(feature.implementation, /HostProjectsView/)
  assert.match(feature.relatedContent, /P-001/)
  assert.match(feature.notes, /展开入口/)
  assert.deepEqual(feature.sections.map(s => s.title), ['功能描述', '实现方法', '关联内容', '处理说明'])
  assert.match(ov.summary, /功能（1）[\s\S]*F-001 项目工作区列表可收起[\s\S]*v1\.2[\s\S]*项目页 \/ 布局/)
})

test('feature versions: supersedes records the old version and archives it; self/unknown refs are rejected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-feature-versions-'))
  const pk = new ProjectKnowledge()
  await pk.ensureInit(dir, { name: '功能版本测试' })
  const v1 = await pk.saveFeature(dir, {
    title: '项目工作区删除', version: '1', modules: ['项目'], summary: '第一版只登记删除。',
    description: '第一版功能描述', implementation: '第一版实现方法',
  })
  const v2 = await pk.saveFeature(dir, {
    title: '项目工作区删除', version: '2', modules: ['项目', '侧栏'], summary: '第二版增加侧栏菜单入口。',
    description: '第二版功能描述', implementation: '第二版实现方法', notes: '侧栏菜单共用同一 Host 命令。',
    supersedes: [v1.id],
  })
  assert.equal(v2.id, 'F-002')
  assert.deepEqual(v2.supersedes, ['F-001'])
  assert.deepEqual(v2.archived, ['F-001'])
  const oldParsed = splitFrontmatter(readFileSync(join(dir, '.project', v1.file), 'utf8'))
  assert.equal(oldParsed.data.archived, true)
  assert.equal(oldParsed.data.supersededBy, 'F-002')
  assert.match(String(oldParsed.data.archivedAt), /^\d{4}-\d{2}-\d{2}$/)
  assert.match(oldParsed.body, /第一版功能描述/, 'old version body is retained')
  const newParsed = splitFrontmatter(readFileSync(join(dir, '.project', v2.file), 'utf8'))
  assert.deepEqual(newParsed.data.supersedes, ['F-001'])
  assert.equal(newParsed.data.archived, undefined)

  const ov = await pk.overview(dir)
  const oldItem = ov.items.features.find(f => f.id === 'F-001')
  const newItem = ov.items.features.find(f => f.id === 'F-002')
  assert.equal(oldItem.archived, true)
  assert.deepEqual(oldItem.supersededBy, ['F-002'])
  assert.deepEqual(newItem.supersedes, ['F-001'])
  assert.equal(ov.counts.features, 1, 'archived old versions are not counted')
  assert.match(ov.summary, /## 功能（1）/)
  assert.match(ov.summary, /F-002 项目工作区删除/)
  assert.doesNotMatch(ov.summary, /features\/F-001-/)
  // Full file list still shows the archived file for audit/read tools.
  assert.ok(ov.files.some(f => f.path === v1.file))

  await assert.rejects(() => pk.saveFeature(dir, { title: '未知旧版本', supersedes: ['F-999'] }), err => err.code === 'feature_supersedes_not_found')
  const filesBefore = ov.files.filter(f => f.kind === 'features').length
  await assert.rejects(() => pk.saveFeature(dir, { title: '未知旧版本2', supersedes: ['F-999'] }), err => err.code === 'feature_supersedes_not_found')
  const ovAfterReject = await pk.overview(dir)
  assert.equal(ovAfterReject.files.filter(f => f.kind === 'features').length, filesBefore, 'rejected supersedes creates no new feature file')
  await assert.rejects(() => pk.saveFeature(dir, { id: v2.id, file: v2.file, title: v2.title || '项目工作区删除', supersedes: [v2.id] }), err => err.code === 'feature_supersedes_self')
})

test('feature update keeps id/file and untouched sections; legacy feature files parse into readable blocks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-feature-edit-'))
  const pk = new ProjectKnowledge()
  await pk.ensureInit(dir, { name: '功能更新测试' })
  const created = await pk.saveFeature(dir, {
    title: '旧标题', version: '1', modules: ['核心'], summary: '旧摘要',
    description: '功能描述正文', implementation: '实现方法正文', relatedContent: '关联正文', notes: '处理说明正文',
  })
  const updated = await pk.saveFeature(dir, { id: created.id, file: created.file, title: '新标题', summary: '新摘要' })
  assert.equal(updated.created, false)
  assert.equal(updated.file, created.file)
  assert.equal(updated.id, created.id)
  const parsed = splitFrontmatter(readFileSync(join(dir, '.project', created.file), 'utf8'))
  assert.equal(parsed.data.title, '新标题')
  assert.equal(parsed.data.summary, '新摘要')
  assert.deepEqual(parsed.data.modules, ['核心'])
  assert.match(parsed.body, /^# 新标题/m)
  assert.match(parsed.body, /功能描述正文/)
  assert.match(parsed.body, /实现方法正文/)
  assert.match(parsed.body, /关联正文/)
  assert.match(parsed.body, /处理说明正文/)

  // Legacy plain-body feature (the original sample fixture) must remain readable.
  const legacyPk = new ProjectKnowledge()
  const legacy = await legacyPk.overview(join(rootDir, 'tests', 'fixtures', 'sample-project'))
  const legacyFeature = legacy.items.features.find(f => f.id === 'F-knowledge-index')
  assert.ok(legacyFeature)
  assert.equal(legacyFeature.title, '项目知识索引与按需读取')
  assert.deepEqual(legacyFeature.modules, [])
  assert.equal(legacyFeature.version, '1')
  assert.match(legacyFeature.summary, /用索引与摘要帮助团队/)
  assert.match(legacyFeature.description, /用索引与摘要帮助团队/)
  assert.deepEqual(legacyFeature.sections, [])
})

test('saveFeature rolls back the new version and every archived target when a later archive write fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-feature-rollback-'))
  const pk = new ProjectKnowledge()
  await pk.ensureInit(dir, { name: '功能回滚测试' })
  const oldA = await pk.saveFeature(dir, { title: '旧功能甲', version: '1', modules: ['项目'], summary: '甲', description: '甲的正文' })
  const oldB = await pk.saveFeature(dir, { title: '旧功能乙', version: '1', modules: ['项目'], summary: '乙', description: '乙的正文' })
  const oldAPath = join(dir, '.project', oldA.file)
  const oldBPath = join(dir, '.project', oldB.file)
  const oldAText = readFileSync(oldAPath, 'utf8')
  const oldBText = readFileSync(oldBPath, 'utf8')
  const oldSummary = readFileSync(join(dir, '.project', 'SUMMARY.md'), 'utf8')
  const featureFilesBefore = readdirSync(join(dir, '.project', 'features')).sort()

  // Inject a deterministic failure into the atomic rename of the SECOND
  // archive target, after the new feature and the first archive write landed.
  const originalRename = fsp.rename
  let failedTarget = ''
  fsp.rename = async (from, to) => {
    if (!failedTarget && String(to) === oldBPath) {
      failedTarget = String(to)
      throw new Error('injected archive write failure')
    }
    return originalRename(from, to)
  }
  try {
    await assert.rejects(
      () => pk.saveFeature(dir, { title: '新版本功能', version: '2', modules: ['项目'], summary: '新版', description: '新版正文', supersedes: [oldA.id, oldB.id] }),
      (err) => err && /injected archive write failure/.test(String(err.message)),
    )
    assert.ok(failedTarget, 'the second archive target write was actually attempted and failed')

    const featureFilesAfter = readdirSync(join(dir, '.project', 'features')).sort()
    assert.deepEqual(featureFilesAfter, featureFilesBefore, 'no new-version file or temp file is left behind')
    assert.equal(readFileSync(oldAPath, 'utf8'), oldAText, 'first archived target is restored exactly')
    assert.equal(readFileSync(oldBPath, 'utf8'), oldBText, 'failed target is unchanged')
    const normalizeSummary = text => text.replace(/# 项目摘要\n\n> 由 dsh-crew 工具生成于 [^\n]*/, '# 项目摘要\n\n> generatedAt')
    assert.equal(normalizeSummary(readFileSync(join(dir, '.project', 'SUMMARY.md'), 'utf8')), normalizeSummary(oldSummary), 'SUMMARY matches the rolled-back feature set')
    const ov = await pk.overview(dir)
    assert.deepEqual(ov.items.features.map(f => ({ id: f.id, archived: f.archived })), [{ id: 'F-001', archived: false }, { id: 'F-002', archived: false }])
  } finally {
    fsp.rename = originalRename
  }
  // The same request succeeds after the transient failure is gone.
  const retried = await pk.saveFeature(dir, { title: '新版本功能', version: '2', modules: ['项目'], summary: '新版', description: '新版正文', supersedes: [oldA.id, oldB.id] })
  assert.equal(retried.id, 'F-003')
  assert.deepEqual(retried.archived, ['F-001', 'F-002'])
  const finalOverview = await pk.overview(dir)
  assert.equal(finalOverview.items.features.find(f => f.id === 'F-003').archived, false)
  assert.deepEqual(finalOverview.items.features.filter(f => f.archived).map(f => f.id).sort(), ['F-001', 'F-002'])
})

test('dropped features stay out of active feature counts and SUMMARY but remain in items for the inactive toggle', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-feature-dropped-'))
  const pk = new ProjectKnowledge()
  await pk.ensureInit(dir, { name: '功能计数测试' })
  await pk.saveFeature(dir, { title: '生效功能', status: 'done', version: '1', modules: ['核心'], summary: '生效', description: '生效描述' })
  const dropped = await pk.saveFeature(dir, { title: '已放弃功能', status: 'dropped', version: '1', modules: ['实验'], summary: '放弃', description: '放弃描述' })
  assert.equal(dropped.status, 'dropped')
  const ov = await pk.overview(dir)
  assert.equal(ov.counts.features, 1, 'overview count uses the same active status set as SUMMARY')
  assert.equal(ov.items.features.length, 2, 'dropped item remains available for UI inactive display')
  assert.equal(ov.items.features.find(f => f.id === dropped.id).status, 'dropped')
  assert.match(ov.summary, /## 功能（1）/)
  assert.match(ov.summary, /生效功能/)
  const featureSection = ov.summary.match(/## 功能（\d+）\n\n([\s\S]*?)(?=\n## |$)/)
  assert.ok(featureSection, 'SUMMARY has a feature section')
  assert.match(featureSection[1], /生效功能/)
  assert.doesNotMatch(featureSection[1], /已放弃功能/, 'SUMMARY feature section lists only active features')
  assert.match(ov.summary, /features\/F-002-已放弃功能\.md/, 'file index still lists the dropped feature file for audit')
})
