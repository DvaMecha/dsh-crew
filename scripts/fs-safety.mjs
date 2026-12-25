// Shared filesystem safety probes for the dev reset/backup scripts.
//
// On Windows, a directory junction is a reparse point. Node normally reports
// it as a symbolic link from lstat(), but that has differed across Node /
// Windows / filesystem combinations. We therefore use three independent
// signals before treating an entry as a regular directory:
//   1. lstat().isSymbolicLink()
//   2. readlink() succeeds (junctions/symlinks are re-read as links even when
//      the runtime's lstat does not flag isSymbolicLink)
//   3. callers compare realpath(entry) with the canonical expected child path.
import { lstat, readlink } from 'node:fs/promises'
import { isAbsolute, resolve, relative } from 'node:path'

export function pathKey(p) {
  let s = resolve(p)
  if (process.platform === 'win32') s = s.toLowerCase()
  return s
}

export function isSameOrInside(parent, child) {
  if (pathKey(parent) === pathKey(child)) return true
  const rel = relative(resolve(parent), resolve(child))
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel)
}

// True for a symlink or Windows junction/reparse point. A normal directory or
// file returns false. Unexpected readlink errors are treated fail-closed as a
// special entry; callers will skip/refuse it rather than traverse it.
export async function isLinkOrJunction(abs) {
  let st
  try {
    st = await lstat(abs)
  } catch (err) {
    if (err && err.code === 'ENOENT') return false
    throw err
  }
  if (st.isSymbolicLink()) return true
  try {
    await readlink(abs)
    return true
  } catch (err) {
    if (err && ['EINVAL', 'ENOENT', 'ENOTDIR', 'EISDIR', 'ENOSYS', 'EUNKNOWN'].includes(err.code)) return false
    return true
  }
}
