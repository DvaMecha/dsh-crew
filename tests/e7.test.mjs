// E7: employee package v2 export, backward-compatible import parsing, RS legacy
// adapter, whitelisted CLI snapshot reader (no secrets/read of config files) and
// Host import + memory-file materialization.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CrewStore } from '../src/host/store.js'
import { createTestSeedState as createSeedState } from './support/test-seed.mjs'
import { MemoryStore } from '../src/host/memory.js'
import {
  EMPLOYEE_FORMAT_V2, LIBRARY_FORMAT_V2, RS_BUNDLE_FORMAT, buildEmployeePackage, buildLibraryPackage,
  normalizeImportPayload, previewImportPayload, rsRecordToCrewDraft, safeAvatarDataUrl,
} from '../src/host/employee-format.js'
import { readRsSnapshot } from '../scripts/import-rs.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const TINY_AVATAR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nS8AAAAASUVORK5CYII='

test('E7 employee/library v2 packages are whitelisted and round-trip memory capacity', () => {
  const rich = {
    id: 'emp-secret-id', handle: 'eula-rs', name: '测试员工', title: '测试岗位', color: '#3b82f6', avatar: TINY_AVATAR,
    soul: '测试人设', skills: ['research'], model: { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'low' },
    memory: '第一行\n第二行', memoryCapacity: 4200, memoryUpdatedAt: 1700000000000,
    importedFrom: { kind: 'ravendell-studio', profile: 'eula', importedAt: 1700000000000 },
    apiKey: 'SECRET_API_KEY', sessionId: 'SECRET_SESSION', projects: ['SECRET_PROJECT'],
    createdAt: 1, updatedAt: 2,
  }
  const pkg = buildEmployeePackage(rich, { exportedAt: '2026-01-01T00:00:00.000Z', appVersion: '0.1.0' })
  assert.equal(pkg.format, EMPLOYEE_FORMAT_V2)
  assert.equal(pkg.schemaVersion, 2)
  assert.deepEqual(pkg.source, { app: 'dsh-crew', version: '0.1.0' })
  assert.equal(pkg.employee.name, '测试员工')
  assert.equal(pkg.employee.memory, '第一行\n第二行')
  assert.equal(pkg.employee.memoryCapacity, 4200)
  assert.equal(pkg.employee.handle, 'eula-rs')
  assert.deepEqual(pkg.employee.importedFrom, { kind: 'ravendell-studio', profile: 'eula', importedAt: 1700000000000 })
  assert.equal(pkg.employee.id, undefined)
  const serialized = JSON.stringify(pkg)
  for (const secret of ['SECRET_API_KEY', 'SECRET_SESSION', 'SECRET_PROJECT', 'emp-secret-id']) assert.ok(!serialized.includes(secret), `export leaked ${secret}`)
  const lib = buildLibraryPackage([rich, { name: '另一位', memory: '', memoryCapacity: 4000, color: '#8b5cf6', title: '成员' }])
  assert.equal(lib.format, LIBRARY_FORMAT_V2)
  assert.equal(lib.employees.length, 2)
  // Round-trip import of the exported package.
  const normalized = normalizeImportPayload(pkg)
  assert.equal(normalized.format, EMPLOYEE_FORMAT_V2)
  assert.equal(normalized.items.length, 1)
  assert.equal(normalized.items[0].name, '测试员工')
  assert.equal(normalized.items[0].memory, '第一行\n第二行')
  assert.equal(normalized.items[0].memoryCapacity, 4200)
  assert.equal(normalized.items[0].importedFrom.kind, 'ravendell-studio')
  assert.equal(normalized.skipped.length, 0)
})

test('E7 import parser keeps v1 compatibility and warns/raises capacity without truncation', () => {
  // Legacy v1 library: memory entry array, no capacity.
  const v1 = { format: 'dsh-crew.library/1', employees: [{ name: '旧包员工', soul: 's', skills: ['research'], memory: [{ text: '条目一' }, { text: '条目二' }], model: { provider: 'yitian', model: 'gpt-6.1-sol' } }] }
  const out = normalizeImportPayload(v1)
  assert.equal(out.items.length, 1)
  assert.equal(out.items[0].memory, '条目一\n条目二')
  assert.equal(out.items[0].memoryCapacity, 4000)
  // Memory longer than declared capacity -> raise capacity, never truncate.
  const longText = '记'.repeat(4500)
  const raised = normalizeImportPayload({ name: '长记忆员工', memory: longText, memoryCapacity: 4000, model: { provider: 'deepseek-account', model: 'deepseek-flash' } })
  assert.equal(raised.items.length, 1)
  assert.equal(raised.items[0].memory, longText)
  assert.equal(raised.items[0].memoryCapacity, 4500)
  assert.ok(raised.warnings.some(w => w.includes('4500') && w.includes('未截断')))
  // Too large to fit the hard maximum -> skipped, not truncated.
  const tooBig = normalizeImportPayload([{ name: '超长记忆员工', memory: 'x'.repeat(200001) }, { name: '', soul: 'x' }, null])
  assert.equal(tooBig.items.length, 0)
  assert.equal(tooBig.skipped.length, 3)
  assert.ok(tooBig.skipped[0].includes('memory_too_long'))
  assert.ok(tooBig.skipped[1].includes('missing_name'))
  // Invalid avatar silently omitted with warning; empty-name skip.
  const badAvatar = normalizeImportPayload({ name: '坏头像员工', avatar: 'data:image/svg+xml;base64,PHN2Zz4=', memory: '' })
  assert.equal(badAvatar.items.length, 1)
  assert.equal(badAvatar.items[0].avatar, '')
  assert.ok(badAvatar.warnings.some(w => w.includes('头像')))
  assert.equal(safeAvatarDataUrl('data:text/html;base64,AAAA'), '')
})

test('E7 RS legacy adapter maps only employee-facing data, skips system profiles and blanks model binding', () => {
  const rs = rsRecordToCrewDraft({
    profile: 'eula', displayName: '优菈·旧', title: '前端工程师', accent: '#3b82f6', styleSummary: '旧风格',
    soul: '\uFEFF你是优菈的旧人设。', memory: '旧记忆内容', avatarDataUrl: TINY_AVATAR,
  }, 0, { now: 1700000000000 })
  assert.ok(rs.draft)
  assert.equal(rs.draft.handle, 'eula')
  assert.equal(rs.draft.name, '优菈·旧')
  assert.equal(rs.draft.title, '前端工程师')
  assert.equal(rs.draft.color, '#3b82f6')
  assert.equal(rs.draft.soul, '你是优菈的旧人设。')
  assert.equal(rs.draft.memory, '旧记忆内容')
  assert.equal(rs.draft.memoryCapacity, 4000)
  assert.equal(rs.draft.avatar, TINY_AVATAR)
  assert.deepEqual(rs.draft.model, { provider: '', model: '', reasoningEffort: '' })
  assert.deepEqual(rs.draft.importedFrom, { kind: 'ravendell-studio', profile: 'eula', importedAt: 1700000000000 })
  assert.ok(rs.warnings.some(w => w.includes('未绑定 DSH 模型')))
  assert.ok(rsRecordToCrewDraft({ profile: 'default', soul: 'x' }).skipped.startsWith('system_profile'))
  assert.ok(rsRecordToCrewDraft({ profile: 'qingque', soul: 'x' }).skipped.startsWith('system_profile'))
  const longMem = '长'.repeat(4300)
  const big = rsRecordToCrewDraft({ profile: 'novelist', soul: 's', memory: longMem })
  assert.equal(big.draft.memoryCapacity, 4300)
  assert.ok(big.warnings.some(w => w.includes('提高到 4300')))
  const huge = rsRecordToCrewDraft({ profile: 'huge', soul: 's', memory: 'x'.repeat(200001) })
  assert.ok(huge.skipped.includes('memory_too_long'))
  const noAvatar = rsRecordToCrewDraft({ profile: 'plain', soul: 's', memory: '', avatarDataUrl: 'data:image/svg+xml;base64,AAAA' })
  assert.equal(noAvatar.draft.avatar, '')
  assert.ok(noAvatar.warnings.some(w => w.includes('头像')))
  const bundle = normalizeImportPayload({ format: RS_BUNDLE_FORMAT, employees: [
    { profile: 'default', soul: 'system', memory: '' },
    { profile: 'legacy-a', displayName: '旧甲', soul: '人设甲', memory: '记忆甲', accent: 'bad-color' },
  ] })
  assert.equal(bundle.items.length, 1)
  assert.equal(bundle.items[0].name, '旧甲')
  assert.equal(bundle.items[0].handle, 'legacy-a')
  assert.equal(bundle.items[0].color, '#8b5cf6')
  assert.equal(bundle.skipped.length, 1)
  assert.ok(bundle.skipped[0].includes('system_profile:default'))
  const preview = previewImportPayload({ format: RS_BUNDLE_FORMAT, employees: [{ profile: 'legacy-a', soul: 's', memory: 'm' }] })
  assert.equal(preview.format, RS_BUNDLE_FORMAT)
  assert.equal(preview.count, 1)
  assert.equal(preview.items[0].source, 'ravendell-studio')
  assert.equal(preview.items[0].modelBound, false)
})

test('E7 CLI snapshot reader / script only reads whitelisted employee files (no config/auth/.env/USER.md/skills)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-rs-'))
  const profileDir = join(dir, 'employees', 'sample-rs')
  mkdirSync(join(profileDir, 'memories'), { recursive: true })
  mkdirSync(join(profileDir, 'skills', 'secret-skill'), { recursive: true })
  mkdirSync(join(dir, 'employees', 'default'), { recursive: true })
  writeFileSync(join(profileDir, 'SOUL.md'), '你是合成旧员工。', 'utf8')
  writeFileSync(join(profileDir, 'MEMORY.md'), '合成旧记忆。', 'utf8')
  writeFileSync(join(profileDir, 'memories', 'USER.md'), 'SECRET_USER_PROFILE', 'utf8')
  writeFileSync(join(profileDir, 'skills', 'secret-skill', 'SKILL.md'), 'SECRET_SKILL_BODY', 'utf8')
  writeFileSync(join(profileDir, 'config.yaml'), 'api_key: SECRET_CONFIG', 'utf8')
  writeFileSync(join(profileDir, 'auth.json'), '{"token":"SECRET_AUTH"}', 'utf8')
  writeFileSync(join(profileDir, '.env'), 'SECRET_ENV=1', 'utf8')
  writeFileSync(join(dir, 'employees', 'default', 'SOUL.md'), 'RS system default must be skipped', 'utf8')
  writeFileSync(join(dir, 'digital-employees.json'), JSON.stringify({ version: 1, employees: { 'sample-rs': { displayName: '旧员工·测试', title: '旧岗位', accent: '#0ea5e9' } } }), 'utf8')
  const snapshot = readRsSnapshot(dir)
  assert.equal(snapshot.bundle.format, RS_BUNDLE_FORMAT)
  assert.equal(snapshot.bundle.employees.length, 1, 'default system profile skipped')
  assert.equal(snapshot.bundle.employees[0].displayName, '旧员工·测试')
  assert.ok(snapshot.skipped.some(s => s.includes('[default]')))
  const outFile = join(dir, 'out', 'rs-bundle.json')
  const script = join(root, 'scripts', 'import-rs.mjs')
  // R01: --out writes and --dry-run only previews; they are mutually exclusive.
  const stdout = execFileSync(process.execPath, [script, '--input', dir, '--out', outFile], { encoding: 'utf8' })
  assert.match(stdout, /旧员工·测试/)
  const raw = readFileSync(outFile, 'utf8')
  const bundle = JSON.parse(raw)
  assert.equal(bundle.format, RS_BUNDLE_FORMAT)
  assert.equal(bundle.employees.length, 1)
  assert.equal(bundle.employees[0].memory, '合成旧记忆。')
  for (const secret of ['SECRET_USER_PROFILE', 'SECRET_SKILL_BODY', 'SECRET_CONFIG', 'SECRET_AUTH', 'SECRET_ENV', 'RS system default must be skipped']) {
    assert.ok(!raw.includes(secret), `RS bundle leaked ${secret}`)
  }
  // Synthetic repository fixture is clean and importable.
  const fixture = readRsSnapshot(join(root, 'fixtures', 'rs-legacy-sample'))
  assert.equal(fixture.bundle.employees.length, 1)
  assert.equal(fixture.bundle.employees[0].displayName, '旧同事·样本')
})

test('E7 Host library.import + MemoryStore materializes imported RS employee memory file and provenance', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-crew-e7-'))
  const store = new CrewStore({ file: join(dir, 'state.json'), createSeed: createSeedState })
  const memory = new MemoryStore({ dir })
  const normalized = normalizeImportPayload({
    format: RS_BUNDLE_FORMAT,
    employees: [
      { profile: 'legacy-1', displayName: '旧同事一', title: '旧岗位', soul: '旧人设', memory: '旧记忆一\n旧记忆二', memoryCapacity: 4000 },
      { profile: 'legacy-2', displayName: '旧同事二', soul: '\uFEFF旧人设二', memory: '', avatarDataUrl: TINY_AVATAR },
    ],
  })
  assert.equal(normalized.items.length, 2)
  const out = await store.command('library.import', { items: normalized.items })
  memory.syncFromState(out.state)
  assert.equal(out.result.imported, 2)
  const snap = await store.snapshot()
  const imp = snap.state.employees.find(e => e.handle === 'legacy-1')
  assert.ok(imp)
  assert.equal(imp.name, '旧同事一')
  assert.equal(imp.memoryCapacity, 4000)
  assert.equal(imp.soul, '旧人设')
  assert.deepEqual(imp.model, { provider: '', model: '', reasoningEffort: '' })
  assert.equal(imp.importedFrom.kind, 'ravendell-studio')
  assert.equal(imp.importedFrom.profile, 'legacy-1')
  assert.ok(existsSync(join(dir, 'memories', `${imp.id}.md`)))
  assert.equal(memory.read(imp.id).trim(), '旧记忆一\n旧记忆二')
  // Importing the same bundle again renames on conflict (no overwrite).
  const again = await store.command('library.import', { items: normalizeImportPayload({ format: RS_BUNDLE_FORMAT, employees: [{ profile: 'legacy-1', displayName: '旧同事一', soul: 'x', memory: '' }] }).items })
  assert.deepEqual(again.result.names, ['旧同事一（导入）'])
  const snap2 = await store.snapshot()
  assert.equal(snap2.state.employees.filter(e => e.name.startsWith('旧同事一')).length, 2)
})
