// Builds a self-contained staged copy of the plugin under .dev/ so it can be
// linked into a separate DSH test profile without touching the artifacts served
// by the user's running dev instance.
// Usage: node scripts/stage-app.mjs --out-dir .dev/e1-app
import { cpSync, copyFileSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
let outArg = '.dev/stage-app'
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--out-dir' && argv[i + 1]) outArg = argv[++i]
}
const outDir = resolve(root, outArg)
if (!outDir.startsWith(join(root, '.dev'))) throw new Error('stage-app only writes inside the gitignored .dev/ directory')

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })
for (const file of ['package.json', 'cordis.patch.yml', 'README.md']) {
  copyFileSync(join(root, file), join(outDir, file))
}
for (const dir of ['locale', 'assets', 'docs', 'fixtures']) {
  if (existsSync(join(root, dir))) cpSync(join(root, dir), join(outDir, dir), { recursive: true })
}
const r = spawnSync(process.execPath, [join(root, 'scripts', 'build.mjs'), '--out-dir', join(outDir, 'lib')], { cwd: root, stdio: 'inherit' })
if (r.status !== 0) process.exit(r.status || 1)
console.log(`staged dsh-crew app at ${outDir}`)
