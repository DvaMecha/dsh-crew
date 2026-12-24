// Build a display-only tree from the Host's already-scanned safe .project
// relative file paths. This module does not read files or normalize paths for
// filesystem access; it only groups POSIX path segments for UI navigation.
function buildProjectFileTree(files) {
  const root = { name: '', path: '', folders: new Map(), files: [] };
  for (const file of Array.isArray(files) ? files : []) {
    const relativePath = String(file && file.path || '').replace(/\\/g, '/');
    const parts = relativePath.split('/').filter(Boolean);
    if (!parts.length || parts.some(part => part === '.' || part === '..')) continue;
    let node = root;
    for (const segment of parts.slice(0, -1)) {
      if (!node.folders.has(segment)) {
        node.folders.set(segment, {
          name: segment,
          path: node.path ? `${node.path}/${segment}` : segment,
          folders: new Map(),
          files: [],
        });
      }
      node = node.folders.get(segment);
    }
    node.files.push({ ...file, path: parts.join('/'), name: parts[parts.length - 1] });
  }
  return root;
}

function projectTreeEntries(node) {
  if (!node || typeof node !== 'object') return [];
  const folders = node.folders instanceof Map ? [...node.folders.values()] : [];
  folders.sort((a, b) => a.name.localeCompare(b.name));
  const files = Array.isArray(node.files) ? node.files.slice().sort((a, b) => a.name.localeCompare(b.name)) : [];
  return [
    ...folders.map(value => ({ type: 'folder', value })),
    ...files.map(value => ({ type: 'file', value })),
  ];
}

function countProjectTreeFiles(node) {
  if (!node || typeof node !== 'object') return 0;
  const direct = Array.isArray(node.files) ? node.files.length : 0;
  const folders = node.folders instanceof Map ? [...node.folders.values()] : [];
  return direct + folders.reduce((sum, folder) => sum + countProjectTreeFiles(folder), 0);
}
