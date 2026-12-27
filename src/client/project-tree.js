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

// ── Structured project views: labels + plan/task topology layout ────────────
const PROJECT_ISSUE_STATUS_ORDER = ['open', 'scheduled', 'on_hold', 'fixing', 'testing', 'fixed'];
const PROJECT_ISSUE_STATUS_LABELS = {
  open: '待修复', scheduled: '已排期', on_hold: '挂起',
  fixing: '修复中', testing: '送测', fixed: '已修复',
};
const PROJECT_TASK_LANES = [
  { id: 'todo', label: '未开始' },
  { id: 'doing', label: '开发中' },
  { id: 'testing', label: '测试中' },
  { id: 'done', label: '已完成' },
];
const PROJECT_TASK_STATUS_LABELS = { todo: '未开始', doing: '开发中', testing: '测试中', done: '已完成' };
const PROJECT_PLAN_STATUS_LABELS = {
  draft: '草案', active: '进行中', done: '已完成', dropped: '已放弃', superseded: '已被取代',
};
const PROJECT_FEATURE_STATUS_ORDER = ['planned', 'building', 'done', 'dropped'];
const PROJECT_FEATURE_STATUS_LABELS = { planned: '规划中', building: '实现中', done: '已实现', dropped: '已放弃' };
const PROJECT_ISSUE_TYPES = [
  { id: 'bug', label: 'Bug' },
  { id: 'optimization', label: '优化' },
  { id: 'security', label: '安全' },
  { id: 'performance', label: '性能' },
  { id: 'other', label: '其他' },
];
const PROJECT_ISSUE_TYPE_LABELS = Object.fromEntries(PROJECT_ISSUE_TYPES.map(t => [t.id, t.label]));
const PROJECT_SEVERITIES = [
  { id: 'low', label: '低' },
  { id: 'medium', label: '中' },
  { id: 'high', label: '高' },
  { id: 'critical', label: '严重' },
];
const PROJECT_SEVERITY_LABELS = Object.fromEntries(PROJECT_SEVERITIES.map(s => [s.id, s.label]));
const PROJECT_PROBLEM_SEVERITY_LABELS = { blocker: '阻断', critical: '严重', medium: '中等', low: '一般' };
const PROJECT_FIX_RESULT_LABELS = { pending: '待验证', passed: '已通过', failed: '未通过' };

function projectSplitList(value) {
  if (Array.isArray(value)) return value.map(v => String(v || '').trim()).filter(Boolean);
  return String(value == null ? '' : value)
    .split(/[,，、;；\n]+/)
    .map(v => v.trim().replace(/^`+|`+$/g, '').trim())
    .filter((v, i, all) => v && all.indexOf(v) === i);
}

function projectIssueStatusLabel(status) {
  return PROJECT_ISSUE_STATUS_LABELS[status] || PROJECT_ISSUE_STATUS_LABELS.open;
}
function projectTaskStatusLabel(status) {
  return PROJECT_TASK_STATUS_LABELS[status] || PROJECT_TASK_STATUS_LABELS.todo;
}
function projectPlanStatusLabel(status) {
  return PROJECT_PLAN_STATUS_LABELS[status] || PROJECT_PLAN_STATUS_LABELS.draft;
}
function projectFeatureStatusLabel(status) {
  return PROJECT_FEATURE_STATUS_LABELS[status] || PROJECT_FEATURE_STATUS_LABELS.planned;
}
function projectFeatureStatusTone(status) {
  if (status === 'done') return 'success';
  if (status === 'building') return 'brand';
  if (status === 'dropped') return 'warn';
  return '';
}
function projectFeatureModules(feature) {
  if (!feature || typeof feature !== 'object') return [];
  return projectSplitList(feature.modules ?? feature.module ?? feature.tags);
}
function projectFeatureArchived(feature) {
  const v = feature && feature.archived;
  return v === true || String(v).toLowerCase() === 'true';
}
function projectFeatureCurrent(feature) {
  if (!feature || typeof feature !== 'object') return false;
  if (projectFeatureArchived(feature)) return false;
  return String(feature.status || 'planned').toLowerCase() !== 'dropped';
}
const PROJECT_MODULE_TAG_TONE_COUNT = 5;
function projectModuleTagTone(moduleName) {
  const text = String(moduleName == null ? '' : moduleName).trim().toLowerCase();
  let hash = 2166136261;
  for (const ch of text) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % PROJECT_MODULE_TAG_TONE_COUNT;
}
const PROJECT_DECISION_LEVEL_ORDER = ['strict', 'standard', 'advisory'];
const PROJECT_DECISION_LEVEL_LABELS = { strict: '严格执行', standard: '规范', advisory: '建议' };
const PROJECT_DECISION_SCOPE_LABELS = { global: '全局', feature: '功能' };
const PROJECT_DECISION_STATUS_LABELS = { accepted: '生效中', proposed: '提议中', superseded: '已被取代', rejected: '已拒绝' };
function projectDecisionLevelLabel(level) {
  return PROJECT_DECISION_LEVEL_LABELS[String(level || 'standard')] || '规范';
}
function projectDecisionLevelTone(level) {
  const v = String(level || 'standard');
  // 执行力度颜色：严格执行=马卡龙红、规范=马卡龙黄、建议=马卡龙蓝。
  return v === 'strict' ? 'danger' : v === 'advisory' ? 'brand' : 'warn';
}
function projectDecisionScopeLabel(scope) {
  return PROJECT_DECISION_SCOPE_LABELS[String(scope || 'global')] || '全局';
}
function projectDecisionStatusLabel(status) {
  return PROJECT_DECISION_STATUS_LABELS[String(status || 'accepted')] || '生效中';
}
function projectDecisionStatusTone(status) {
  const v = String(status || 'accepted');
  if (v === 'accepted') return 'success';
  if (v === 'rejected') return 'danger';
  if (v === 'superseded') return 'warn';
  return 'brand';
}
function projectDecisionContent(item) {
  if (!item || typeof item !== 'object') return '';
  if (typeof item.content === 'string' && item.content.trim()) return item.content.trim();
  return String(item.body || '').replace(/^\s*#\s+.*(?:\r?\n)+/, '').trim();
}
function projectFeatureSections(feature) {
  if (!feature || typeof feature !== 'object') return [];
  if (Array.isArray(feature.sections)) {
    return feature.sections
      .filter(s => s && (s.title || s.content))
      .map(s => ({ title: String(s.title || ''), content: String(s.content || '') }));
  }
  return [];
}
function projectIssueTypeLabel(type) {
  return PROJECT_ISSUE_TYPE_LABELS[type] || PROJECT_ISSUE_TYPE_LABELS.bug;
}
function projectSeverityLabel(severity) {
  return PROJECT_SEVERITY_LABELS[severity] || PROJECT_SEVERITY_LABELS.medium;
}
function projectIssueStatusTone(status) {
  if (status === 'fixed') return 'success';
  if (status === 'testing') return 'brand';
  if (status === 'on_hold' || status === 'scheduled') return 'warn';
  if (status === 'fixing') return 'brand';
  return 'danger';
}
function projectSeverityTone(severity) {
  if (severity === 'critical' || severity === 'high') return 'danger';
  if (severity === 'medium') return 'warn';
  return '';
}
function projectProblemSeverityLabel(severity) {
  return PROJECT_PROBLEM_SEVERITY_LABELS[severity] || PROJECT_PROBLEM_SEVERITY_LABELS.medium;
}
function projectProblemSeverityFromIssue(issueSeverity) {
  if (issueSeverity === 'critical') return 'blocker';
  if (issueSeverity === 'high') return 'critical';
  if (issueSeverity === 'medium') return 'medium';
  return 'low';
}
function projectIssueProblems(issue) {
  const list = Array.isArray(issue && issue.problems) ? issue.problems.filter(p => p && p.title) : [];
  if (list.length) return list.map((p, index) => ({
    key: `${index}:${p.title}`,
    title: String(p.title),
    status: p.status || (issue && issue.status) || 'open',
    severity: p.severity || projectProblemSeverityFromIssue(issue && issue.severity),
  }));
  return [{
    key: 'overall',
    title: (issue && (issue.title || issue.id)) || '问题',
    status: (issue && issue.status) || 'open',
    severity: projectProblemSeverityFromIssue(issue && issue.severity),
  }];
}
function projectIssueProblemSummary(issue) {
  const list = projectIssueProblems(issue);
  const fixed = list.filter(p => p.status === 'fixed').length;
  return { list, total: list.length, fixed, label: `${fixed}/${list.length} 已修复` };
}
function projectTaskCompletion(task) {
  if (!task) return 0;
  if (Number.isFinite(Number(task.completion))) return Math.max(0, Math.min(100, Math.round(Number(task.completion))));
  if (task.progress !== undefined && task.progress !== null && String(task.progress).trim() !== '' && Number.isFinite(Number(task.progress))) {
    return Math.max(0, Math.min(100, Math.round(Number(task.progress))));
  }
  if (task.status === 'done') return 100;
  return task.status === 'testing' ? 80 : task.status === 'doing' ? 50 : 0;
}
function projectCompletionColor(progress) {
  const p = Math.max(0, Math.min(100, Number(progress) || 0)) / 100;
  const r = Math.round(249 + (34 - 249) * p);
  const g = Math.round(115 + (197 - 115) * p);
  const b = Math.round(22 + (94 - 22) * p);
  return `rgb(${r}, ${g}, ${b})`;
}
function projectPlanLinkedTasks(plan, tasks) {
  const all = Array.isArray(tasks) ? tasks : [];
  const ids = [];
  for (const id of Array.isArray(plan && plan.tasks) ? plan.tasks : []) if (id && !ids.includes(id)) ids.push(id);
  for (const id of Array.isArray(plan && plan.linkedTaskIds) ? plan.linkedTaskIds : []) if (id && !ids.includes(id)) ids.push(id);
  for (const task of all) if (task && task.planId === (plan && plan.id) && !ids.includes(task.id)) ids.push(task.id);
  return all.filter(task => task && ids.includes(task.id));
}
function projectPlanProgress(plan, tasks) {
  const linked = projectPlanLinkedTasks(plan, tasks);
  const total = linked.length;
  const completed = linked.filter(task => task.status === 'done').length;
  const progress = total ? Math.round(linked.reduce((sum, task) => sum + projectTaskCompletion(task), 0) / total) : 0;
  return { linked, total, completed, progress };
}

// Build a deterministic left-to-right topology from plan dependencies, plan →
// task associations and task dependencies. The function is display-only and
// tolerant of missing/duplicate references; cycles are bounded by node count.
function buildPlanTopology(plans, tasks) {
  const planList = Array.isArray(plans) ? plans : [];
  const taskList = Array.isArray(tasks) ? tasks : [];
  const nodes = [];
  const byKey = new Map();
  const addNode = (kind, item) => {
    if (!item || !item.id) return;
    const key = `${kind}:${item.id}`;
    if (byKey.has(key)) return;
    const node = {
      key, kind, id: String(item.id), item, layer: 0,
      width: kind === 'plan' ? 238 : 216, height: kind === 'plan' ? 122 : 96,
      x: 0, y: 0,
    };
    byKey.set(key, node);
    nodes.push(node);
  };
  for (const plan of planList) addNode('plan', plan);
  for (const task of taskList) addNode('task', task);
  const edges = [];
  const addEdge = (from, to, type) => {
    if (!from || !to || from === to || !byKey.has(from) || !byKey.has(to)) return;
    if (edges.some(e => e.from === from && e.to === to && e.type === type)) return;
    edges.push({ from, to, type });
  };
  for (const plan of planList) {
    if (!plan || !plan.id) continue;
    for (const dep of Array.isArray(plan.dependsOn) ? plan.dependsOn : []) addEdge(`plan:${dep}`, `plan:${plan.id}`, 'depends');
    const linkedIds = new Set(Array.isArray(plan.tasks) ? plan.tasks : []);
    for (const task of taskList) if (task && task.planId === plan.id) linkedIds.add(task.id);
    for (const taskId of linkedIds) addEdge(`plan:${plan.id}`, `task:${taskId}`, 'task');
  }
  for (const task of taskList) {
    if (!task || !task.id) continue;
    for (const dep of Array.isArray(task.dependsOn) ? task.dependsOn : []) addEdge(`task:${dep}`, `task:${task.id}`, 'depends');
  }

  const layerOf = new Map(nodes.map(node => [node.key, 0]));
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false;
    for (const edge of edges) {
      const next = Math.min(nodes.length - 1, (layerOf.get(edge.from) || 0) + 1);
      if (next > (layerOf.get(edge.to) || 0)) { layerOf.set(edge.to, next); changed = true; }
    }
    if (!changed) break;
  }
  for (const node of nodes) node.layer = layerOf.get(node.key) || 0;
  const maxLayer = nodes.reduce((max, node) => Math.max(max, node.layer), 0);
  const columns = Array.from({ length: maxLayer + 1 }, () => []);
  for (const node of nodes) columns[node.layer].push(node);
  for (const column of columns) {
    column.sort((a, b) => (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind === 'plan' ? -1 : 1));
  }
  const PAD = 18;
  const COL_GAP = 62;
  const ROW_GAP = 16;
  let cursorX = PAD;
  let maxRight = PAD;
  let maxBottom = PAD;
  for (const column of columns) {
    if (!column.length) continue;
    const colWidth = column.reduce((max, node) => Math.max(max, node.width), 0);
    let cursorY = PAD;
    for (const node of column) {
      node.x = cursorX;
      node.y = cursorY;
      cursorY += node.height + ROW_GAP;
      if (node.x + node.width > maxRight) maxRight = node.x + node.width;
    }
    maxBottom = Math.max(maxBottom, cursorY - ROW_GAP);
    cursorX += colWidth + COL_GAP;
  }
  const height = Math.max(PAD * 2, maxBottom + PAD);
  const width = Math.max(PAD * 2, maxRight + PAD);
  for (const edge of edges) {
    const from = byKey.get(edge.from);
    const to = byKey.get(edge.to);
    const x1 = from.x + from.width;
    const y1 = from.y + from.height / 2;
    const x2 = to.x;
    const y2 = to.y + to.height / 2;
    const bend = Math.max(34, Math.abs(x2 - x1) * 0.42);
    edge.d = x2 >= x1
      ? `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`
      : `M ${x1} ${y1} C ${x1 + 54} ${y1}, ${x2 - 54} ${y2}, ${x2} ${y2}`;
    edge.x1 = x1; edge.y1 = y1; edge.x2 = x2; edge.y2 = y2;
  }
  return { width, height, nodes, edges };
}
