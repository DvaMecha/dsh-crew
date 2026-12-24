// E2 Projects view backed by the Host project-knowledge API. Structured
// project workspaces (issues / plans / tasks) use dedicated information-block,
// topology and kanban views; features / decisions / docs keep the file browser.
function normalizePathKey(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function HostProjectsView({ state, projects, onProjectsChanged, notify, focusPath = '', focusSeq = 0 }) {
  const list = Array.isArray(projects) ? projects : [];
  const initialWorkspace = list[0] ? list[0].workspacePath : '';
  const [selectedPath, setSelectedPath] = useState(initialWorkspace);
  // R04: every read/save/modal mutation is bound to the workspace + relative
  // file + a monotonically increasing generation. Late responses are ignored.
  const activeRef = useRef({ workspace: initialWorkspace, file: '' });
  const deletedPathsRef = useRef(new Set());
  const generation = useRef(0);
  const saveSeq = useRef(0);
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');
  const [filePath, setFilePath] = useState('');
  const [activeKind, setActiveKind] = useState('docs');
  const [expandedFolders, setExpandedFolders] = useState({});
  const [fileData, setFileData] = useState(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [savingKey, setSavingKey] = useState(null);
  const [modal, setModal] = useState(null);
  const [modalDraft, setModalDraft] = useState({});
  const [modalError, setModalError] = useState('');
  const [modalBusy, setModalBusy] = useState(false);
  const [addProjectError, setAddProjectError] = useState('');
  const [addProjectBusy, setAddProjectBusy] = useState(false);
  const [deletingProjectPath, setDeletingProjectPath] = useState('');
  const saving = Boolean(savingKey && fileData && savingKey.workspace === selectedPath && savingKey.file === fileData.path);
  const structuredView = activeKind === 'issues' || activeKind === 'plans' || activeKind === 'tasks';

  useEffect(() => {
    for (const gone of [...deletedPathsRef.current]) {
      if (!list.some(p => p && p.workspacePath === gone)) deletedPathsRef.current.delete(gone);
    }
    if (focusPendingRef.current && list.some(p => p && p.workspacePath === focusPendingRef.current)) focusPendingRef.current = '';
    if (!selectedPath) {
      if (list.length === 0) return;
      // Never auto-select a workspace that was just deleted while the parent
      // list is still serving the pre-delete snapshot.
      const next = (list.find(p => p && !deletedPathsRef.current.has(p.workspacePath)) || {}).workspacePath;
      if (!next) return;
      resetSelection(next);
      return;
    }
    if (list.some(p => p && p.workspacePath === selectedPath)) return;
    // A freshly requested focus may precede the refreshed project list; keep
    // showing it until the list catches up.
    if (focusPendingRef.current && focusPendingRef.current === selectedPath) return;
    // The selected workspace disappeared from the authoritative list (for
    // example it was deleted from the sidebar menu). Move to the next project
    // or clear the detail pane.
    const next = (list.find(p => p && !deletedPathsRef.current.has(p.workspacePath)) || {}).workspacePath || '';
    resetSelection(next);
  }, [list, selectedPath]);

  const refreshList = () => { if (onProjectsChanged) onProjectsChanged(); };
  const isCurrent = (workspace, file) => {
    const active = activeRef.current;
    return active.workspace === workspace && (file === undefined || active.file === file);
  };

  const loadFileContent = async (path, file, parentReqId) => {
    if (!path || !file || activeRef.current.workspace !== path) return null;
    const reqId = parentReqId || ++generation.current;
    if (!parentReqId) {
      activeRef.current = { ...activeRef.current, file };
      setFilePath(file); setFileError(''); setEditing(false); setFileData(null); setDraft('');
    }
    setFileLoading(true);
    try {
      const res = await hostReadProjectFile(path, file);
      if (reqId !== generation.current || !isCurrent(path, file)) return null;
      setFileData({ workspace: path, path: file, content: res.file.content, size: res.file.size, modTime: res.file.modTime });
      setDraft(res.file.content);
      setFileError('');
      return res;
    } catch (e) {
      if (reqId !== generation.current || !isCurrent(path, file)) return null;
      setFileData(null);
      setFileError((e && e.message) || '读取文件失败');
      return null;
    } finally {
      if (reqId === generation.current && isCurrent(path, file)) setFileLoading(false);
    }
  };

  const loadOverview = async (path, preferredFile) => {
    if (!path || activeRef.current.workspace !== path) return null;
    const reqId = ++generation.current;
    activeRef.current = { workspace: path, file: '' };
    setOverviewLoading(true); setOverviewError(''); setOverview(null); setEditing(false); setFileData(null); setFileError(''); setFileLoading(false); setFilePath(''); setDraft('');
    try {
      const ov = await hostGetProject(path);
      if (reqId !== generation.current || activeRef.current.workspace !== path) return null;
      setOverview(ov);
      const files = (ov && ov.files) || [];
      const wanted = preferredFile && files.some(f => f.path === preferredFile) ? preferredFile
        : (files.some(f => f.path === 'README.md') ? 'README.md' : (files.some(f => f.path === 'SUMMARY.md') ? 'SUMMARY.md' : (files[0] ? files[0].path : '')));
      if (wanted) {
        const kind = files.find(f => f.path === wanted)?.kind;
        if (kind) setActiveKind(kind === 'doc' ? 'docs' : kind);
        activeRef.current = { workspace: path, file: wanted };
        setFilePath(wanted);
        await loadFileContent(path, wanted, reqId);
      }
      return ov;
    } catch (e) {
      if (reqId !== generation.current || activeRef.current.workspace !== path) return null;
      setOverviewError((e && e.message) || '读取项目知识失败');
      setOverview(null);
      return null;
    } finally {
      if (reqId === generation.current && activeRef.current.workspace === path) setOverviewLoading(false);
    }
  };

  useEffect(() => {
    if (selectedPath) loadOverview(selectedPath);
  }, [selectedPath]);

  const selectProject = path => {
    if (!path || path === activeRef.current.workspace) return;
    generation.current += 1;
    activeRef.current = { workspace: path, file: '' };
    setSelectedPath(path);
    setOverview(null); setOverviewError(''); setOverviewLoading(false);
    setFileData(null); setFilePath(''); setDraft(''); setFileError(''); setFileLoading(false);
    setEditing(false); setSavingKey(null); setModal(null); setModalBusy(false); setModalError('');
  };
  const resetSelection = next => {
    generation.current += 1;
    activeRef.current = { workspace: next, file: '' };
    setSelectedPath(next);
    setOverview(null); setOverviewError(''); setOverviewLoading(false);
    setFileData(null); setFilePath(''); setDraft(''); setFileError(''); setFileLoading(false);
    setEditing(false); setSavingKey(null); setModal(null); setModalBusy(false); setModalError('');
  };
  const focusPendingRef = useRef('');
  useEffect(() => {
    if (focusPath && focusSeq) {
      focusPendingRef.current = focusPath;
      selectProject(focusPath);
    }
  }, [focusSeq]);
  const selectFile = path => {
    if (!path || !selectedPath) return;
    if (path === activeRef.current.file && fileData && fileData.workspace === selectedPath && fileData.path === path) return;
    loadFileContent(selectedPath, path);
  };
  const selectKind = kind => {
    if (!kind || kind === activeKind) return;
    generation.current += 1;
    setActiveKind(kind);
    activeRef.current = { ...activeRef.current, file: '' };
    setFilePath(''); setFileData(null); setFileError(''); setFileLoading(false); setEditing(false); setDraft('');
    setOverviewLoading(false);
  };

  const runProjectCommand = async (command, payload) => {
    const workspace = activeRef.current.workspace;
    if (!workspace) return null;
    const startGen = generation.current;
    const res = await hostProjectCommand(command, Object.assign({ path: workspace }, payload || {}));
    if (generation.current !== startGen || activeRef.current.workspace !== workspace) return null;
    if (res && res.project) {
      setOverview(res.project);
      refreshList();
    }
    return res;
  };

  const initProject = async () => {
    const workspace = activeRef.current.workspace;
    if (!workspace) return;
    const startGen = generation.current;
    setOverviewLoading(true); setOverviewError('');
    try {
      const res = await hostProjectCommand('project.init', { path: workspace });
      if (generation.current !== startGen || activeRef.current.workspace !== workspace) return;
      setOverview(res.project);
      refreshList();
      notify('已初始化 .project/ 并生成 README 与摘要', 'success');
      await loadOverview(workspace, 'README.md');
    } catch (e) {
      if (generation.current !== startGen || activeRef.current.workspace !== workspace) return;
      setOverviewError((e && e.message) || '初始化失败');
      notify((e && e.message) || '初始化失败', 'error');
    } finally { if (generation.current === startGen && activeRef.current.workspace === workspace) setOverviewLoading(false); }
  };

  const syncSummary = async () => {
    const workspace = activeRef.current.workspace;
    if (!workspace) return;
    const startGen = generation.current;
    try {
      const res = await hostProjectCommand('project.syncSummary', { path: workspace });
      if (generation.current !== startGen || activeRef.current.workspace !== workspace) return;
      setOverview(res.project);
      notify('摘要已由工具重新生成', 'success');
      if (activeRef.current.file === 'SUMMARY.md') loadFileContent(workspace, 'SUMMARY.md');
    } catch (e) {
      if (generation.current !== startGen || activeRef.current.workspace !== workspace) return;
      notify((e && e.message) || '同步摘要失败', 'error');
    }
  };

  const saveFile = async () => {
    const workspace = activeRef.current.workspace;
    const file = activeRef.current.file;
    if (!workspace || !file || !fileData || fileData.workspace !== workspace || fileData.path !== file) return;
    const key = { workspace, file, seq: ++saveSeq.current };
    const startGen = generation.current;
    const content = draft;
    setSavingKey(key); setFileError('');
    try {
      const res = await hostProjectCommand('project.write', { path: workspace, file, content });
      if (generation.current !== startGen || !isCurrent(workspace, file)) return;
      setOverview(res.project);
      setEditing(false);
      notify(`已保存 .project/${file}`, 'success');
      refreshList();
      await loadFileContent(workspace, file);
    } catch (e) {
      if (generation.current !== startGen || !isCurrent(workspace, file)) return;
      setFileError((e && e.message) || '保存失败');
      notify((e && e.message) || '保存失败', 'error');
    } finally { setSavingKey(prev => prev === key ? null : prev); }
  };

  const openModal = (kind, extra = {}) => {
    setModal(kind); setModalError(''); setModalBusy(false);
    const source = extra.item || null;
    if (kind === 'issues') setModalDraft({
      title: '', type: 'bug', severity: 'medium', status: 'open', module: '',
      description: '', workaround: '', files: '', taskId: extra.taskId || '',
    });
    else if (kind === 'plans') setModalDraft({ title: '', status: 'draft', module: '', description: '', tasks: [], dependsOn: [] });
    else if (kind === 'planEdit') setModalDraft({
      id: source ? source.id : '', file: source ? source.file : '',
      title: source ? source.title || '' : '', status: source ? source.status || 'draft' : 'draft',
      module: source ? source.module || '' : '',
      description: source ? String(source.body || '').replace(/^\s*#\s+.*(?:\r?\n)+/, '').trim() : '',
      tasks: source && Array.isArray(source.linkedTaskIds) ? source.linkedTaskIds.slice() : (source && Array.isArray(source.tasks) ? source.tasks.slice() : []),
      dependsOn: source && Array.isArray(source.dependsOn) ? source.dependsOn.slice() : [],
    });
    else if (kind === 'tasks') setModalDraft({
      title: '', description: '', assignee: '', status: 'todo', priority: 'medium',
      planId: extra.planId || '', progress: '',
    });
    else if (kind === 'issueFix') setModalDraft({
      id: extra.id || '', file: extra.file || '', summary: '',
      files: Array.isArray(extra.files) ? extra.files.join(', ') : '',
      result: 'pending', note: '',
    });
    else if (kind === 'issueDetail' || kind === 'planDetail' || kind === 'taskDetail') setModalDraft({ id: extra.id || '', file: extra.file || '' });
    else if (kind === 'decisions') setModalDraft({ title: '', body: '', status: 'accepted', supersedes: '' });
    else setModalDraft({ title: '', description: '' });
  };
  const setModalField = (key, value) => setModalDraft(d => Object.assign({}, d, { [key]: value }));
  const toggleDraftList = (key, value) => setModalDraft(d => {
    const current = Array.isArray(d[key]) ? d[key] : [];
    const next = current.includes(value) ? current.filter(v => v !== value) : current.concat(value);
    return Object.assign({}, d, { [key]: next });
  });

  const submitModal = async () => {
    if (!modal || modalBusy) return;
    const workspace = activeRef.current.workspace;
    if (!workspace) return;
    const needsTitle = ['issues', 'plans', 'planEdit', 'tasks', 'decisions', 'features', 'docs'].includes(modal);
    if (needsTitle && !String(modalDraft.title || '').trim()) { setModalError(modal === 'planEdit' ? '请填写方案标题' : '请填写标题'); return; }
    if (modal === 'issueFix' && !String(modalDraft.summary || '').trim()) { setModalError('请填写本轮修复摘要'); return; }
    const startGen = generation.current;
    setModalBusy(true); setModalError('');
    try {
      let res = null;
      if (modal === 'issues') {
        res = await runProjectCommand('project.createIssue', {
          title: modalDraft.title, type: modalDraft.type, severity: modalDraft.severity, status: modalDraft.status,
          module: modalDraft.module, description: modalDraft.description, workaround: modalDraft.workaround,
          files: projectSplitList(modalDraft.files), tasks: modalDraft.taskId ? [modalDraft.taskId] : [],
        });
        if (!res) return;
        notify(`已创建问题 ${res.result.id}`, 'success');
        setModal(null);
      } else if (modal === 'plans') {
        res = await runProjectCommand('project.createPlan', {
          title: modalDraft.title, status: modalDraft.status, description: modalDraft.description,
          module: modalDraft.module, tasks: modalDraft.tasks || [], dependsOn: modalDraft.dependsOn || [],
        });
        if (!res) return;
        notify(`已创建方案 ${res.result.id}`, 'success');
        setModal(null);
      } else if (modal === 'planEdit') {
        res = await runProjectCommand('project.updatePlan', {
          id: modalDraft.id, file: modalDraft.file, title: modalDraft.title, status: modalDraft.status,
          description: modalDraft.description, module: modalDraft.module,
          tasks: modalDraft.tasks || [], dependsOn: modalDraft.dependsOn || [],
        });
        if (!res) return;
        notify(`方案 ${res.result.id} 已更新`, 'success');
        setModal('planDetail'); setModalDraft({ id: res.result.id, file: res.result.file });
      } else if (modal === 'tasks') {
        res = await runProjectCommand('project.upsertTask', {
          title: modalDraft.title, description: modalDraft.description, assignee: modalDraft.assignee,
          status: modalDraft.status, priority: modalDraft.priority, planId: modalDraft.planId,
          progress: String(modalDraft.progress || '').trim() === '' ? undefined : Number(modalDraft.progress),
        });
        if (!res) return;
        notify(`已创建任务 ${res.result.id}`, 'success');
        setModal(null);
      } else if (modal === 'issueFix') {
        res = await runProjectCommand('project.recordIssueFix', {
          id: modalDraft.id, file: modalDraft.file, summary: modalDraft.summary,
          files: projectSplitList(modalDraft.files), result: modalDraft.result, note: modalDraft.note,
        });
        if (!res) return;
        notify(`已记录第 ${res.result.round} 轮修复，状态：${projectIssueStatusLabel(res.result.status)}`, 'success');
        setModal('issueDetail'); setModalDraft({ id: modalDraft.id, file: modalDraft.file });
      } else if (modal === 'decisions') {
        res = await runProjectCommand('project.appendDecision', {
          title: modalDraft.title, body: modalDraft.body, status: modalDraft.status, supersedes: modalDraft.supersedes || undefined,
        });
        if (!res) return;
        notify(`已追加决策 ${res.result.id}${res.result.supersedes ? '，旧决策已标为 superseded' : ''}`, 'success');
        setModal(null);
      } else if (modal === 'features' || modal === 'docs') {
        const slug = String(modalDraft.title || 'doc').trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'doc';
        res = await runProjectCommand('project.createDoc', { title: modalDraft.title, description: modalDraft.description, slug, kind: modal });
        if (!res) return;
        const newFile = res.result.file;
        notify(`已写入${modal === 'features' ? '功能' : '文档'}文件 ${res.result.id || newFile}`, 'success');
        if (generation.current !== startGen) return;
        setModal(null);
        activeRef.current = { workspace, file: newFile };
        setFilePath(newFile);
        await loadFileContent(workspace, newFile);
      }
    } catch (e) {
      if (generation.current !== startGen) return;
      setModalError((e && e.message) || '操作失败');
    } finally {
      if (generation.current === startGen) setModalBusy(false);
    }
  };

  const handleIssueStatus = async (issue, status) => {
    if (!issue || !status || status === issue.status) return;
    // Moving an issue out of 送测 through the status dropdown follows the same
    // result semantics as the explicit pass/fail buttons: failed → 待修复 and
    // passed → 已修复, and the latest round records the outcome.
    if (issue.status === 'testing' && status === 'open') return resolveIssueTest(issue, false);
    if (issue.status === 'testing' && status === 'fixed') return resolveIssueTest(issue, true);
    try {
      const res = await runProjectCommand('project.updateIssue', { id: issue.id, file: issue.file, status });
      if (res) notify(`问题 ${issue.id} 状态已改为「${projectIssueStatusLabel(status)}」`, 'success');
    } catch (e) { notify((e && e.message) || '更新问题状态失败', 'error'); }
  };

  const resolveIssueTest = async (issue, passed) => {
    if (!issue) return;
    try {
      const res = await runProjectCommand('project.resolveIssueTest', { id: issue.id, file: issue.file, passed });
      if (res) notify(passed ? `问题 ${issue.id} 送测通过，已修复` : `问题 ${issue.id} 送测未通过，已退回待修复`, 'success');
    } catch (e) { notify((e && e.message) || '登记送测结果失败', 'error'); }
  };

  const updateTaskStatus = async (task, status) => {
    if (!task || !status || status === task.status) return;
    try {
      const res = await runProjectCommand('project.upsertTask', { id: task.id, status });
      if (res) notify(`任务 ${task.id} 已移至「${projectTaskStatusLabel(status)}」`, 'success');
    } catch (e) { notify((e && e.message) || '更新任务状态失败', 'error'); }
  };

  const deleteItem = async (kind, item) => {
    if (!item) return;
    const label = kind === 'issues' ? '问题' : kind === 'plans' ? '方案' : '任务';
    if (typeof window.confirm === 'function' && !window.confirm(`确定删除${label} ${item.id}「${item.title || ''}」？该操作不可恢复。`)) return;
    try {
      const res = await runProjectCommand('project.deleteItem', { kind, id: item.id, file: item.file });
      if (!res) return;
      const detailKind = modal === 'issueDetail' && kind === 'issues' || modal === 'planDetail' && kind === 'plans' || modal === 'taskDetail' && kind === 'tasks';
      if (detailKind) setModal(null);
      notify(`已删除${label} ${item.id}`, 'success');
    } catch (e) { notify((e && e.message) || `删除${label}失败`, 'error'); }
  };

  const archiveItem = async (kind, item) => {
    if (!item) return;
    const label = kind === 'issues' ? '问题' : '任务';
    try {
      const res = await runProjectCommand('project.archiveItem', { kind, id: item.id, file: item.file });
      if (!res) return;
      const detailKind = modal === 'issueDetail' && kind === 'issues' || modal === 'taskDetail' && kind === 'tasks';
      if (detailKind) setModal(null);
      notify(`${label} ${item.id} 已归档，不再显示在界面中`, 'success');
    } catch (e) { notify((e && e.message) || `归档${label}失败`, 'error'); }
  };

  const project = list.find(p => p.workspacePath === selectedPath) || null;
  const relatedRooms = state.rooms.filter(r => normalizePathKey(r.workspacePath) === normalizePathKey(selectedPath));
  const files = (overview && overview.files) || [];
  const items = (overview && overview.items) || { features: [], issues: [], plans: [], decisions: [], tasks: [], docs: [] };
  const issues = items.issues || [];
  const plans = items.plans || [];
  const tasks = items.tasks || [];
  const decisions = items.decisions || [];
  const CATEGORY_TABS = [
    { id: 'features', label: '功能', code: 'feature' },
    { id: 'issues', label: '问题', code: 'issue' },
    { id: 'plans', label: '方案', code: 'plan' },
    { id: 'decisions', label: '决策', code: 'decision' },
    { id: 'docs', label: '文档', code: 'doc' },
    { id: 'tasks', label: '任务', code: 'task' },
  ];
  const activeTab = CATEGORY_TABS.find(t => t.id === activeKind) || CATEGORY_TABS[0];
  const categoryFiles = files.filter(f => f.kind === activeKind || (activeKind === 'docs' && f.kind === 'doc'));
  const categoryCounts = Object.fromEntries(CATEGORY_TABS.map(tab => [
    tab.id,
    ['issues', 'plans', 'tasks'].includes(tab.id)
      ? (items[tab.id] || []).length
      : files.filter(f => f.kind === tab.id || (tab.id === 'docs' && f.kind === 'doc')).length,
  ]));
  const treeScope = `${normalizePathKey(selectedPath)}|${activeKind}`;
  const treeKey = path => `${treeScope}|${path}`;
  const fileTree = buildProjectFileTree(categoryFiles);
  const setFolderExpanded = (path, expanded) => {
    const key = treeKey(path);
    setExpandedFolders(current => ({ ...current, [key]: expanded }));
  };
  const folderExpanded = path => expandedFolders[treeKey(path)] !== false;
  const renderFileTree = (node, depth = 0) => {
    const entries = projectTreeEntries(node);
    return entries.map(entry => {
      if (entry.type === 'folder') {
        const folder = entry.value;
        const open = folderExpanded(folder.path);
        return h('div', { key: `dir:${folder.path}`, className: 'crew-file-tree-branch' },
          h('button', {
            type: 'button', className: 'crew-file-tree-folder', 'aria-expanded': open,
            'aria-label': `${open ? '折叠' : '展开'}文件夹 ${folder.path}`,
            title: `${open ? '折叠' : '展开'} ${folder.path}`,
            style: { '--crew-tree-depth': depth },
            onClick: () => setFolderExpanded(folder.path, !open),
          },
            h('span', { className: 'crew-file-tree-chevron', 'aria-hidden': true }, h(Icon, { name: open ? 'chevronDown' : 'chevronRight', size: 12 })),
            h(Icon, { name: open ? 'folderOpen' : 'folder', size: 13 }),
            h('span', { className: 'crew-file-tree-name' }, folder.name),
            h('small', null, `${countProjectTreeFiles(folder)}`),
          ),
          open ? h('div', { className: 'crew-file-tree-children' }, renderFileTree(folder, depth + 1)) : null,
        );
      }
      const file = entry.value;
      const selected = file.path === filePath;
      return h('button', {
        key: `file:${file.path}`, type: 'button', 'aria-current': selected ? 'true' : undefined,
        className: 'crew-file-tree-file' + (selected ? ' active' : ''),
        style: { '--crew-tree-depth': depth },
        onClick: () => selectFile(file.path), title: file.path,
      },
        h(Icon, { name: 'file', size: 12 }),
        h('span', { className: 'crew-file-tree-name' }, file.name),
        file.generated ? h('span', { className: 'crew-file-tree-generated' }, '生成') : null,
      );
    });
  };
  const currentFileData = fileData && fileData.workspace === selectedPath && fileData.path === filePath ? fileData : null;
  const isSummary = currentFileData && currentFileData.path === 'SUMMARY.md';
  const editable = currentFileData && !isSummary;

  const chooseProjectDirectory = async () => {
    if (addProjectBusy) return;
    setAddProjectBusy(true); setAddProjectError('');
    try {
      const picked = await pickCrewProjectDirectory();
      if (!picked) return;
      const res = await hostProjectCommand('project.register', { path: picked });
      const added = res.result && res.result.project;
      if (!added || !added.workspacePath) throw new Error('Host 未返回已添加的项目工作区');
      notify(res.result && res.result.created === false ? `已打开已有项目工作区「${added.name || added.workspacePath}」` : `已添加项目工作区「${added.name || added.workspacePath}」`, 'success');
      try { window.dispatchEvent(new CustomEvent('crew-projects-changed')); } catch (e) { /* ignore */ }
      selectProject(added.workspacePath);
      refreshList();
    } catch (e) {
      setAddProjectError((e && e.message) || '添加项目工作区失败');
    } finally { setAddProjectBusy(false); }
  };

  const deleteProjectWorkspace = async project => {
    if (!project || deletingProjectPath) return;
    const targetPath = project.workspacePath;
    const name = project.name || targetPath;
    const boundRooms = Array.isArray(project.rooms) ? project.rooms : [];
    if (boundRooms.length) {
      notify(`「${name}」仍被 ${boundRooms.length} 个群聊绑定，请先在群聊设置中改绑其他工作区，再删除项目工作区`, 'error');
      return;
    }
    if (typeof window.confirm === 'function' && !window.confirm(`确定从 Crew 项目列表删除工作区「${name}」？\n只会移除登记，不会删除磁盘上的文件或 .project 数据。`)) return;
    setDeletingProjectPath(targetPath);
    try {
      await hostProjectCommand('project.remove', { path: targetPath });
      deletedPathsRef.current.add(targetPath);
      notify(`已删除项目工作区「${name}」（磁盘文件保留）`, 'success');
      try { window.dispatchEvent(new CustomEvent('crew-projects-changed')); } catch (e) { /* ignore */ }
      if (selectedPath === targetPath) {
        const next = (list.find(p => p && p.workspacePath !== targetPath && !deletedPathsRef.current.has(p.workspacePath)) || {}).workspacePath || '';
        resetSelection(next);
      }
      refreshList();
    } catch (e) {
      notify((e && e.message) || '删除项目工作区失败', 'error');
    } finally {
      setDeletingProjectPath('');
    }
  };

  // ── Structured views ─────────────────────────────────────────────────────
  const issueById = id => issues.find(issue => issue.id === id);
  const taskById = id => tasks.find(task => task.id === id);
  const planById = id => plans.find(plan => plan.id === id);
  const openIssueDetail = issue => openModal('issueDetail', { id: issue.id, file: issue.file });
  const openPlanDetail = plan => openModal('planDetail', { id: plan.id, file: plan.file });
  const openTaskDetail = task => openModal('taskDetail', { id: task.id, file: task.file });

  const renderIssueList = () => {
    if (!issues.length) {
      return h(EmptyState, { icon: 'alert', title: '暂无问题记录' }, '点击右上角「新建问题」，或在群里让 AI 团队记录 / 修复问题。');
    }
    return h('div', { className: 'crew-issue-list', role: 'list', 'aria-label': '问题列表' },
      issues.map(issue => {
        const problemSummary = projectIssueProblemSummary(issue);
        return h('article', { key: issue.file, className: 'crew-issue-card', role: 'listitem' },
          h('div', { className: 'crew-issue-main' },
            h('div', { className: 'crew-issue-title-row' },
              h('button', { type: 'button', className: 'crew-issue-summary', title: '查看问题详情', onClick: () => openIssueDetail(issue) }, issue.title),
              h('span', { className: 'crew-issue-status tone-' + projectIssueStatusTone(issue.status) }, projectIssueStatusLabel(issue.status)),
            ),
            h('div', { className: 'crew-issue-meta' },
              h(Chip, { tone: 'brand' }, `类型：${projectIssueTypeLabel(issue.type)}`),
              h(Chip, { tone: projectSeverityTone(issue.severity) }, `严重程度：${projectSeverityLabel(issue.severity)}`),
              issue.module ? h(Chip, { outline: true }, `模块：${issue.module}`) : null,
              issue.tasks && issue.tasks.length ? h(Chip, { outline: true }, `关联任务：${issue.tasks.join('、')}`) : null,
              issue.fixRounds && issue.fixRounds.length ? h(Chip, { outline: true }, `修复 ${issue.fixRounds.length} 轮`) : null,
            ),
            h('div', { className: 'crew-problem-progress-row' },
              h('div', {
                className: 'crew-problem-bar', role: 'img',
                'aria-label': `逐问题修复状态：${problemSummary.label}`,
                title: problemSummary.list.map(p => `${p.title} · ${projectProblemSeverityLabel(p.severity)} · ${projectIssueStatusLabel(p.status)}`).join('\n'),
              }, problemSummary.list.map(problem => h('span', {
                key: problem.key,
                className: 'crew-problem-seg ' + (problem.status === 'fixed' ? 'is-done' : 'severity-' + (problem.severity || 'medium')),
                title: `${problem.title} · ${projectProblemSeverityLabel(problem.severity)} · ${projectIssueStatusLabel(problem.status)}`,
                'aria-label': `${problem.title}：${projectProblemSeverityLabel(problem.severity)}，${projectIssueStatusLabel(problem.status)}`,
              }))),
              h('small', { className: 'crew-problem-count' }, problemSummary.label),
            ),
          ),
          h('div', { className: 'crew-issue-actions' },
            h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: () => openIssueDetail(issue) }, h(Icon, { name: 'eye', size: 12 }), '详情'),
            h('button', { type: 'button', className: 'crew-iconbtn', title: `归档问题 ${issue.id}`, 'aria-label': `归档问题 ${issue.id}`, onClick: () => archiveItem('issues', issue) }, h(Icon, { name: 'archive', size: 13 })),
          ),
        );
      }),
    );
  };

  const renderPlanNode = node => {
    const plan = node.item;
    const progress = projectPlanProgress(plan, tasks);
    return h('div', {
      key: node.key, className: 'crew-topology-node crew-plan-node',
      style: { left: node.x + 'px', top: node.y + 'px', width: node.width + 'px', height: node.height + 'px' },
    },
      h('button', { type: 'button', className: 'crew-topology-node-main', onClick: () => openPlanDetail(plan), title: `查看方案 ${plan.id}` },
        h('div', { className: 'crew-topology-node-head' },
          h('span', { className: 'crew-topology-kind plan' }, 'PLAN'),
          h('small', null, plan.id),
          h('span', { className: 'crew-topology-state' }, projectPlanStatusLabel(plan.status)),
        ),
        h('div', { className: 'crew-topology-node-title' }, plan.title),
        h('div', { className: 'crew-plan-progress-line' },
          h('span', null, progress.total ? `${progress.completed}/${progress.total} 任务完成` : '未关联任务'),
          h('strong', null, `${progress.progress}%`),
        ),
        h('div', { className: 'crew-progress-bar' }, h('span', { style: { width: progress.progress + '%' } })),
      ),
      h('button', { type: 'button', className: 'crew-topology-delete crew-iconbtn', title: `删除方案 ${plan.id}`, 'aria-label': `删除方案 ${plan.id}`, onClick: () => deleteItem('plans', plan) }, h(Icon, { name: 'trash', size: 12 })),
    );
  };

  const renderTopologyTaskNode = node => {
    const task = node.item;
    const progress = projectTaskCompletion(task);
    const linkedIssues = (task.issueIds || []).map(issueById).filter(Boolean);
    return h('div', {
      key: node.key, className: 'crew-topology-node crew-task-node',
      style: { left: node.x + 'px', top: node.y + 'px', width: node.width + 'px', height: node.height + 'px' },
    },
      h('button', { type: 'button', className: 'crew-topology-node-main', onClick: () => openTaskDetail(task), title: `查看任务 ${task.id}` },
        h('div', { className: 'crew-topology-node-head' },
          h('span', { className: 'crew-topology-kind task' }, 'TASK'),
          h('small', null, task.id),
          h('span', { className: 'crew-topology-state' }, projectTaskStatusLabel(task.status)),
        ),
        h('div', { className: 'crew-topology-node-title' }, task.title),
        h('div', { className: 'crew-plan-progress-line' },
          h('span', null, linkedIssues.length ? `关联问题 ${linkedIssues.length}` : '完成情况'),
          h('strong', null, `${progress}%`),
        ),
        h('div', { className: 'crew-progress-bar' }, h('span', { style: { width: progress + '%', background: projectCompletionColor(progress) } })),
      ),
      h('button', { type: 'button', className: 'crew-topology-delete crew-iconbtn', title: `归档任务 ${task.id}`, 'aria-label': `归档任务 ${task.id}`, onClick: () => archiveItem('tasks', task) }, h(Icon, { name: 'archive', size: 12 })),
    );
  };

  const renderPlanTopology = () => {
    if (!plans.length && !tasks.length) {
      return h(EmptyState, { icon: 'sparkle', title: '暂无方案与任务' }, '点击右上角「新建方案」创建方案，并在方案里关联任务；拓扑图会展示方案—任务关系和完成情况。');
    }
    const topology = buildPlanTopology(plans, tasks);
    return h('div', { className: 'crew-topology-scroll', role: 'region', 'aria-label': '方案拓扑图' },
      h('div', { className: 'crew-topology', style: { width: topology.width + 'px', height: topology.height + 'px' } },
        h('svg', { className: 'crew-topology-edges', width: topology.width, height: topology.height, 'aria-hidden': true },
          topology.edges.map(edge => h('path', {
            key: `${edge.from}->${edge.to}:${edge.type}`,
            d: edge.d, className: 'crew-topology-edge ' + edge.type,
          })),
        ),
        topology.nodes.map(node => node.kind === 'plan' ? renderPlanNode(node) : renderTopologyTaskNode(node)),
      ),
    );
  };

  const renderTaskBoard = () => {
    if (!tasks.length) {
      return h(EmptyState, { icon: 'task', title: '暂无任务' }, '点击右上角「新建任务」创建任务；测试中发现问题时可在任务卡上直接「新建问题」并自动关联。');
    }
    return h('div', { className: 'crew-task-lanes', role: 'list', 'aria-label': '任务看板' },
      PROJECT_TASK_LANES.map(lane => {
        const laneTasks = tasks.filter(task => task.status === lane.id);
        return h('section', { key: lane.id, className: 'crew-task-lane', 'aria-label': lane.label },
          h('div', { className: 'crew-task-lane-head' },
            h('span', null, lane.label),
            h('small', null, `${laneTasks.length}`),
          ),
          h('div', { className: 'crew-task-lane-body' },
            laneTasks.length === 0
              ? h('div', { className: 'crew-task-lane-empty' }, '暂无任务')
              : laneTasks.map(task => {
                const progress = projectTaskCompletion(task);
                const linkedIssues = (task.issueIds || []).map(issueById).filter(Boolean);
                return h('article', { key: task.file, className: 'crew-task-card', role: 'listitem' },
                  h('div', { className: 'crew-task-card-top' },
                    h('button', { type: 'button', className: 'crew-task-title', onClick: () => openTaskDetail(task), title: '查看任务详情' }, task.title),
                    h('button', { type: 'button', className: 'crew-iconbtn', title: `归档任务 ${task.id}`, 'aria-label': `归档任务 ${task.id}`, onClick: () => archiveItem('tasks', task) }, h(Icon, { name: 'archive', size: 12 })),
                  ),
                  h('div', { className: 'crew-task-meta' },
                    h('small', { className: 'crew-task-id' }, task.id),
                    task.assignee ? h(Chip, { outline: true }, task.assignee) : null,
                    task.priority ? h(Chip, { outline: true }, `优先级 ${task.priority}`) : null,
                    task.planIds && task.planIds.length ? h(Chip, { outline: true }, `方案 ${task.planIds.join('、')}`) : null,
                  ),
                  h('div', { className: 'crew-progress-row' },
                    h('div', { className: 'crew-progress-bar' }, h('span', { style: { width: progress + '%', background: projectCompletionColor(progress) } })),
                    h('span', null, `${progress}%`),
                  ),
                  linkedIssues.length ? h('div', { className: 'crew-task-issues' },
                    h('small', null, '关联问题'),
                    linkedIssues.map(issue => h('button', {
                      key: issue.file, type: 'button', className: 'crew-task-issue-link',
                      onClick: () => openIssueDetail(issue), title: '查看问题详情',
                    }, `${issue.id} · ${projectIssueStatusLabel(issue.status)}`)),
                  ) : null,
                  h('div', { className: 'crew-task-card-actions' },
                    h('select', {
                      className: 'crew-select crew-select-sm', value: task.status,
                      'aria-label': `更新任务 ${task.id} 状态`,
                      onChange: e => updateTaskStatus(task, e.target.value),
                    }, PROJECT_TASK_LANES.map(option => h('option', { key: option.id, value: option.id }, option.label))),
                    h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: () => openModal('issues', { taskId: task.id }) }, '新建问题'),
                    h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: () => openTaskDetail(task) }, '详情'),
                  ),
                );
              }),
          ),
        );
      }),
    );
  };

  const renderStructuredView = () => {
    if (activeKind === 'issues') {
      return h('div', { className: 'crew-structured-view' },
        h('div', { className: 'crew-view-hint' }, `问题列表 · ${issues.length} 条。每条包含类型、严重程度、修复状态与多轮修复摘要；点击「详情」查看。`),
        renderIssueList(),
      );
    }
    if (activeKind === 'plans') {
      return h('div', { className: 'crew-structured-view' },
        h('div', { className: 'crew-view-hint' }, `方案拓扑 · ${plans.length} 个方案 / ${tasks.length} 个任务。方案节点连线到关联任务，任务节点展示完成情况；点击节点查看详情。`),
        renderPlanTopology(),
      );
    }
    return h('div', { className: 'crew-structured-view' },
      h('div', { className: 'crew-view-hint' }, `任务看板 · ${tasks.length} 个任务。泳道：未开始 / 开发中 / 测试中 / 已完成；测试中发现问题可在卡片上直接新建关联问题。`),
      renderTaskBoard(),
    );
  };

  // ── Modal rendering ──────────────────────────────────────────────────────
  const currentIssue = overview && modal === 'issueDetail'
    ? issues.find(i => i.id === modalDraft.id || i.file === modalDraft.file) : null;
  const currentPlan = overview && (modal === 'planDetail' || modal === 'planEdit')
    ? plans.find(p => p.id === modalDraft.id || p.file === modalDraft.file) : null;
  const currentTask = overview && modal === 'taskDetail'
    ? tasks.find(t => t.id === modalDraft.id || t.file === modalDraft.file) : null;

  const renderIssueDetailModal = () => {
    const issue = currentIssue;
    if (!issue) return null;
    return h(Modal, {
      title: `问题详情 · ${issue.id}`, subtitle: `.project/${issue.file}`,
      onClose: () => { if (!modalBusy) setModal(null); }, width: 760,
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'crew-btn', onClick: () => archiveItem('issues', issue) }, h(Icon, { name: 'archive', size: 13 }), '归档问题'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-danger', onClick: () => deleteItem('issues', issue) }, h(Icon, { name: 'trash', size: 13 }), '删除问题'),
        h('span', { className: 'crew-spacer' }),
        h('button', { type: 'button', className: 'crew-btn', onClick: () => openModal('issueFix', { id: issue.id, file: issue.file, files: issue.files }) }, '记录本轮修复'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: () => setModal(null) }, '关闭'),
      ),
    },
      h('div', { className: 'crew-detail-meta' },
        h(Chip, { tone: 'brand' }, `问题类型：${projectIssueTypeLabel(issue.type)}`),
        h(Chip, { tone: projectSeverityTone(issue.severity) }, `严重程度：${projectSeverityLabel(issue.severity)}`),
        issue.module ? h(Chip, { outline: true }, `模块：${issue.module}`) : null,
        h('span', { className: 'crew-issue-status tone-' + projectIssueStatusTone(issue.status) }, projectIssueStatusLabel(issue.status)),
      ),
      h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, '修复状态'),
        h('div', { className: 'crew-detail-row' },
          h('select', {
            className: 'crew-select', value: issue.status, 'aria-label': '问题修复状态',
            onChange: e => handleIssueStatus(issue, e.target.value),
          }, PROJECT_ISSUE_STATUS_ORDER.map(status => h('option', { key: status, value: status }, projectIssueStatusLabel(status)))),
          issue.status === 'testing' ? h(React.Fragment, null,
            h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-primary', onClick: () => resolveIssueTest(issue, true) }, '送测通过 → 已修复'),
            h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-danger', onClick: () => resolveIssueTest(issue, false) }, '送测未通过 → 待修复'),
          ) : null,
        ),
        issue.status === 'testing' ? h('div', { className: 'crew-helper' }, '送测未通过会把状态退回「待修复」，并把最近一轮结果记为「未通过」。') : null,
      ),
      h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, '具体问题'),
        h(RichText, { text: issue.description || '（暂无描述）' }),
      ),
      (issue.problems && issue.problems.length) ? h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, `子问题修复状态（${projectIssueProblemSummary(issue).label}）`),
        h('div', { className: 'crew-problem-list' }, issue.problems.map((problem, index) => h('div', { key: `${index}:${problem.title}`, className: 'crew-problem-row' },
          h('span', { className: 'crew-problem-row-title' }, h('i', { className: 'crew-problem-dot ' + (problem.status === 'fixed' ? 'is-done' : 'severity-' + (problem.severity || 'medium')) }), problem.title),
          h('span', { className: 'crew-problem-severity sev-' + (problem.severity || 'medium') }, projectProblemSeverityLabel(problem.severity)),
          h('span', { className: 'crew-issue-status tone-' + projectIssueStatusTone(problem.status) }, projectIssueStatusLabel(problem.status)),
        ))),
        h('div', { className: 'crew-helper' }, '修改问题文档「## 问题状态」表格中对应行的状态并保存，刷新概览后进度条与这里会同步更新。'),
      ) : null,
      issue.workaround && issue.workaround !== '暂无' ? h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, '临时方案'),
        h(RichText, { text: issue.workaround }),
      ) : null,
      h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, '涉及文件'),
        issue.files && issue.files.length
          ? h('div', { className: 'crew-file-chips' }, issue.files.map(file => h('code', { key: file, className: 'crew-file-chip' }, file)))
          : h('div', { className: 'crew-helper' }, '暂未记录涉及文件'),
      ),
      h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, '关联任务'),
        issue.tasks && issue.tasks.length
          ? h('div', { className: 'crew-file-chips' }, issue.tasks.map(id => {
            const task = taskById(id);
            return h('span', { key: id, className: 'crew-file-chip' }, task ? `${task.id} · ${task.title}（${projectTaskStatusLabel(task.status)}）` : `${id}（任务不存在）`);
          }))
          : h('div', { className: 'crew-helper' }, '尚未关联任务'),
      ),
      h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, `修复记录（${issue.fixRounds ? issue.fixRounds.length : 0} 轮）`),
        issue.fixRounds && issue.fixRounds.length
          ? h('div', { className: 'crew-fix-rounds' }, issue.fixRounds.map((round, index) => h('div', { key: `${round.round}-${index}`, className: 'crew-fix-round' },
            h('div', { className: 'crew-fix-round-head' },
              h('strong', null, `第 ${round.round} 轮`),
              round.date ? h('small', null, round.date) : null,
              h('span', { className: 'crew-fix-result is-' + (round.result || 'pending') }, PROJECT_FIX_RESULT_LABELS[round.result] || '待验证'),
            ),
            h('div', { className: 'crew-fix-summary' }, round.summary || '（未填写摘要）'),
            round.files && round.files.length ? h('div', { className: 'crew-file-chips' }, round.files.map(file => h('code', { key: file, className: 'crew-file-chip' }, file))) : null,
            round.note ? h('div', { className: 'crew-helper' }, `备注：${round.note}`) : null,
          )))
          : h('div', { className: 'crew-helper' }, '还没有修复记录。点击「记录本轮修复」写入摘要与涉及文件。'),
      ),
    );
  };

  const renderPlanDetailModal = () => {
    const plan = currentPlan;
    if (!plan) return null;
    const progress = projectPlanProgress(plan, tasks);
    return h(Modal, {
      title: `方案详情 · ${plan.id}`, subtitle: `.project/${plan.file}`,
      onClose: () => { if (!modalBusy) setModal(null); }, width: 720,
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'crew-btn crew-btn-danger', onClick: () => deleteItem('plans', plan) }, h(Icon, { name: 'trash', size: 13 }), '删除方案'),
        h('span', { className: 'crew-spacer' }),
        h('button', { type: 'button', className: 'crew-btn', onClick: () => openModal('planEdit', { item: plan }) }, '编辑方案'),
        h('button', { type: 'button', className: 'crew-btn', onClick: () => openModal('tasks', { planId: plan.id }) }, '新建关联任务'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: () => setModal(null) }, '关闭'),
      ),
    },
      h('div', { className: 'crew-detail-meta' },
        h(Chip, { tone: 'brand' }, `状态：${projectPlanStatusLabel(plan.status)}`),
        h(Chip, { outline: true }, `${progress.completed}/${progress.total} 任务完成 · ${progress.progress}%`),
        (plan.dependsOn || []).length ? h(Chip, { outline: true }, `前置方案：${plan.dependsOn.join('、')}`) : null,
      ),
      h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, '方案说明'),
        h(RichText, { text: String(plan.body || '').replace(/^\s*#\s+.*(?:\r?\n)+/, '').trim() || '（暂无说明）' }),
      ),
      h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, `关联任务（${progress.linked.length}）`),
        progress.linked.length
          ? h('div', { className: 'crew-plan-task-list' }, progress.linked.map(task => h('div', { key: task.file, className: 'crew-plan-task-row' },
            h('button', { type: 'button', className: 'crew-linkbtn', onClick: () => openTaskDetail(task) }, `${task.id} · ${task.title}`),
            h('span', { className: 'crew-issue-status tone-' + (task.status === 'done' ? 'success' : task.status === 'testing' ? 'brand' : '') }, projectTaskStatusLabel(task.status)),
            h('span', { className: 'crew-task-progress-text' }, `${projectTaskCompletion(task)}%`),
          )))
          : h('div', { className: 'crew-helper' }, '尚未关联任务。可点击「编辑方案」勾选任务，或在任务看板新建任务并选择所属方案。'),
      ),
    );
  };

  const renderTaskDetailModal = () => {
    const task = currentTask;
    if (!task) return null;
    const progress = projectTaskCompletion(task);
    const linkedIssues = (task.issueIds || []).map(issueById).filter(Boolean);
    return h(Modal, {
      title: `任务详情 · ${task.id}`, subtitle: `.project/${task.file}`,
      onClose: () => { if (!modalBusy) setModal(null); }, width: 720,
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'crew-btn', onClick: () => archiveItem('tasks', task) }, h(Icon, { name: 'archive', size: 13 }), '归档任务'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-danger', onClick: () => deleteItem('tasks', task) }, h(Icon, { name: 'trash', size: 13 }), '删除任务'),
        h('span', { className: 'crew-spacer' }),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: () => openModal('issues', { taskId: task.id }) }, '新建关联问题'),
        h('button', { type: 'button', className: 'crew-btn', onClick: () => setModal(null) }, '关闭'),
      ),
    },
      h('div', { className: 'crew-detail-meta' },
        h('span', { className: 'crew-issue-status tone-' + (task.status === 'done' ? 'success' : task.status === 'testing' ? 'brand' : '') }, projectTaskStatusLabel(task.status)),
        h(Chip, { outline: true }, `完成度 ${progress}%`),
        task.assignee ? h(Chip, { outline: true }, `负责人：${task.assignee}`) : null,
        task.priority ? h(Chip, { outline: true }, `优先级：${task.priority}`) : null,
        (task.planIds || []).length ? h(Chip, { outline: true }, `所属方案：${task.planIds.join('、')}`) : null,
      ),
      h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, '任务状态'),
        h('select', {
          className: 'crew-select', value: task.status, 'aria-label': '任务状态',
          onChange: e => updateTaskStatus(task, e.target.value),
        }, PROJECT_TASK_LANES.map(lane => h('option', { key: lane.id, value: lane.id }, lane.label))),
      ),
      h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, '说明与验收标准'),
        h(RichText, { text: String(task.body || '').replace(/^\s*#\s+.*(?:\r?\n)+/, '').trim() || '（暂无说明）' }),
      ),
      h('div', { className: 'crew-progress-row' },
        h('div', { className: 'crew-progress-bar' }, h('span', { style: { width: progress + '%', background: projectCompletionColor(progress) } })),
        h('span', null, `${progress}%`),
      ),
      h('div', { className: 'crew-detail-section' },
        h('div', { className: 'crew-detail-label' }, `关联问题（${linkedIssues.length}）`),
        linkedIssues.length
          ? h('div', { className: 'crew-plan-task-list' }, linkedIssues.map(issue => h('div', { key: issue.file, className: 'crew-plan-task-row' },
            h('button', { type: 'button', className: 'crew-linkbtn', onClick: () => openIssueDetail(issue) }, `${issue.id} · ${issue.title}`),
            h('span', { className: 'crew-issue-status tone-' + projectIssueStatusTone(issue.status) }, projectIssueStatusLabel(issue.status)),
            h('small', null, projectSeverityLabel(issue.severity)),
          )))
          : h('div', { className: 'crew-helper' }, '暂无关联问题。测试中发现问题时点击「新建关联问题」，会自动把问题挂到这个任务。'),
      ),
    );
  };

  const renderCreateModal = () => {
    if (!modal) return null;
    if (modal === 'issueDetail') return renderIssueDetailModal();
    if (modal === 'planDetail') return renderPlanDetailModal();
    if (modal === 'taskDetail') return renderTaskDetailModal();
    const titles = {
      issues: '新建问题', plans: '新建方案', planEdit: '编辑方案', tasks: '新建任务',
      issueFix: '记录本轮修复', decisions: '追加决策', features: '新建功能文档', docs: '新建文档',
    };
    const labels = {
      issues: '创建问题', plans: '创建方案', planEdit: '保存方案', tasks: '创建任务',
      issueFix: '记录修复并送测', decisions: '追加决策', features: '写入功能文档', docs: '写入文档',
    };
    const title = titles[modal] || '新建条目';
    const footer = h(React.Fragment, null,
      h('button', { type: 'button', className: 'crew-btn', onClick: () => { if (!modalBusy) setModal(null); }, disabled: modalBusy }, '取消'),
      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: submitModal, disabled: modalBusy }, modalBusy ? '写入中…' : (labels[modal] || '确定')),
    );
    return h(Modal, {
      title, subtitle: `写入 .project/ · 工作区：${selectedPath}`,
      onClose: () => { if (!modalBusy) setModal(null); }, width: modal === 'issueFix' ? 600 : 620, footer,
    },
      modalError ? h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, modalError)) : null,
      modal !== 'issueFix' ? h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '标题', h('small', null, '必填')),
        h('input', {
          className: 'crew-input', value: modalDraft.title || '',
          placeholder: modal === 'issues' ? '问题的一句话摘要' : modal === 'plans' || modal === 'planEdit' ? '方案标题' : modal === 'tasks' ? '任务标题' : modal === 'decisions' ? '决定了什么' : '文档标题',
          onChange: e => setModalField('title', e.target.value),
        }),
      ) : null,
      modal === 'issues' ? h(React.Fragment, null,
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '问题类型'),
            h('select', { className: 'crew-select', value: modalDraft.type || 'bug', onChange: e => setModalField('type', e.target.value) },
              PROJECT_ISSUE_TYPES.map(t => h('option', { key: t.id, value: t.id }, t.label)))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '严重程度'),
            h('select', { className: 'crew-select', value: modalDraft.severity || 'medium', onChange: e => setModalField('severity', e.target.value) },
              PROJECT_SEVERITIES.map(s => h('option', { key: s.id, value: s.id }, `${s.id} · ${s.label}`))))),
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '修复状态'),
            h('select', { className: 'crew-select', value: modalDraft.status || 'open', onChange: e => setModalField('status', e.target.value) },
              PROJECT_ISSUE_STATUS_ORDER.map(status => h('option', { key: status, value: status }, projectIssueStatusLabel(status))))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '模块'),
            h('input', { className: 'crew-input', value: modalDraft.module || '', placeholder: '例如 project-knowledge', onChange: e => setModalField('module', e.target.value) }))),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '具体问题 / 现象'),
          h('textarea', { className: 'crew-textarea', rows: 4, value: modalDraft.description || '', onChange: e => setModalField('description', e.target.value), placeholder: '发现了什么问题？涉及哪些场景？' })),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '临时方案'),
          h('textarea', { className: 'crew-textarea', rows: 2, value: modalDraft.workaround || '', onChange: e => setModalField('workaround', e.target.value), placeholder: '可选；没有就留空' })),
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '涉及文件'),
            h('input', { className: 'crew-input', value: modalDraft.files || '', placeholder: 'src/a.js, src/b.js（逗号分隔）', onChange: e => setModalField('files', e.target.value) })),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '关联任务'),
            h('select', { className: 'crew-select', value: modalDraft.taskId || '', onChange: e => setModalField('taskId', e.target.value) },
              h('option', { value: '' }, '不关联任务'),
              tasks.map(task => h('option', { key: task.id, value: task.id }, `${task.id} · ${task.title}`))))),
        h('div', { className: 'crew-helper' }, '问题会写入 issues/I-xxx-*.md；修复过程在详情里逐轮记录摘要。'),
      ) : null,
      (modal === 'plans' || modal === 'planEdit') ? h(React.Fragment, null,
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '方案状态'),
            h('select', { className: 'crew-select', value: modalDraft.status || 'draft', onChange: e => setModalField('status', e.target.value) },
              Object.keys(PROJECT_PLAN_STATUS_LABELS).map(status => h('option', { key: status, value: status }, PROJECT_PLAN_STATUS_LABELS[status])))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '模块'),
            h('input', { className: 'crew-input', value: modalDraft.module || '', placeholder: '可选', onChange: e => setModalField('module', e.target.value) }))),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '方案说明'),
          h('textarea', { className: 'crew-textarea', rows: 5, value: modalDraft.description || '', onChange: e => setModalField('description', e.target.value), placeholder: '目标、范围、里程碑与验收口径' })),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '关联任务（拓扑图会把方案节点连到这些任务）'),
          tasks.length ? h('div', { className: 'crew-check-list' }, tasks.map(task => h('label', { key: task.id, className: 'crew-check-item' },
            h('input', { type: 'checkbox', checked: (modalDraft.tasks || []).includes(task.id), onChange: () => toggleDraftList('tasks', task.id) }),
            h('span', null, `${task.id} · ${task.title}`),
            h('small', null, projectTaskStatusLabel(task.status)),
          ))) : h('div', { className: 'crew-helper' }, '还没有任务，可先创建任务再回来关联。')),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '前置方案（拓扑图会画依赖连线）'),
          plans.filter(p => p.id !== modalDraft.id).length
            ? h('div', { className: 'crew-check-list' }, plans.filter(p => p.id !== modalDraft.id).map(plan => h('label', { key: plan.id, className: 'crew-check-item' },
              h('input', { type: 'checkbox', checked: (modalDraft.dependsOn || []).includes(plan.id), onChange: () => toggleDraftList('dependsOn', plan.id) }),
              h('span', null, `${plan.id} · ${plan.title}`),
              h('small', null, projectPlanStatusLabel(plan.status)),
            ))) : h('div', { className: 'crew-helper' }, '没有其他方案可作为前置。')),
        h('div', { className: 'crew-helper' }, '方案以拓扑图展示；关联任务节点会显示完成进度与状态。'),
      ) : null,
      modal === 'tasks' ? h(React.Fragment, null,
        h('div', { className: 'crew-form-grid three' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '负责人'),
            h('input', { className: 'crew-input', value: modalDraft.assignee || '', placeholder: '员工姓名或 you', onChange: e => setModalField('assignee', e.target.value) })),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '状态'),
            h('select', { className: 'crew-select', value: modalDraft.status || 'todo', onChange: e => setModalField('status', e.target.value) },
              PROJECT_TASK_LANES.map(lane => h('option', { key: lane.id, value: lane.id }, lane.label)))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '优先级'),
            h('select', { className: 'crew-select', value: modalDraft.priority || 'medium', onChange: e => setModalField('priority', e.target.value) },
              h('option', { value: 'low' }, '低'), h('option', { value: 'medium' }, '中'), h('option', { value: 'high' }, '高'))),
        ),
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '所属方案'),
            h('select', { className: 'crew-select', value: modalDraft.planId || '', onChange: e => setModalField('planId', e.target.value) },
              h('option', { value: '' }, '不关联方案'),
              plans.map(plan => h('option', { key: plan.id, value: plan.id }, `${plan.id} · ${plan.title}`)))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '进度（0–100，可选）'),
            h('input', { className: 'crew-input', type: 'number', min: 0, max: 100, value: modalDraft.progress || '', placeholder: '不填则按清单/状态估算', onChange: e => setModalField('progress', e.target.value) }))),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '说明与验收标准'),
          h('textarea', { className: 'crew-textarea', rows: 5, value: modalDraft.description || '', onChange: e => setModalField('description', e.target.value), placeholder: '可用 - [ ] / - [x] 写验收清单，完成度会自动计算。' })),
        h('div', { className: 'crew-helper' }, '任务会写入 tasks/T-xxx-*.md，并按未开始 / 开发中 / 测试中 / 已完成四条泳道展示。'),
      ) : null,
      modal === 'issueFix' ? h(React.Fragment, null,
        h('div', { className: 'crew-helper' }, `为问题 ${modalDraft.id} 追加一轮修复记录；保存后状态会按结果更新，旧轮次摘要不会被覆盖。`),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '本轮修复摘要', h('small', null, '必填')),
          h('textarea', { className: 'crew-textarea', rows: 4, value: modalDraft.summary || '', onChange: e => setModalField('summary', e.target.value), placeholder: '这一轮改了什么、怎么修的' })),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '本轮涉及文件'),
          h('input', { className: 'crew-input', value: modalDraft.files || '', placeholder: 'src/a.js, src/b.js（逗号分隔）', onChange: e => setModalField('files', e.target.value) })),
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '本轮结果'),
            h('select', { className: 'crew-select', value: modalDraft.result || 'pending', onChange: e => setModalField('result', e.target.value) },
              h('option', { value: 'pending' }, '待验证（状态 → 送测）'),
              h('option', { value: 'passed' }, '已通过（状态 → 已修复）'),
              h('option', { value: 'failed' }, '未通过（状态 → 待修复）'))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '备注'),
            h('input', { className: 'crew-input', value: modalDraft.note || '', placeholder: '可选，例如测试未通过原因', onChange: e => setModalField('note', e.target.value) }))),
        h('div', { className: 'crew-helper' }, '送测后未通过：请把状态设为待修复（选择「未通过」或在详情点「送测未通过」）。'),
      ) : null,
      modal === 'decisions' ? h(React.Fragment, null,
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '状态'),
            h('select', { className: 'crew-select', value: modalDraft.status || 'accepted', onChange: e => setModalField('status', e.target.value) },
              h('option', { value: 'accepted' }, 'accepted · 已定'), h('option', { value: 'proposed' }, 'proposed · 提议中'))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '取代旧决策'),
            h('select', { className: 'crew-select', value: modalDraft.supersedes || '', onChange: e => setModalField('supersedes', e.target.value) },
              h('option', { value: '' }, '不取代'),
              decisions.filter(d => d.status === 'accepted').map(d => h('option', { key: d.id, value: d.id }, `${d.id} · ${d.title}`)))),
        ),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '正文', h('small', null, '背景 / 决定 / 后果')),
          h('textarea', { className: 'crew-textarea', rows: 6, value: modalDraft.body || '', onChange: e => setModalField('body', e.target.value), placeholder: 'Markdown 正文；创建后正文不可修改（决策只追加）。' })),
      ) : null,
      (modal === 'features' || modal === 'docs') ? h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '文档内容 / 说明'),
        h('textarea', { className: 'crew-textarea', rows: 10, value: modalDraft.description || '', onChange: e => setModalField('description', e.target.value), placeholder: 'Markdown 文档内容…' }),
      ) : null,
      h('div', { className: 'crew-helper' },
        modal === 'decisions' ? '新决策写成新文件；若选择了「取代旧决策」，旧决策的状态会被改为 superseded，正文保持不变。'
          : modal === 'issues' ? '会按顺序生成 I-xxx 文件并自动重建 SUMMARY.md。'
            : modal === 'plans' || modal === 'planEdit' ? '方案写入 plans/ 并自动重建 SUMMARY.md。'
              : modal === 'tasks' ? '任务写入 tasks/ 并自动重建 SUMMARY.md；与群聊任务板的 Host 记录分别存在。'
                : modal === 'issueFix' ? '修复记录按轮次追加在问题正文的「修复记录」下。'
                  : '写入对应的 .project/ 子目录并自动重建 SUMMARY.md。'),
    );
  };

  return h('div', { className: 'crew-view' },
    h('div', { className: 'crew-view-head' },
      h('div', null,
        h('div', { className: 'crew-view-title' }, '项目'),
      h('div', { className: 'crew-view-sub' }, '项目知识真实读写：只操作已登记项目工作区（通过目录选择器显式添加或群聊绑定）下的 .project/ 目录。问题用信息块列表、方案用拓扑图、任务用看板泳道展示；编辑规则见 .project/README.md；SUMMARY.md 由工具生成、不可手改；决策只追加。演示工作区位于隔离 DSH 的 crew-workspaces 下；真实项目目录只有在你通过目录选择器明确选取后才会被访问。'),
      ),
    ),
    h('div', { className: 'crew-projects' },
      h('aside', { className: 'crew-project-list' },
        h('div', { className: 'crew-row-between', style: { padding: '8px 6px 6px', gap: '6px' } },
          h('div', { className: 'crew-pane-title' }, `项目工作区 · ${list.length}`),
          h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: chooseProjectDirectory, disabled: addProjectBusy, title: '选择本机已有项目目录并添加为团队项目' }, h(Icon, { name: 'plus', size: 12 }), addProjectBusy ? '选择中…' : '添加工作区'),
        ),
        addProjectError ? h('div', { className: 'crew-helper', style: { color: 'var(--dsw-alias-state-error-primary)', margin: '0 8px 6px' } }, addProjectError) : null,
        list.length === 0
          ? h(EmptyState, { icon: 'folder', title: '还没有项目工作区' }, '点击「添加工作区」通过目录选择器选取本机已有项目目录，或在新建群聊时绑定工作区；这里会出现它的 .project/ 知识。')
          : list.map(p => h('div', {
            key: p.workspacePath, className: 'crew-project-item' + (p.workspacePath === selectedPath ? ' active' : ''),
          },
            h('button', {
              type: 'button', className: 'crew-project-item-main',
              'aria-current': p.workspacePath === selectedPath ? 'true' : undefined,
              onClick: () => selectProject(p.workspacePath),
            },
              h('div', { className: 'crew-project-item-name' }, p.name || p.workspacePath),
              h('div', { className: 'crew-project-item-path', title: p.workspacePath }, p.workspacePath),
              h('div', { className: 'crew-row', style: { gap: '4px', flexWrap: 'wrap', marginTop: '2px' } },
                p.initialized ? h(Chip, { tone: 'success' }, '.project/ 已初始化') : h(Chip, { tone: 'warn' }, '.project/ 未初始化'),
                h(Chip, { outline: true }, `${(p.rooms || []).length} 个群聊`),
                p.error ? h(Chip, { tone: 'danger', title: p.error.message }, p.error.code === 'workspace_not_found' ? '工作区不存在' : '读取失败') : null,
              ),
            ),
            h('button', {
              type: 'button', className: 'crew-iconbtn danger crew-project-item-delete',
              title: Array.isArray(p.rooms) && p.rooms.length
                ? `仍被 ${p.rooms.length} 个群聊绑定，先在群聊设置中改绑其他工作区`
                : '删除项目工作区（仅移除登记，不删除磁盘文件）',
              'aria-label': `删除项目工作区「${p.name || p.workspacePath}」`,
              disabled: Boolean(deletingProjectPath),
              onClick: () => deleteProjectWorkspace(p),
            }, h(Icon, { name: 'trash', size: 12 })),
          )),
        h('div', { className: 'crew-side-note', style: { margin: '10px 4px 0' } },
          '项目知识是项目自己的，只留在工作区的 .project/ 里；员工换项目时只带人设、记忆与技能包。'),
      ),
      h('div', { className: 'crew-project-detail' },
        !selectedPath
          ? h(EmptyState, { icon: 'folder', title: '请选择一个项目工作区' }, '暂无可用项目。')
          : overviewError
            ? h('div', { className: 'crew-panel' },
              h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, overviewError)),
              h('div', { className: 'crew-row', style: { marginTop: '10px' } },
                h('button', { type: 'button', className: 'crew-btn', onClick: () => loadOverview(selectedPath) }, '重试'),
                project && !project.initialized && String(project.error && project.error.code) !== 'workspace_not_found'
                  ? h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: initProject }, '初始化 .project')
                  : null,
              ),
            )
            : overviewLoading && !overview
              ? h('div', { className: 'crew-panel' }, h('div', { className: 'crew-boot', style: { padding: '40px 0' } }, h('span', { className: 'crew-spinner' }), h('span', null, '正在读取 .project/ …')))
              : overview
                ? h(React.Fragment, null,
                  h('div', { className: 'crew-panel' },
                    h('div', { className: 'crew-row-between' },
                      h('div', { className: 'crew-panel-title', style: { margin: 0 } }, h(Icon, { name: 'folder', size: 15 }), (overview.manifest && overview.manifest.name) || (project && project.name) || selectedPath),
                      h('div', { className: 'crew-row', style: { gap: '5px', flexWrap: 'wrap' } },
                        ((overview.manifest && overview.manifest.stack) || []).map((s, i) => h(Chip, { key: i, outline: true }, s)),
                      ),
                    ),
                    h('div', { className: 'crew-project-pathline', style: { marginTop: '10px' } }, h(Icon, { name: 'folder', size: 12 }), selectedPath),
                    overview.manifest && overview.manifest.description ? h('div', { className: 'crew-project-desc' }, overview.manifest.description) : null,
                    h('div', { className: 'crew-row', style: { gap: '6px', flexWrap: 'wrap', marginTop: '10px' } },
                      h(Chip, { tone: 'success' }, '项目知识不外带'),
                      h(Chip, { tone: 'brand' }, '.project/ 真实读写'),
                      overview.initialized
                        ? h(React.Fragment, null,
                           ...CATEGORY_TABS.map(tab => h(Chip, { key: tab.id, outline: true }, `${tab.id} ${categoryCounts[tab.id] || 0}`)),
                        )
                        : null,
                    ),
                    overview.initialized ? null : h('div', { className: 'crew-row', style: { marginTop: '12px' } },
                      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: initProject }, h(Icon, { name: 'plus', size: 13 }), '初始化 .project'),
                      h('span', { className: 'crew-helper' }, '将创建 features / issues / plans / decisions / tasks 目录、README.md 默认编辑规则与 SUMMARY.md 摘要。已有文件不会被覆盖。'),
                    ),
                  ),
                  h('div', { className: 'crew-panel' },
                    h('div', { className: 'crew-panel-title' }, h(Icon, { name: 'chat', size: 15 }), `绑定这个工作区的群聊（${relatedRooms.length}）`),
                    relatedRooms.length === 0
                      ? h('div', { className: 'crew-helper' }, '没有群聊绑定到这个工作区。')
                      : relatedRooms.map(r => h('div', { key: r.id, className: 'crew-room-ref' },
                        h(Icon, { name: 'chat', size: 13 }),
                        h('span', { style: { fontWeight: 600 } }, r.name),
                        h('span', { className: 'crew-helper', style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, r.topic),
                        h(Chip, { tone: 'brand' }, `${MODE_NAME[displayModeOf(r)]}模式`),
                      )),
                  ),
                   h('div', { className: 'crew-panel crew-project-knowledge' },
                     h('div', { className: 'crew-project-knowledge-head' },
                       h('div', { className: 'crew-row-between', style: { gap: '10px', flexWrap: 'wrap' } },
                         h('div', { className: 'crew-project-doc-title' },
                           h(Icon, { name: 'file', size: 15 }),
                           h('span', { className: 'crew-project-doc-title-text' }, '项目文档'),
                           h('small', { className: 'crew-project-doc-subtitle' }, '工作区 .project 目录下'),
                         ),
                         h('div', { className: 'crew-row', style: { gap: '6px', flexWrap: 'wrap' } },
                           overview.initialized ? h(React.Fragment, null,
                             h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-primary', onClick: () => openModal(activeKind) }, h(Icon, { name: 'plus', size: 12 }), `新建${activeTab.label}`),
                             h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: syncSummary, title: '按当前 .project 文件重新生成 SUMMARY.md（工具生成，不手改）' }, h(Icon, { name: 'rotate', size: 12 }), '同步摘要'),
                           ) : null,
                         ),
                       ),
                       overview.initialized
                         ? h('div', { className: 'crew-project-kind-tabs', role: 'tablist', 'aria-label': '项目知识分类' },
                             CATEGORY_TABS.map(tab => h('button', {
                               key: tab.id, type: 'button', role: 'tab', 'aria-selected': activeKind === tab.id,
                               className: 'crew-project-kind-tab' + (activeKind === tab.id ? ' active' : ''),
                               onClick: () => selectKind(tab.id),
                              },
                                h('span', { className: 'crew-project-kind-label' }, tab.label),
                                h('small', null, `(${tab.code})`),
                                h('em', { className: 'crew-project-kind-count' }, `${categoryCounts[tab.id] || 0}`),
                              )),
                           )
                         : null,
                     ),
                     overview.initialized
                       ? h('div', { className: 'crew-project-knowledge-body' },
                           structuredView
                             ? renderStructuredView()
                             : h(React.Fragment, null,
                                 h('div', { className: 'crew-file-tree-pane' },
                                   h('div', { className: 'crew-file-tree-heading' },
                                     h('span', null, activeTab.label),
                                     h('span', null, `${categoryFiles.length} 个文件`),
                                   ),
                                   categoryFiles.length
                                     ? h('div', { className: 'crew-file-tree', role: 'group', 'aria-label': `${activeTab.label} 文件树` }, renderFileTree(fileTree))
                                     : h('div', { className: 'crew-file-tree-empty' }, '此分类暂无文件'),
                                 ),
                                 h('div', { className: 'crew-file-content' },
                                   h('div', { className: 'crew-file-content-head' },
                                     h(Icon, { name: 'file', size: 12 }),
                                     h('span', { className: 'crew-file-content-path', title: filePath }, filePath ? `.project/${filePath}` : '文件预览'),
                                     editable && !editing ? h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: () => { setDraft(currentFileData.content); setEditing(true); setFileError(''); } }, '编辑') : null,
                                     editing ? h(React.Fragment, null,
                                       h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: () => { setEditing(false); setDraft(currentFileData.content); setFileError(''); }, disabled: saving }, '取消'),
                                       h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-primary', onClick: saveFile, disabled: saving }, saving ? '保存中…' : '保存'),
                                     ) : null,
                                     isSummary ? h(Chip, { tone: 'success' }, '工具生成 · 只读') : null,
                                   ),
                                   fileError ? h('div', { className: 'crew-warnbox error', style: { margin: '10px' } }, h(Icon, { name: 'alert', size: 14 }), h('div', null, fileError)) : null,
                                   fileLoading
                                     ? h('div', { className: 'crew-empty' }, h('span', { className: 'crew-spinner' }), '正在读取文件…')
                                     : editing && currentFileData
                                       ? h('textarea', {
                                         className: 'crew-textarea', value: draft, onChange: e => setDraft(e.target.value),
                                         style: { flex: 1, minHeight: '300px', border: 'none', borderRadius: 0, fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: '11.5px', lineHeight: 1.75, resize: 'vertical' },
                                         'aria-label': '编辑项目文件',
                                       })
                                       : currentFileData
                                         ? h('pre', { className: 'crew-file-pre' }, currentFileData.content)
                                         : h('div', { className: 'crew-empty' }, h('div', { className: 'crew-empty-icon' }, h(Icon, { name: 'file', size: 20 })), h('strong', null, '从上方文件树选择文件'),
                                           filePath === 'SUMMARY.md' ? 'SUMMARY.md 由工具生成，不能手动修改。' : null),
                                 ),
                               ),
                             )
                         : h(EmptyState, { icon: 'folder', title: '.project/ 尚未初始化' }, '点击上方「初始化 .project」创建默认目录、README 编辑规则和摘要。'),
                   ),
                )
                : null,
      ),
    ),
    renderCreateModal(),
  );
}
