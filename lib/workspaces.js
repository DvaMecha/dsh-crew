// Where demo project workspaces live. Always under the isolated DSH_HOME (or
// an explicit override) so the prototype never touches a real user project.
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const DEMO_PROJECTS = [
  { slug: 'bizfin-view', name: 'bizfin-view · 业财管理系统', projectId: 'proj-bizfin', roomId: 'room-bizfin' },
  { slug: 'linglan', name: '铃兰 · 网文创作项目', projectId: 'proj-novel', roomId: 'room-novel' },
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
