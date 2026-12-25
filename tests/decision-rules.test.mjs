// Decision rules: global vs feature-scoped, enforcement levels, manual edit
// and delete. AI-facing restrictions are covered in agents.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectKnowledge } from '../src/host/project.js'
import { splitFrontmatter } from '../src/host/project-format.js'

test('decision rules carry level and global/feature scope; users can manually edit levels, scope, body and delete', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-decision-rules-'))
  const pk = new ProjectKnowledge()
  await pk.ensureInit(dir, { name: '决策规则测试' })
  const featureA = await pk.saveFeature(dir, { title: '登录保护', version: '1', modules: ['安全'], summary: '登录保护' })
  const featureB = await pk.saveFeature(dir, { title: '导出报表', version: '1', modules: ['报表'], summary: '导出报表' })

  const scoped = await pk.appendDecision(dir, {
    title: '登录失败次数限制', body: '同一账号连续失败 5 次后锁定 10 分钟。',
    level: 'strict', scope: 'feature', feature: featureA.id,
  })
  assert.equal(scoped.id, 'D-001')
  assert.equal(scoped.scope, 'feature')
  assert.equal(scoped.feature, 'F-001')
  assert.equal(scoped.level, 'strict')
  const scopedText = readFileSync(join(dir, '.project', scoped.file), 'utf8')
  const scopedMeta = splitFrontmatter(scopedText).data
  assert.equal(scopedMeta.level, 'strict')
  assert.equal(scopedMeta.scope, 'feature')
  assert.equal(scopedMeta.feature, 'F-001')
  assert.equal(scopedMeta.status, 'accepted')
  assert.match(scopedText, /连续失败 5 次/)

  const global = await pk.appendDecision(dir, { title: '提交前先补测试', body: '修复缺陷必须附带回归测试。' })
  assert.equal(global.scope, 'global')
  assert.equal(global.level, 'standard')
  assert.equal(global.feature, '')
  const globalText = readFileSync(join(dir, '.project', global.file), 'utf8')
  assert.equal(splitFrontmatter(globalText).data.level, 'standard')
  assert.equal(splitFrontmatter(globalText).data.scope, 'global')
  assert.doesNotMatch(globalText, /^feature:/m)

  await assert.rejects(() => pk.appendDecision(dir, { title: '非法力度', level: 'boss' }), /决策执行力度无效/)
  await assert.rejects(() => pk.appendDecision(dir, { title: '非法范围', scope: 'team' }), /决策适用范围无效/)
  await assert.rejects(() => pk.appendDecision(dir, { title: '缺少功能', scope: 'feature' }), /功能级决策需要指定关联功能/)
  await assert.rejects(() => pk.appendDecision(dir, { title: '未知功能', scope: 'feature', feature: 'F-999' }), /找不到关联功能/)

  let ov = await pk.overview(dir)
  assert.equal(ov.items.decisions.length, 2)
  const parsedScoped = ov.items.decisions.find(d => d.id === 'D-001')
  assert.equal(parsedScoped.level, 'strict')
  assert.equal(parsedScoped.scope, 'feature')
  assert.equal(parsedScoped.feature, 'F-001')
  assert.match(parsedScoped.content, /锁定 10 分钟/)
  assert.match(ov.summary, /\[严格执行\] D-001 登录失败次数限制 · 功能 F-001/)
  assert.match(ov.summary, /\[规范\] D-002 提交前先补测试/)

  // Manual edit: title, body, level and target feature can all change; the
  // decision keeps its id/file and status.
  const edited = await pk.updateDecision(dir, {
    id: 'D-001', title: '导出访问限制', body: '同一账号 1 分钟内最多导出 3 次。',
    level: 'advisory', scope: 'feature', feature: featureB.id,
  })
  assert.equal(edited.id, 'D-001')
  assert.equal(edited.file, scoped.file)
  assert.equal(edited.level, 'advisory')
  assert.equal(edited.scope, 'feature')
  assert.equal(edited.feature, 'F-002')
  const editedText = readFileSync(join(dir, '.project', scoped.file), 'utf8')
  const editedMeta = splitFrontmatter(editedText).data
  assert.equal(editedMeta.title, '导出访问限制')
  assert.equal(editedMeta.level, 'advisory')
  assert.equal(editedMeta.scope, 'feature')
  assert.equal(editedMeta.feature, 'F-002')
  assert.equal(editedMeta.status, 'accepted')
  assert.equal(splitFrontmatter(editedText).body.includes('# 导出访问限制'), true)
  assert.match(splitFrontmatter(editedText).body, /最多导出 3 次/)
  assert.doesNotMatch(splitFrontmatter(editedText).body, /锁定 10 分钟/)
  await assert.rejects(() => pk.updateDecision(dir, { id: 'D-001', level: 'invalid' }), /决策执行力度无效/)
  await assert.rejects(() => pk.updateDecision(dir, { id: 'D-001', scope: 'team' }), /决策适用范围无效/)
  await assert.rejects(() => pk.updateDecision(dir, { id: 'D-001', scope: 'feature', feature: 'F-999' }), /找不到关联功能/)
  // Rejected edits leave the file untouched.
  assert.match(readFileSync(join(dir, '.project', scoped.file), 'utf8'), /最多导出 3 次/)

  // Switching scope back to global clears the feature reference.
  const globalAgain = await pk.updateDecision(dir, { id: 'D-001', scope: 'global', level: 'strict' })
  assert.equal(globalAgain.scope, 'global')
  assert.equal(globalAgain.feature, '')
  assert.equal(globalAgain.level, 'strict')
  const globalTextAgain = readFileSync(join(dir, '.project', scoped.file), 'utf8')
  assert.doesNotMatch(globalTextAgain, /^feature:/m)
  ov = await pk.overview(dir)
  const reparsed = ov.items.decisions.find(d => d.id === 'D-001')
  assert.equal(reparsed.scope, 'global')
  assert.equal(reparsed.feature, '')
  assert.equal(reparsed.level, 'strict')
  assert.match(reparsed.content, /最多导出 3 次/)

  // Manual deletion removes the file and updates the summary; generic
  // deleteItem still refuses decisions so AI tools cannot delete them.
  await assert.rejects(() => pk.deleteItem(dir, { kind: 'decisions', id: 'D-002' }), /只能手动删除/)
  const deleted = await pk.deleteDecision(dir, { id: 'D-002' })
  assert.equal(deleted.deleted, true)
  assert.equal(existsSync(join(dir, '.project', global.file)), false)
  ov = await pk.overview(dir)
  assert.equal(ov.items.decisions.length, 1)
  assert.equal(ov.counts.decisions, 1)
  assert.doesNotMatch(ov.summary, /提交前先补测试/)
  await assert.rejects(() => pk.deleteDecision(dir, { id: 'D-999' }), /找不到/)
})

test('legacy decisions without level/scope parse as standard global rules', async () => {
  const pk = new ProjectKnowledge()
  const fixture = join(process.cwd(), 'tests', 'fixtures', 'sample-project')
  const ov = await pk.overview(fixture)
  const legacy = ov.items.decisions.find(d => d.id === 'D-001')
  assert.ok(legacy, 'legacy decision is parsed')
  assert.equal(legacy.level, 'standard')
  assert.equal(legacy.scope, 'global')
  assert.equal(legacy.feature, '')
  assert.equal(legacy.status, 'accepted')
  assert.match(legacy.content, /项目正文只保存在 \.project\//)
})
