// Copies the shipped demo project fixtures into the isolated workspace root
// (never overwriting existing files) and ensures each has a valid .project/
// with README rules + generated SUMMARY.md. Safe to call on every Host boot.
import { existsSync, readdirSync, statSync, mkdirSync, copyFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ProjectKnowledge } from './project.js'
import { DEMO_PROJECTS, resolveWorkspaceRoot } from './workspaces.js'

function packageRoot() {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error('dsh-crew: cannot locate package root for demo workspaces')
}

function copyMissing(src, dst) {
  const st = statSync(src)
  if (st.isDirectory()) {
    mkdirSync(dst, { recursive: true })
    for (const ent of readdirSync(src)) copyMissing(join(src, ent), join(dst, ent))
  } else if (st.isFile() && !existsSync(dst)) {
    mkdirSync(dirname(dst), { recursive: true })
    copyFileSync(src, dst)
  }
}

export async function ensureDemoWorkspaces(env = process.env) {
  const fixtures = join(packageRoot(), 'fixtures', 'demo-projects')
  if (!existsSync(fixtures)) return []
  const root = resolveWorkspaceRoot(env)
  const pk = new ProjectKnowledge()
  const ready = []
  for (const demo of DEMO_PROJECTS) {
    const src = join(fixtures, demo.slug)
    if (!existsSync(src)) continue
    const dst = join(root, demo.slug)
    mkdirSync(dst, { recursive: true })
    copyMissing(join(src, '.project'), join(dst, '.project'))
    await pk.ensureInit(dst, { name: demo.name })
    ready.push(dst)
  }
  return ready
}
