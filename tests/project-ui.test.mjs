import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(join(root, 'src', 'client', 'projects-host.js'), 'utf8')
const treeSource = readFileSync(join(root, 'src', 'client', 'project-tree.js'), 'utf8')

function loadTree() {
  const fn = new Function(`${treeSource}\nreturn { buildProjectFileTree, projectTreeEntries, countProjectTreeFiles }`)
  return fn()
}

test('project knowledge places category tabs directly under the knowledge title', () => {
  const head = source.indexOf("className: 'crew-project-knowledge-head'")
  const title = source.indexOf("'项目文档'")
  const subtitle = source.indexOf("'工作区 .project 目录下'")
  const tabs = source.indexOf("className: 'crew-project-kind-tabs'")
  const body = source.indexOf("className: 'crew-project-knowledge-body'")
  assert.ok(head >= 0)
  assert.ok(title > head)
  assert.ok(subtitle > title)
  assert.ok(tabs > head, 'tabs are inside the knowledge header after the title row')
  assert.match(source, /label: '方案', code: 'plan'/)
  assert.match(source, /h\('span', \{ className: 'crew-project-kind-label' \}, tab\.label\)/)
  assert.ok(body > tabs, 'file content begins below the top tabs')
  assert.equal(source.includes("className: 'crew-file-layout'"), false, 'old nested three-column layout is gone')
  assert.equal(source.includes("className: 'crew-file-item'"), false, 'old flat file-list rows are gone')
  assert.match(source, /categoryFiles\.map|buildProjectFileTree\(categoryFiles\)/)
})

test('project category labels have distinct readable colors and compact English codes', () => {
  for (const token of ['crew-macaron-blue', 'crew-macaron-pink', 'crew-macaron-lavender', 'crew-macaron-peach', 'crew-macaron-mint', 'crew-macaron-lemon']) {
    assert.ok((readFileSync(join(root, 'src', 'client', 'styles.js'), 'utf8')).includes(token), `missing category color ${token}`)
  }
  const styles = readFileSync(join(root, 'src', 'client', 'styles.js'), 'utf8')
  assert.match(styles, /\.crew-project-kind-label[^\n]*font-weight: 750/)
  assert.match(styles, /\.crew-project-doc-subtitle[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-project-kind-tab small[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-project-kind-count[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-project-kind-tab\.active[^\n]*background/)
})

test('project file list rows and auxiliary labels are at least 14px', () => {
  const styles = readFileSync(join(root, 'src', 'client', 'styles.js'), 'utf8')
  assert.match(styles, /\.crew-file-tree-folder, \.crew-file-tree-file[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-tree-heading[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-tree-folder small[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-content-head[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-tree-empty[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-pre[^\n]*font-size: 14px/)
  assert.match(styles, /\.crew-file-tree-generated[^\n]*font-size: 14px/)
})

test('project file tree groups nested POSIX paths and keeps root files at root', () => {
  const { buildProjectFileTree, projectTreeEntries, countProjectTreeFiles } = loadTree()
  const tree = buildProjectFileTree([
    { path: 'README.md', kind: 'doc' },
    { path: 'features/F-001-login.md', kind: 'features' },
    { path: 'features/auth/F-002-oauth.md', kind: 'features' },
    { path: 'features/auth/F-003-mfa.md', kind: 'features' },
    { path: 'features/ui/F-004-shell.md', kind: 'features' },
    { path: 'SUMMARY.md', kind: 'doc', generated: true },
    { path: '../escape.md', kind: 'features' },
    { path: 'features/./bad.md', kind: 'features' },
  ])
  const rootEntries = projectTreeEntries(tree)
  assert.deepEqual(rootEntries.map(e => [e.type, e.value.name]), [
    ['folder', 'features'], ['file', 'README.md'], ['file', 'SUMMARY.md'],
  ])
  const features = tree.folders.get('features')
  assert.deepEqual(projectTreeEntries(features).map(e => [e.type, e.value.name]), [
    ['folder', 'auth'], ['folder', 'ui'], ['file', 'F-001-login.md'],
  ])
  assert.equal(projectTreeEntries(features.folders.get('auth')).filter(e => e.type === 'file').length, 2)
  assert.equal(countProjectTreeFiles(tree), 6)
  assert.equal(tree.folders.get('features').path, 'features')
  assert.equal(tree.folders.get('features').folders.get('auth').files[0].path, 'features/auth/F-002-oauth.md')
})

test('tree source uses the selected category and safe relative overview paths only', () => {
  assert.match(source, /files\.filter\(f => f\.kind === activeKind/)
  assert.match(treeSource, /String\(file && file\.path \|\| ''\)/)
  assert.equal(source.includes('hostReadProjectFile(selectedPath, folder'), false)
  assert.match(source, /SUMMARY\.md.*工具生成.*只读|工具生成 · 只读/)
  assert.match(source, /aria-expanded.*open/)
})
