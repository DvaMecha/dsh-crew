// Full build: bundles the Client half and emits the Host ESM files into the
// same output directory. Default output is the package's lib/ directory;
// `--out-dir <dir>` lets an isolated staging package be built without touching
// the artifacts served by a running dev instance.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
let outDirArg = null
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--out-dir' && argv[i + 1]) { outDirArg = resolve(root, argv[++i]) }
}
const outDir = outDirArg || join(root, 'lib')
mkdirSync(outDir, { recursive: true })

const hostDir = join(root, 'src', 'host')
const hostFiles = ['index.js', 'domain.js', 'store.js', 'seed.js', 'catalog.js', 'project-format.js', 'project-templates.js', 'project-ai.js', 'project.js', 'workspaces.js', 'demo-workspaces.js', 'skills.js', 'memory.js', 'handoff.js', 'context.js', 'hitl.js', 'employee-format.js', 'crew-agents.js', 'persona-ai.js', 'room-summary-ai.js', 'employee-session.js']
for (const file of hostFiles) {
  copyFileSync(join(hostDir, file), join(outDir, file))
}
const r = spawnSync(process.execPath, [join(root, 'scripts', 'build-client.mjs'), '--out', join(outDir, 'client.js')], { cwd: root, stdio: 'inherit' })
if (r.status !== 0) process.exit(r.status || 1)
console.log(`built Host (${hostFiles.length} files) + Client into ${outDir}`)
