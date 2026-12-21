// Where synthetic demo workspaces live (fictional game / fiction projects).
// Always under the isolated DSH_HOME (or an explicit override), never a real
// user project directory.
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const DEMO_PROJECTS = [
  { slug: 'neon-courier', name: '霓虹快递 · 独立游戏', projectId: 'proj-neon', roomId: 'room-neon' },
  { slug: 'cloud-post', name: '云鲸邮局 · 奇幻小说创作项目', projectId: 'proj-novel', roomId: 'room-novel' },
]

export function resolveWorkspaceRoot(env = process.env) {
  if (env.DSH_CREW_WORKSPACES_DIR && String(env.DSH_CREW_WORKSPACES_DIR).trim()) return resolve(String(env.DSH_CREW_WORKSPACES_DIR).trim())
  const base = env.DSH_HOME && String(env.DSH_HOME).trim()
    ? resolve(String(env.DSH_HOME).trim())
    : (env.DSH_CREW_DATA_DIR && String(env.DSH_CREW_DATA_DIR).trim() ? resolve(String(env.DSH_CREW_DATA_DIR).trim()) : join(homedir(), '.dsh'))
  return join(base, 'crew-workspaces')
}

export function demoWorkspacePath(slug, env = process.env) {
  return join(resolveWorkspaceRoot(env), slug)
}
