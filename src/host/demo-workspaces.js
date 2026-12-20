// Kept as a harmless lifecycle hook for older callers. No demo projects are
// shipped or copied; users explicitly add their own project workspaces.
export async function ensureDemoWorkspaces(_env = process.env) {
  return []
}
