// Workspace root helpers. No demo projects are bundled anymore: every project
// workspace is explicitly added by the user through the directory picker and
// lives wherever the user selected. This root remains available for isolated
// development/test workspaces.
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const DEMO_PROJECTS = []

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
