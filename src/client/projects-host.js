// E2 Projects view backed by the Host project-knowledge API. Structured
// project workspaces (issues / plans / tasks) use dedicated information-block,
// topology and kanban views; features / decisions use structured blocks; docs keep the file browser.
function normalizePathKey(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function HostProjectsView({ state = {}, projects, onProjectsChanged, notify, focusPath = '', focusSeq = 0, embeddedPath = '', onHostResult }) {
  const embedded = Boolean(embeddedPath);
  const list = Array.isArray(projects) ? projects : [];
  const initialWorkspace = embeddedPath || (list[0] ? list[0].workspacePath : '');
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
  const [decisionDeleting, setDecisionDeleting] = useState('');
  const [readmeModal, setReadmeModal] = useState({ open: false, loading: false, error: '', content: '', workspace: '' });
  const [addProjectDraft, setAddProjectDraft] = useState(null);
  const [metaEdit, setMetaEdit] = useState(null);
  const [organizeAi, setOrganizeAi] = useState({ checked: false, available: false, reason: '', model: null });
  const [organize, setOrganize] = useState({ open: false, loading: false, error: '', preview: null, applying: false });
  const [featureModuleFilter, setFeatureModuleFilter] = useState('');
  const [showInactiveFeatures, setShowInactiveFeatures] = useState(false);
  const [listCollapsed, setListCollapsed] = useState(() => {
    try { return window.localStorage.getItem('dsh-crew-projects-list-collapsed') === '1'; } catch (e) { return false; }
  });
  const toggleListCollapsed = () => setListCollapsed(prev => {
    const next = !prev;
    try { window.localStorage.setItem('dsh-crew-projects-list-collapsed', next ? '1' : '0'); } catch (e) { /* ignore */ }
    return next;
  });
  const saving = Boolean(savingKey && fileData && savingKey.workspace === selectedPath && savingKey.file === fileData.path);
  const structuredView = activeKind === 'issues' || activeKind === 'plans' || activeKind === 'tasks' || activeKind === 'features' || activeKind === 'decisions';

  useEffect(() => {
    if (embedded) return;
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
  }, [list, selectedPath, embedded]);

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
      let ov
      try {
        ov = await hostGetProject(path)
      } catch (firstErr) {
        if (embedded && firstErr && firstErr.code === 'workspace_not_bound') {
          const name = String(path).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'project'
          await hostProjectCommand('project.register', { path, name })
          ov = await hostGetProject(path)
        } else {
          throw firstErr
        }
      }
      if (reqId !== generation.current || activeRef.current.workspace !== path) return null;
      setOverview(ov);
      const files = (ov && ov.files) || [];
      // The docs category only exposes files under .project/docs/. Root files
      // such as README.md / SUMMARY.md / project.yaml are not docs-tab files;
      // README has its own read-only viewer and SUMMARY is shown by the
      // structured knowledge views. Prefer an explicit preferred category file
      // or the first docs-folder file instead of selecting a root file.
      const categoryKinds = ['features', 'issues', 'plans', 'decisions', 'tasks', 'docs'];
      const preferred = preferredFile ? files.find(f => f.path === preferredFile && categoryKinds.includes(f.kind)) : null;
      const wantedFile = preferred || files.find(f => f.kind === 'docs');
      const wanted = wantedFile ? wantedFile.path : '';
      if (wanted) {
        const kind = wantedFile.kind;
        setActiveKind(kind);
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

  useEffect(() => {
    if (embedded || !selectedPath) {
      setOrganizeAi({ checked: true, available: false, reason: '请在项目页选择工作区后使用整理文档', model: null });
      return;
    }
    let cancelled = false;
    setOrganizeAi({ checked: false, available: false, reason: '', model: null });
    hostGetPersonaAiStatus().then(res => {
      if (cancelled) return;
      setOrganizeAi({ checked: true, available: Boolean(res && res.available), reason: (res && res.reason) || '', model: (res && res.model) || null });
    }).catch(() => {
      if (!cancelled) setOrganizeAi({ checked: true, available: false, reason: '无法确认 DSH 默认模型是否可用', model: null });
    });
    return () => { cancelled = true; };
  }, [selectedPath, embedded]);

  const selectProject = path => {
    if (!path || path === activeRef.current.workspace) return;
    setReadmeModal({ open: false, loading: false, error: '', content: '', workspace: '' });
    setOrganize({ open: false, loading: false, error: '', preview: null, applying: false });
    setMetaEdit(null);
    setFeatureModuleFilter(''); setShowInactiveFeatures(false);
    generation.current += 1;
    activeRef.current = { workspace: path, file: '' };
    setSelectedPath(path);
    setOverview(null); setOverviewError(''); setOverviewLoading(false);
    setFileData(null); setFilePath(''); setDraft(''); setFileError(''); setFileLoading(false);
    setEditing(false); setSavingKey(null); setModal(null); setModalBusy(false); setModalError('');
  };
  const resetSelection = next => {
    setReadmeModal({ open: false, loading: false, error: '', content: '', workspace: '' });
    setOrganize({ open: false, loading: false, error: '', preview: null, applying: false });
    setMetaEdit(null);
    setFeatureModuleFilter(''); setShowInactiveFeatures(false);
    generation.current += 1;
    activeRef.current = { workspace: next, file: '' };
    setSelectedPath(next);
    setOverview(null); setOverviewError(''); setOverviewLoading(false);
    setFileData(null); setFilePath(''); setDraft(''); setFileError(''); setFileLoading(false);
    setEditing(false); setSavingKey(null); setModal(null); setModalBusy(false); setModalError('');
  };
  const closeReadme = () => setReadmeModal({ open: false, loading: false, error: '', content: '', workspace: '' });
  const openReadme = async () => {
    const workspace = selectedPath;
    if (!workspace) return;
    setReadmeModal({ open: true, loading: true, error: '', content: '', workspace });
    try {
      const res = await hostReadProjectFile(workspace, 'README.md');
      if (activeRef.current.workspace !== workspace) return;
      const content = (res && res.file && res.file.content) || '';
      setReadmeModal(prev => prev.open && prev.workspace === workspace
        ? { open: true, loading: false, error: '', content, workspace }
        : prev);
    } catch (e) {
      if (activeRef.current.workspace !== workspace) return;
      const error = (e && e.message) || '读取 README.md 失败';
      setReadmeModal(prev => prev.open && prev.workspace === workspace
        ? { open: true, loading: false, error, content: '', workspace }
        : prev);
    }
  };
  const focusPendingRef = useRef('');
  useEffect(() => {
    if (!embedded && focusPath && focusSeq) {
      focusPendingRef.current = focusPath;
      selectProject(focusPath);
    }
  }, [focusSeq, embedded]);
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
    else if (kind === 'issueDetail' || kind === 'planDetail' || kind === 'taskDetail' || kind === 'decisionDetail') setModalDraft({ id: extra.id || '', file: extra.file || '' });
    else if (kind === 'decisions') setModalDraft({ title: '', body: '', level: 'standard', scope: 'global', feature: '' });
    else if (kind === 'decisionEdit') setModalDraft({
      id: source ? source.id || '' : '', file: source ? source.file || '' : '',
      title: source ? source.title || '' : '', body: projectDecisionContent(source),
      level: source ? source.level || 'standard' : 'standard',
      scope: source ? source.scope || 'global' : 'global',
      feature: source ? source.feature || '' : '',
    });
    else if (kind === 'features') setModalDraft({
      title: '', status: 'done', version: '1', modules: '', summary: '', files: '', related: '',
      supersedes: '', description: '', implementation: '', relatedContent: '', notes: '',
    });
    else if (kind === 'featureEdit') setModalDraft({
      id: source ? source.id || '' : '', file: source ? source.file || '' : '',
      title: source ? source.title || '' : '', status: source ? source.status || 'done' : 'done',
      version: source ? String(source.version || '1') : '1',
      modules: source ? projectFeatureModules(source).join(', ') : '',
      summary: source ? source.summary || '' : '',
      files: source && Array.isArray(source.files) ? source.files.join(', ') : '',
      related: source && Array.isArray(source.related) ? source.related.join(', ') : '',
      supersedes: source && Array.isArray(source.supersedes) ? source.supersedes.join(', ') : '',
      description: source ? source.description || '' : '',
      implementation: source ? source.implementation || '' : '',
      relatedContent: source ? source.relatedContent || '' : '',
      notes: source ? source.notes || '' : '',
    });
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
    const needsTitle = ['issues', 'plans', 'planEdit', 'tasks', 'decisions', 'decisionEdit', 'features', 'featureEdit', 'docs'].includes(modal);
    if (needsTitle && !String(modalDraft.title || '').trim()) { setModalError(modal === 'planEdit' ? '请填写方案标题' : '请填写标题'); return; }
    if (modal === 'issueFix' && !String(modalDraft.summary || '').trim()) { setModalError('请填写本轮修复摘要'); return; }
    if ((modal === 'decisions' || modal === 'decisionEdit') && (modalDraft.scope || 'global') === 'feature' && !String(modalDraft.feature || '').trim()) {
      setModalError('请选择这条功能规则针对的功能块'); return;
    }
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
      } else if (modal === 'decisions' || modal === 'decisionEdit') {
        const payload = {
          title: modalDraft.title, body: modalDraft.body || '',
          level: modalDraft.level || 'standard',
          scope: modalDraft.scope || 'global',
          feature: (modalDraft.scope || 'global') === 'feature' ? String(modalDraft.feature || '').trim() : '',
        };
        if (modal === 'decisionEdit') {
          res = await runProjectCommand('project.updateDecision', { ...payload, id: modalDraft.id, file: modalDraft.file });
          if (!res) return;
          notify(`决策 ${res.result.id} 已更新`, 'success');
        } else {
          res = await runProjectCommand('project.appendDecision', payload);
          if (!res) return;
          notify(`已添加决策 ${res.result.id}`, 'success');
        }
        setModal(null);
      } else if (modal === 'features' || modal === 'featureEdit') {
        res = await runProjectCommand('project.saveFeature', {
          ...(modal === 'featureEdit' ? { id: modalDraft.id, file: modalDraft.file } : {}),
          title: modalDraft.title, status: modalDraft.status || 'done', version: modalDraft.version || '1',
          modules: projectSplitList(modalDraft.modules), summary: modalDraft.summary || '',
          files: projectSplitList(modalDraft.files), related: projectSplitList(modalDraft.related),
          supersedes: projectSplitList(modalDraft.supersedes),
          description: modalDraft.description || '', implementation: modalDraft.implementation || '',
          relatedContent: modalDraft.relatedContent || '', notes: modalDraft.notes || '',
        });
        if (!res) return;
        const archived = res.result && Array.isArray(res.result.archived) ? res.result.archived : [];
        notify(`${modal === 'featureEdit' ? '功能块已更新' : '已创建功能块'} ${res.result.id} v${res.result.version}${archived.length ? `；旧版本 ${archived.join('、')} 已归档` : ''}`, 'success');
        setModal(null);
      } else if (modal === 'docs') {
        const slug = String(modalDraft.title || 'doc').trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'doc';
        res = await runProjectCommand('project.createDoc', { title: modalDraft.title, description: modalDraft.description, slug, kind: 'docs' });
        if (!res) return;
        const newFile = res.result.file;
        notify(`已写入文档文件 ${res.result.id || newFile}`, 'success');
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
  const relatedRooms = (Array.isArray(state.rooms) ? state.rooms : [])
    .filter(r => normalizePathKey(r.workspacePath) === normalizePathKey(selectedPath));
  const files = (overview && overview.files) || [];
  const items = (overview && overview.items) || { features: [], issues: [], plans: [], decisions: [], tasks: [], docs: [] };
  const issues = items.issues || [];
  const plans = items.plans || [];
  const tasks = items.tasks || [];
  const decisions = items.decisions || [];
  const features = items.features || [];
  const CATEGORY_TABS = [
    { id: 'features', label: '功能', code: 'feature' },
    { id: 'issues', label: '问题', code: 'issue' },
    { id: 'plans', label: '方案', code: 'plan' },
    { id: 'decisions', label: '决策', code: 'decision' },
    { id: 'docs', label: '文档', code: 'doc' },
    { id: 'tasks', label: '任务', code: 'task' },
  ];
  const activeTab = CATEGORY_TABS.find(t => t.id === activeKind) || CATEGORY_TABS[0];
  // docs shows ONLY .project/docs/ files (scan marks them kind 'docs'); root
  // README/SUMMARY/other loose files are kind 'doc' and must not leak into it.
  const categoryFiles = files.filter(f => f.kind === activeKind);
  const categoryCounts = Object.fromEntries(CATEGORY_TABS.map(tab => [
    tab.id,
    ['issues', 'plans', 'tasks', 'decisions'].includes(tab.id)
      ? (items[tab.id] || []).length
      : tab.id === 'features'
        ? features.filter(f => projectFeatureCurrent(f)).length
        : files.filter(f => f.kind === tab.id).length,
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
  const isReadme = currentFileData && currentFileData.path === 'README.md';
  const editable = currentFileData && !isSummary && !isReadme;

  const chooseProjectDirectory = async () => {
    if (addProjectBusy) return;
    setAddProjectBusy(true); setAddProjectError('');
    try {
      const picked = await pickCrewProjectDirectory();
      if (!picked) return;
      const baseName = String(picked).replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || '未命名项目';
      setAddProjectDraft({ path: picked, name: baseName, error: '' });
    } catch (e) {
      setAddProjectError((e && e.message) || '添加项目工作区失败');
    } finally { setAddProjectBusy(false); }
  };

  const confirmAddProject = async () => {
    if (!addProjectDraft || addProjectBusy) return;
    const name = String(addProjectDraft.name || '').trim();
    if (!name) { setAddProjectDraft(prev => prev ? { ...prev, error: '请填写项目名称' } : prev); return; }
    if (name.length > 120) { setAddProjectDraft(prev => prev ? { ...prev, error: '项目名称过长（最多 120 字）' } : prev); return; }
    setAddProjectBusy(true);
    setAddProjectDraft(prev => prev ? { ...prev, error: '' } : prev);
    try {
      const res = await hostProjectCommand('project.register', { path: addProjectDraft.path, name });
      const added = res.result && res.result.project;
      if (!added || !added.workspacePath) throw new Error('Host 未返回已添加的项目工作区');
      if (res.state && typeof onHostResult === 'function') onHostResult(res);
      notify(res.result && res.result.created === false ? `已打开已有项目工作区「${name}」` : `已添加项目工作区「${name}」`, 'success');
      setAddProjectDraft(null);
      try { window.dispatchEvent(new CustomEvent('crew-projects-changed')); } catch (e) { /* ignore */ }
      if (activeRef.current.workspace === added.workspacePath) loadOverview(added.workspacePath);
      else selectProject(added.workspacePath);
      refreshList();
    } catch (e) {
      setAddProjectDraft(prev => prev ? { ...prev, error: (e && e.message) || '添加项目工作区失败' } : prev);
    } finally { setAddProjectBusy(false); }
  };

  const openMetaEdit = mode => {
    if (!overview || !overview.initialized) return;
    const value = mode === 'rename'
      ? String((overview.manifest && overview.manifest.name) || (project && project.name) || '')
      : String((overview.manifest && overview.manifest.notes) || '');
    setMetaEdit({ mode, value, error: '', busy: false });
  };

  const saveMetaEdit = async () => {
    if (!metaEdit || metaEdit.busy || !selectedPath) return;
    const value = metaEdit.mode === 'rename' ? String(metaEdit.value || '').trim() : String(metaEdit.value || '');
    if (metaEdit.mode === 'rename' && !value) { setMetaEdit(prev => ({ ...prev, error: '请填写项目名称' })); return; }
    if (metaEdit.mode === 'rename' && value.length > 120) { setMetaEdit(prev => ({ ...prev, error: '项目名称过长（最多 120 字）' })); return; }
    if (metaEdit.mode === 'notes' && value.length > 60000) { setMetaEdit(prev => ({ ...prev, error: '项目笔记过长（最多 60000 字）' })); return; }
    setMetaEdit(prev => ({ ...prev, busy: true, error: '' }));
    try {
      if (metaEdit.mode === 'rename') {
        const res = await hostProjectCommand('project.rename', { path: selectedPath, name: value });
        if (res && res.state && typeof onHostResult === 'function') onHostResult(res);
        notify(`项目已重命名为「${value}」`, 'success');
        setMetaEdit(null);
        refreshList();
        try { window.dispatchEvent(new CustomEvent('crew-projects-changed')); } catch (e) { /* ignore */ }
        await loadOverview(selectedPath);
      } else {
        const res = await hostProjectCommand('project.setNotes', { path: selectedPath, notes: value });
        if (res && res.project) setOverview(res.project);
        notify('项目笔记已保存，并已写入摘要', 'success');
        setMetaEdit(null);
        refreshList();
      }
    } catch (e) {
      setMetaEdit(prev => prev ? { ...prev, busy: false, error: (e && e.message) || '保存失败' } : prev);
    }
  };

  const openOrganize = async () => {
    if (!selectedPath || organize.loading || organize.applying) return;
    if (!organizeAi.available) { notify(organizeAi.reason || 'DSH 默认模型不可用，无法整理文档', 'error'); return; }
    const workspace = selectedPath;
    setOrganize({ open: true, loading: true, error: '', preview: null, applying: false });
    try {
      const preview = await hostPreviewProjectOrganize(workspace);
      if (activeRef.current.workspace !== workspace) return;
      setOrganize({ open: true, loading: false, error: '', preview, applying: false });
    } catch (e) {
      if (activeRef.current.workspace !== workspace) return;
      setOrganize({ open: true, loading: false, error: (e && e.message) || '整理预览失败', preview: null, applying: false });
    }
  };

  const closeOrganize = () => {
    if (organize.applying) return;
    setOrganize({ open: false, loading: false, error: '', preview: null, applying: false });
  };

  const applyOrganize = async () => {
    const preview = organize.preview;
    if (!preview || organize.applying || !selectedPath) return;
    const workspace = selectedPath;
    setOrganize(prev => ({ ...prev, applying: true, error: '' }));
    try {
      const res = await hostApplyProjectOrganize(workspace, preview.previewId);
      if (activeRef.current.workspace !== workspace) return;
      if (res && res.project) setOverview(res.project);
      const result = (res && res.result) || {};
      notify(`项目文档已整理${result.backupDir ? `，旧文件备份在 ${result.backupDir}` : ''}`, 'success');
      setOrganize({ open: false, loading: false, error: '', preview: null, applying: false });
      refreshList();
      try { window.dispatchEvent(new CustomEvent('crew-projects-changed')); } catch (e) { /* ignore */ }
      await loadOverview(workspace);
    } catch (e) {
      if (activeRef.current.workspace !== workspace) return;
      setOrganize(prev => ({ ...prev, applying: false, error: (e && e.message) || '整理文档失败' }));
    }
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

  const openFeatureEdit = feature => {
    if (!feature) return;
    openModal('featureEdit', { item: feature });
  };

  const renderFeatureCard = feature => {
    const modules = projectFeatureModules(feature);
    const archived = projectFeatureArchived(feature);
    const status = feature.status || 'planned';
    const open = () => { if (!archived) openFeatureEdit(feature); };
    return h('article', {
      key: feature.file || feature.id,
      className: 'crew-feature-card' + (archived ? ' archived' : ''),
      role: archived ? 'listitem' : 'button',
      tabIndex: archived ? undefined : 0,
      title: archived ? undefined : '点击查看或编辑功能块完整内容',
      'data-feature-id': feature.id || '',
      onClick: archived ? undefined : open,
      onKeyDown: archived ? undefined : event => {
        if (event && (event.key === 'Enter' || event.key === ' ')) {
          if (typeof event.preventDefault === 'function') event.preventDefault();
          open();
        }
      },
    },
      h('div', { className: 'crew-feature-head' },
        h('h3', { className: 'crew-feature-title' }, feature.title || feature.file || '未命名功能'),
        h('span', { className: 'crew-feature-status tone-' + projectFeatureStatusTone(status) }, projectFeatureStatusLabel(status)),
      ),
      h('div', { className: 'crew-feature-modules', 'aria-label': '模块标签' },
        modules.length
          ? modules.map(m => h('span', {
            key: m,
            className: 'crew-feature-module-tag tone-' + projectModuleTagTone(m),
          }, `#${m}`))
          : h('span', { className: 'crew-feature-module-empty' }, '未标记模块'),
      ),
      h('p', { className: 'crew-feature-summary' }, feature.summary || '（暂无摘要）'),
    );
  };

  const renderFeatureBlocks = () => {
    const inactiveCount = features.filter(f => !projectFeatureCurrent(f)).length;
    const base = features.filter(f => showInactiveFeatures || projectFeatureCurrent(f));
    const moduleOptions = [];
    for (const feature of features) {
      for (const mod of projectFeatureModules(feature)) if (!moduleOptions.includes(mod)) moduleOptions.push(mod);
    }
    const activeFilter = featureModuleFilter && moduleOptions.includes(featureModuleFilter) ? featureModuleFilter : '';
    const moduleCount = mod => base.filter(f => projectFeatureModules(f).includes(mod)).length;
    const filtered = base.filter(f => !activeFilter || projectFeatureModules(f).includes(activeFilter));
    return h(React.Fragment, null,
      (moduleOptions.length || inactiveCount) ? h('div', { className: 'crew-feature-toolbar' },
        moduleOptions.length ? h('div', { className: 'crew-feature-filters', role: 'group', 'aria-label': '按模块筛选功能块' },
          h('button', {
            type: 'button', className: 'crew-feature-filter-chip' + (!activeFilter ? ' active' : ''),
            'aria-pressed': !activeFilter, onClick: () => setFeatureModuleFilter(''),
          }, `全部 ${base.length}`),
          moduleOptions.map(mod => h('button', {
            key: mod, type: 'button',
            className: 'crew-feature-filter-chip' + (activeFilter === mod ? ' active' : ''),
            'aria-pressed': activeFilter === mod, onClick: () => setFeatureModuleFilter(mod),
          }, `#${mod} ${moduleCount(mod)}`)),
        ) : null,
        inactiveCount ? h('button', {
          type: 'button', className: 'crew-feature-filter-chip archive-toggle' + (showInactiveFeatures ? ' active' : ''),
          'aria-pressed': showInactiveFeatures, onClick: () => setShowInactiveFeatures(v => !v),
        }, showInactiveFeatures ? `隐藏归档/已放弃 (${inactiveCount})` : `显示归档/已放弃 (${inactiveCount})`) : null,
      ) : null,
      filtered.length
        ? h('div', { className: 'crew-feature-list', role: 'list', 'aria-label': '功能块列表' }, filtered.map(feature => renderFeatureCard(feature)))
        : h(EmptyState, { icon: 'folder', title: activeFilter ? `没有模块「${activeFilter}」的功能块` : '还没有功能块' },
          activeFilter ? '切换其他模块或点「全部」查看所有功能。' : '方案和任务完成、问题关闭后，把已交付的能力沉淀为功能块；也可点击右上角「新建功能」手动记录。'),
    );
  };

  const renderStructuredView = () => {
    const readmeButton = h('button', {
      type: 'button', className: 'crew-btn crew-btn-sm crew-view-readme-btn',
      title: '查看项目规则 README.md（只读）', 'aria-label': '查看项目 README.md（只读）',
      onClick: openReadme,
    }, h(Icon, { name: 'file', size: 12 }), 'README');
    const topologyButton = h('button', {
      type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost crew-view-topology-btn',
      title: '在独立窗口中放大查看方案拓扑', 'aria-label': '独立窗口查看方案拓扑',
      disabled: !plans.length && !tasks.length,
      onClick: () => openModal('planTopology'),
    }, h(Icon, { name: 'expand', size: 12 }), '独立窗口查看');
    const withReadme = (hint, body, actions = null) => h('div', { className: 'crew-structured-view' },
      h('div', { className: 'crew-view-hint-row' },
        h('div', { className: 'crew-view-hint' }, hint),
        h('div', { className: 'crew-view-actions' }, actions, readmeButton),
      ),
      body,
    );
    if (activeKind === 'features') {
      const activeCount = features.filter(f => projectFeatureCurrent(f)).length;
      const inactiveCount = features.length - activeCount;
      return withReadme(
        `功能块 · ${activeCount} 个功能${inactiveCount ? ` / ${inactiveCount} 个归档或已放弃` : ''}。卡片显示标题、状态、模块 tag 与摘要；同一模块的 tag 颜色保持一致；点击卡片查看或编辑完整内容。`,
        renderFeatureBlocks(),
      );
    }
    if (activeKind === 'issues') {
      return withReadme(`问题列表 · ${issues.length} 条。每条包含类型、严重程度、修复状态与多轮修复摘要；点击「详情」查看。`, renderIssueList());
    }
    if (activeKind === 'decisions') {
      return withReadme(`决策规则 · ${decisions.length} 条。决策分全局规则与针对特定功能的规则，执行力度分「严格执行 / 规范 / 建议」；用户可手动编辑或删除；AI 可以新增决策，不能删除，也不能主动修改（修改需用户明确授权）。`, renderDecisionList());
    }
    if (activeKind === 'plans') {
      return withReadme(`方案拓扑 · ${plans.length} 个方案 / ${tasks.length} 个任务。方案节点连线到关联任务，任务节点展示完成情况；点击节点查看详情。`, renderPlanTopology(), topologyButton);
    }
    return withReadme(`任务看板 · ${tasks.length} 个任务。泳道：未开始 / 开发中 / 测试中 / 已完成；测试中发现问题可在卡片上直接新建关联问题。`, renderTaskBoard());
  };

  const openDecisionEdit = decision => openModal('decisionEdit', { item: decision });
  const openDecisionDetail = decision => openModal('decisionDetail', { id: decision && decision.id || '', file: decision && decision.file || '' });
  const deleteDecision = async decision => {
    if (!decision || decisionDeleting) return;
    if (typeof window.confirm === 'function' && !window.confirm(`确定删除决策 ${decision.id}「${decision.title || ''}」？删除后不可恢复。`)) return;
    setDecisionDeleting(decision.id || decision.file || '');
    try {
      const res = await runProjectCommand('project.deleteDecision', { id: decision.id, file: decision.file });
      if (res) notify(`已删除决策 ${res.result.id}`, 'success');
    } catch (e) {
      notify((e && e.message) || '删除决策失败', 'error');
    } finally {
      setDecisionDeleting('');
    }
  };
  const renderDecisionList = () => {
    if (!decisions.length) {
      return h(EmptyState, { icon: 'file', title: '还没有决策规则' },
        '把长期有效的规则记成决策：可以设置全局或针对特定功能，以及执行力度（严格执行 / 规范 / 建议）。点击右上角「新建决策」手动添加；AI 也可以在对话中新增决策。');
    }
    const sorted = decisions.slice().sort((a, b) => {
      const byDate = String(b && b.date || '').localeCompare(String(a && a.date || ''));
      return byDate || String(b && b.id || '').localeCompare(String(a && a.id || ''));
    });
    return h('div', { className: 'crew-decision-list', role: 'list', 'aria-label': '决策规则列表' },
      sorted.map((decision, index) => {
        const level = PROJECT_DECISION_LEVEL_ORDER.includes(decision.level) ? decision.level : 'standard';
        const scope = String(decision.scope || 'global') === 'feature' || decision.feature ? 'feature' : 'global';
        const status = String(decision.status || 'accepted');
        const featureRef = String(decision.feature || '').trim();
        const featureHit = featureRef ? features.find(f => String(f.id || '') === featureRef || f.file === featureRef) : null;
        const scopeText = scope === 'feature'
          ? `针对功能：${featureHit ? `${featureHit.id} · ${featureHit.title || featureHit.file}` : (featureRef || '未指定')}`
          : '全局规则';
        const content = projectDecisionContent(decision);
        const preview = content.length > 260 ? `${content.slice(0, 260).trimEnd()}…` : content;
        return h('article', {
          key: decision.file || decision.id || `decision-${index}`,
          className: 'crew-decision-card level-' + level + (status === 'superseded' || status === 'rejected' ? ' inactive' : ''),
          role: 'listitem',
        },
          h('div', { className: 'crew-decision-head' },
            h('div', { className: 'crew-decision-title-wrap' },
              h('span', { className: 'crew-decision-id' }, decision.id || 'D-?'),
              h('h3', { className: 'crew-decision-title' }, decision.title || decision.file || '未命名决策'),
            ),
            h('div', { className: 'crew-decision-badges' },
              h('span', { className: 'crew-decision-level tone-' + projectDecisionLevelTone(level) }, `执行力度：${projectDecisionLevelLabel(level)}`),
              h('span', { className: 'crew-decision-scope' }, scopeText),
              h('span', { className: 'crew-decision-status tone-' + projectDecisionStatusTone(status) }, projectDecisionStatusLabel(status)),
              decision.date ? h('span', { className: 'crew-decision-date' }, decision.date) : null,
            ),
          ),
          content ? h('div', { className: 'crew-decision-body' }, preview) : h('div', { className: 'crew-decision-body empty' }, '（暂无规则正文）'),
          h('div', { className: 'crew-decision-foot' },
            h('span', { className: 'crew-decision-file' }, `.project/${decision.file || ''}`),
            h('button', {
              type: 'button', className: 'crew-btn crew-btn-sm',
              onClick: () => openDecisionDetail(decision),
            }, '查看'),
            h('button', {
              type: 'button', className: 'crew-btn crew-btn-sm',
              onClick: () => openDecisionEdit(decision),
            }, '编辑'),
            h('button', {
              type: 'button', className: 'crew-btn crew-btn-sm crew-btn-danger',
              disabled: decisionDeleting === (decision.id || decision.file),
              onClick: () => deleteDecision(decision),
            }, h(Icon, { name: 'trash', size: 12 }), decisionDeleting === (decision.id || decision.file) ? '删除中…' : '删除'),
          ),
        );
      }),
    );
  };

  // ── Modal rendering ──────────────────────────────────────────────────────
  const currentIssue = overview && modal === 'issueDetail'
    ? issues.find(i => i.id === modalDraft.id || i.file === modalDraft.file) : null;
  const currentPlan = overview && (modal === 'planDetail' || modal === 'planEdit')
    ? plans.find(p => p.id === modalDraft.id || p.file === modalDraft.file) : null;
  const currentTask = overview && modal === 'taskDetail'
    ? tasks.find(t => t.id === modalDraft.id || t.file === modalDraft.file) : null;
  const currentDecision = overview && modal === 'decisionDetail'
    ? decisions.find(d => d.id === modalDraft.id || d.file === modalDraft.file) : null;

  const renderDecisionDetailModal = () => {
    const decision = currentDecision;
    if (!decision) return null;
    const level = PROJECT_DECISION_LEVEL_ORDER.includes(decision.level) ? decision.level : 'standard';
    const scope = String(decision.scope || 'global') === 'feature' || decision.feature ? 'feature' : 'global';
    const status = String(decision.status || 'accepted');
    const featureRef = String(decision.feature || '').trim();
    const featureHit = featureRef ? features.find(f => String(f.id || '') === featureRef || f.file === featureRef) : null;
    const scopeText = scope === 'feature'
      ? `针对功能：${featureHit ? `${featureHit.id} · ${featureHit.title || featureHit.file}` : (featureRef || '未指定')}`
      : '全局规则';
    return h(Modal, {
      title: `决策详情 · ${decision.id || 'D-?'}`, subtitle: `.project/${decision.file || ''}`,
      onClose: () => { if (!modalBusy) setModal(null); }, width: 680,
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: () => openDecisionEdit(decision) }, '编辑决策'),
        h('span', { className: 'crew-spacer' }),
        h('button', { type: 'button', className: 'crew-btn', onClick: () => setModal(null) }, '关闭'),
      ),
    },
      h('div', { className: 'crew-detail-meta' },
        h('span', { className: 'crew-decision-level tone-' + projectDecisionLevelTone(level) }, `执行力度：${projectDecisionLevelLabel(level)}`),
        h('span', { className: 'crew-decision-scope' }, scopeText),
        h('span', { className: 'crew-decision-status tone-' + projectDecisionStatusTone(status) }, projectDecisionStatusLabel(status)),
        decision.date ? h('span', { className: 'crew-decision-date' }, decision.date) : null,
      ),
      h('h3', { className: 'crew-decision-title', style: { marginTop: '4px' } }, decision.title || decision.file || '未命名决策'),
      h('div', { className: 'crew-decision-body', style: { maxHeight: 'none', WebkitLineClamp: 'unset', display: 'block', flex: 'none' } }, projectDecisionContent(decision) || '（暂无规则正文）'),
    );
  };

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

  const renderPlanTopologyModal = () => h(Modal, {
    title: '方案拓扑 · 独立窗口',
    subtitle: `方案 ${plans.length} 个 / 任务 ${tasks.length} 个 · 放大查看完整拓扑，点击节点查看详情`,
    onClose: () => setModal(null), width: 1280,
    footer: h(React.Fragment, null,
      h('span', { className: 'crew-helper' }, '窗口内可滚动查看完整拓扑；点击方案或任务节点查看详情。'),
      h('span', { className: 'crew-spacer' }),
      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: () => setModal(null) }, '关闭'),
    ),
  },
    plans.length || tasks.length
      ? h('div', { className: 'crew-topology-window' }, renderPlanTopology())
      : h(EmptyState, { icon: 'sparkle', title: '暂无方案与任务' }, '当前项目还没有可展示的方案或任务节点。'),
  );

  const renderCreateModal = () => {
    if (!modal) return null;
    if (modal === 'planTopology') return renderPlanTopologyModal();
    if (modal === 'issueDetail') return renderIssueDetailModal();
    if (modal === 'decisionDetail') return renderDecisionDetailModal();
    if (modal === 'planDetail') return renderPlanDetailModal();
    if (modal === 'taskDetail') return renderTaskDetailModal();
    const titles = {
      issues: '新建问题', plans: '新建方案', planEdit: '编辑方案', tasks: '新建任务',
      issueFix: '记录本轮修复', decisions: '新建决策', decisionEdit: '编辑决策', features: '新建功能块', featureEdit: '编辑功能块', docs: '新建文档',
    };
    const labels = {
      issues: '创建问题', plans: '创建方案', planEdit: '保存方案', tasks: '创建任务',
      issueFix: '记录修复并送测', decisions: '添加决策', decisionEdit: '保存决策', features: '创建功能块', featureEdit: '保存功能块', docs: '写入文档',
    };
    const title = titles[modal] || '新建条目';
    const footer = h(React.Fragment, null,
      h('button', { type: 'button', className: 'crew-btn', onClick: () => { if (!modalBusy) setModal(null); }, disabled: modalBusy }, '取消'),
      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: submitModal, disabled: modalBusy }, modalBusy ? '写入中…' : (labels[modal] || '确定')),
    );
    return h(Modal, {
      title, subtitle: `写入 .project/ · 工作区：${selectedPath}`,
      onClose: () => { if (!modalBusy) setModal(null); }, width: modal === 'issueFix' ? 600 : (modal === 'features' || modal === 'featureEdit') ? 760 : (modal === 'decisions' || modal === 'decisionEdit') ? 680 : 620, footer,
    },
      modalError ? h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, modalError)) : null,
      modal !== 'issueFix' ? h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '标题', h('small', null, '必填')),
        h('input', {
          className: 'crew-input', value: modalDraft.title || '',
          placeholder: modal === 'issues' ? '问题的一句话摘要' : modal === 'plans' || modal === 'planEdit' ? '方案标题' : modal === 'tasks' ? '任务标题' : (modal === 'decisions' || modal === 'decisionEdit') ? '规则标题（例如：任务只写开发内容）' : (modal === 'features' || modal === 'featureEdit') ? '功能名称（必填）' : '文档标题',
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
      (modal === 'decisions' || modal === 'decisionEdit') ? h(React.Fragment, null,
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '执行力度'),
            h('select', { className: 'crew-select', value: modalDraft.level || 'standard', onChange: e => setModalField('level', e.target.value) },
              PROJECT_DECISION_LEVEL_ORDER.map(level => h('option', { key: level, value: level }, `${projectDecisionLevelLabel(level)}（${level}）`)))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '适用范围'),
            h('select', {
              className: 'crew-select', value: modalDraft.scope || 'global',
              onChange: e => { const v = e.target.value; setModalDraft(d => Object.assign({}, d, { scope: v, feature: v === 'feature' ? (d.feature || '') : '' })); },
            },
              h('option', { value: 'global' }, '全局规则'),
              h('option', { value: 'feature' }, '特定功能规则'))),
        ),
        (modalDraft.scope || 'global') === 'feature' ? h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '关联功能'),
          features.length ? h('select', { className: 'crew-select', value: modalDraft.feature || '', onChange: e => setModalField('feature', e.target.value) },
            h('option', { value: '' }, '请选择功能块'),
            features.map(f => h('option', { key: f.id, value: f.id }, `${f.id} · ${f.title || f.file}${projectFeatureArchived(f) ? '（已归档）' : (String(f.status || '') === 'dropped' ? '（已放弃）' : '')}`)),
            modalDraft.feature && !features.some(f => f.id === modalDraft.feature) ? h('option', { value: modalDraft.feature }, modalDraft.feature) : null,
          ) : h('input', { className: 'crew-input', value: modalDraft.feature || '', placeholder: '功能 id，例如 F-001', onChange: e => setModalField('feature', e.target.value) }),
        ) : null,
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '规则内容', h('small', null, '支持 Markdown；会注入员工上下文')),
          h('textarea', { className: 'crew-textarea', rows: 6, value: modalDraft.body || '', onChange: e => setModalField('body', e.target.value), placeholder: '例如：任务里不要加真人点击、上传部署等任务项，只有开发内容，测试任务本身不进开发任务。' })),
        h('div', { className: 'crew-helper' }, '执行力度：严格执行 = 必须遵守，违反要停下说明；规范 = 默认遵守，偏离需说明并获用户同意；建议 = 可权衡。用户可以手动修改或删除决策；AI 可以新增决策，不能删除，也不能主动修改；修改已有决策必须由用户明确要求并授权。'),
      ) : null,
      (modal === 'features' || modal === 'featureEdit') ? h(React.Fragment, null,
        h('div', { className: 'crew-form-grid three' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '版本'),
            h('input', { className: 'crew-input', value: modalDraft.version || '', placeholder: '例如 1.0', onChange: e => setModalField('version', e.target.value) })),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '状态'),
            h('select', { className: 'crew-select', value: modalDraft.status || 'done', onChange: e => setModalField('status', e.target.value) },
              PROJECT_FEATURE_STATUS_ORDER.map(status => h('option', { key: status, value: status }, projectFeatureStatusLabel(status))))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '取代旧版本'),
            h('select', { className: 'crew-select', value: modalDraft.supersedes || '', onChange: e => setModalField('supersedes', e.target.value) },
              h('option', { value: '' }, '不取代（全新功能）'),
              features.filter(f => f.id !== modalDraft.id).map(f => h('option', { key: f.id, value: f.id }, `${f.id} · ${f.title || f.file}${projectFeatureArchived(f) ? '（已归档）' : ''}`)),
              modalDraft.supersedes && !features.some(f => f.id === modalDraft.supersedes)
                ? h('option', { value: modalDraft.supersedes }, modalDraft.supersedes) : null,
            )),
        ),
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '模块 tag（可多个）'),
            h('input', { className: 'crew-input', value: modalDraft.modules || '', placeholder: '例如 projects, api（逗号分隔）', onChange: e => setModalField('modules', e.target.value) })),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '摘要简介'),
            h('input', { className: 'crew-input', value: modalDraft.summary || '', placeholder: '一句话说明这个功能块', onChange: e => setModalField('summary', e.target.value) })),
        ),
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '涉及文件位置'),
            h('input', { className: 'crew-input', value: modalDraft.files || '', placeholder: 'src/host/..., src/client/...（逗号分隔）', onChange: e => setModalField('files', e.target.value) })),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '关联条目（id，可选）'),
            h('input', { className: 'crew-input', value: modalDraft.related || '', placeholder: 'P-001, T-008, I-001（逗号分隔）', onChange: e => setModalField('related', e.target.value) })),
        ),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '功能描述'),
          h('textarea', { className: 'crew-textarea', rows: 3, value: modalDraft.description || '', onChange: e => setModalField('description', e.target.value), placeholder: '具体实现了什么功能、用户如何使用、边界是什么' })),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '实现方法'),
          h('textarea', { className: 'crew-textarea', rows: 3, value: modalDraft.implementation || '', onChange: e => setModalField('implementation', e.target.value), placeholder: '关键实现方式、数据结构、交互/接口与文件位置' })),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '关联内容'),
          h('textarea', { className: 'crew-textarea', rows: 2, value: modalDraft.relatedContent || '', onChange: e => setModalField('relatedContent', e.target.value), placeholder: '关联的方案 / 任务 / 问题 / 决策 / 资料' })),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '处理说明'),
          h('textarea', { className: 'crew-textarea', rows: 3, value: modalDraft.notes || '', onChange: e => setModalField('notes', e.target.value), placeholder: '关键处理方式说明，以及为什么这样处理' })),
        h('div', { className: 'crew-helper' }, '功能块写入 features/F-xxx-*.md，在「功能」页按模块筛选展示；新版本选择「取代旧版本」会自动归档旧版本并在新版记录旧版本位置。请在所有关联任务完成、问题关闭后再沉淀为功能。'),
      ) : modal === 'docs' ? h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '文档内容 / 说明'),
        h('textarea', { className: 'crew-textarea', rows: 10, value: modalDraft.description || '', onChange: e => setModalField('description', e.target.value), placeholder: 'Markdown 文档内容…' }),
      ) : null,
      h('div', { className: 'crew-helper' },
        (modal === 'decisions' || modal === 'decisionEdit') ? '新决策写入 decisions/D-xxx-*.md；这里的保存和删除是用户手动操作。AI 可新增决策，不能删除，也不能主动修改（修改须用户明确要求并审批授权）。'
          : modal === 'issues' ? '会按顺序生成 I-xxx 文件并自动重建 SUMMARY.md。'
            : modal === 'plans' || modal === 'planEdit' ? '方案写入 plans/ 并自动重建 SUMMARY.md。'
              : modal === 'tasks' ? '任务写入 tasks/ 并自动重建 SUMMARY.md；与群聊任务板的 Host 记录分别存在。'
                : modal === 'issueFix' ? '修复记录按轮次追加在问题正文的「修复记录」下。'
                  : (modal === 'features' || modal === 'featureEdit') ? '功能块写入 features/F-xxx-*.md 并自动重建 SUMMARY.md；取代旧版本时旧版本自动归档。'
                    : '写入对应的 .project/ 子目录并自动重建 SUMMARY.md。'),
    );
  };

  const renderReadmeModal = () => {
    if (!readmeModal.open) return null;
    return h(Modal, {
      title: '项目规则 · README.md', subtitle: '.project/README.md · 只读规则说明',
      onClose: closeReadme, width: 820,
      footer: h(React.Fragment, null,
        h(Chip, { outline: true }, '只读 · 规则说明'),
        h('span', { className: 'crew-spacer' }),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: closeReadme }, '关闭'),
      ),
    },
      readmeModal.loading
        ? h('div', { className: 'crew-boot', style: { padding: '28px 0' } }, h('span', { className: 'crew-spinner' }), h('span', null, '正在读取 README.md …'))
        : readmeModal.error
          ? h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, readmeModal.error))
          : h('pre', { className: 'crew-readme-pre' }, readmeModal.content),
    );
  };

  const renderAddProjectModal = () => {
    if (!addProjectDraft) return null;
    const close = () => { if (!addProjectBusy) setAddProjectDraft(null); };
    return h(Modal, {
      title: '添加项目工作区', subtitle: '给项目起一个名字 · 不重命名磁盘目录',
      onClose: close, width: 560,
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'crew-btn', onClick: close, disabled: addProjectBusy }, '取消'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: confirmAddProject, disabled: addProjectBusy }, addProjectBusy ? '添加中…' : '添加项目'),
      ),
    },
      addProjectDraft.error ? h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, addProjectDraft.error)) : null,
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '项目名称', h('small', null, '必填 · 最多 120 字')),
        h('input', {
          className: 'crew-input', value: addProjectDraft.name || '', autoFocus: true, maxLength: 120,
          placeholder: '例如：DSH Crew', 'aria-label': '项目名称',
          onChange: e => setAddProjectDraft(prev => prev ? { ...prev, name: e.target.value, error: '' } : prev),
          onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); confirmAddProject(); } },
        }),
      ),
      h('div', { className: 'crew-helper' }, '默认使用工作区文件夹名，可随时重命名。同名项目允许，以工作区路径区分。只改变显示名称，不重命名磁盘目录，也不会移动文件。'),
      h('div', { className: 'crew-project-pathline', style: { marginTop: '10px' } }, h(Icon, { name: 'folder', size: 12 }), addProjectDraft.path),
    );
  };

  const renderMetaEditModal = () => {
    if (!metaEdit) return null;
    const isRename = metaEdit.mode === 'rename';
    const close = () => { if (!metaEdit.busy) setMetaEdit(null); };
    return h(Modal, {
      title: isRename ? '重命名项目' : '编辑项目笔记',
      subtitle: isRename ? '只改项目显示名称，不改磁盘文件夹名' : '保存在 .project/project.yaml · 原话保留并展示在 SUMMARY.md',
      onClose: close, width: isRename ? 560 : 720,
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'crew-btn', onClick: close, disabled: metaEdit.busy }, '取消'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: saveMetaEdit, disabled: metaEdit.busy }, metaEdit.busy ? '保存中…' : (isRename ? '保存名称' : '保存笔记')),
      ),
    },
      metaEdit.error ? h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, metaEdit.error)) : null,
      isRename
        ? h('div', { className: 'crew-field' },
            h('label', { className: 'crew-field-label' }, '项目名称', h('small', null, '必填 · 最多 120 字')),
            h('input', {
              className: 'crew-input', value: metaEdit.value || '', maxLength: 120, autoFocus: true, 'aria-label': '项目名称',
              onChange: e => setMetaEdit(prev => prev ? { ...prev, value: e.target.value, error: '' } : prev),
              onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); saveMetaEdit(); } },
            }),
            h('div', { className: 'crew-helper' }, '项目名会写入 .project/project.yaml 的 name，并同步到项目列表、侧栏、群聊和对话的项目页；磁盘工作区文件夹名称保持不变。允许与其他项目重名。'),
          )
        : h('div', { className: 'crew-field' },
            h('label', { className: 'crew-field-label' }, '项目笔记 / 说明', h('small', null, '原话保存 · 最多 60000 字')),
            h('textarea', {
              className: 'crew-textarea', value: metaEdit.value || '', rows: 12, style: { minHeight: '220px' },
              placeholder: '记录这个项目自己的背景、约定、注意事项……', 'aria-label': '项目笔记',
              onChange: e => setMetaEdit(prev => prev ? { ...prev, value: e.target.value, error: '' } : prev),
            }),
            h('div', { className: 'crew-helper' }, '项目笔记保存在 .project/project.yaml 的 notes 字段，生成 SUMMARY.md 时会原文展示；「整理文档」识别出的旧 README 自定义内容也会原话保存到这里。'),
          ),
    );
  };

  const renderOrganizeModal = () => {
    if (!organize.open) return null;
    const preview = organize.preview;
    const modelLabel = preview && preview.model ? (preview.model.label || `${preview.model.provider || ''} / ${preview.model.model || ''}`) : (organizeAi.model && (organizeAi.model.label || organizeAi.model.model) || 'DSH 默认模型');
    const footer = h(React.Fragment, null,
      h('button', { type: 'button', className: 'crew-btn', onClick: closeOrganize, disabled: organize.applying }, '取消'),
      preview && organize.error ? h('button', { type: 'button', className: 'crew-btn', onClick: openOrganize, disabled: organize.applying }, '重试') : null,
      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: applyOrganize, disabled: organize.loading || organize.applying || !preview }, organize.applying ? '正在整理…' : '确认整理'),
    );
    return h(Modal, {
      title: '整理文档', subtitle: `.project/README.md · 使用 ${modelLabel}`,
      onClose: closeOrganize, width: 820, footer,
    },
      organize.loading
        ? h('div', { className: 'crew-boot', style: { padding: '30px 0' } }, h('span', { className: 'crew-spinner' }), h('span', null, '正在用 DSH 默认模型识别旧 README 中的项目自定义内容…'))
        : organize.error
          ? h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, organize.error))
          : preview
            ? h(React.Fragment, null,
                h('div', { className: 'crew-row', style: { gap: '6px', flexWrap: 'wrap', marginBottom: '10px' } },
                  h(Chip, { tone: preview.templateOutdated ? 'warn' : 'success' }, `模板 v${preview.templateVersion} → v${preview.templateLatest}`),
                  h(Chip, { outline: true }, preview.templateOutdated ? '根 README 需要更新' : '根 README 已是当前模板'),
                  h(Chip, { outline: true }, `将写入项目笔记 ${String(preview.notesNext || '').length} 字`),
                ),
                Array.isArray(preview.legacyUserReadmes) && preview.legacyUserReadmes.length
                  ? h('div', { className: 'crew-warnbox' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, `检测到同名的用户 README：${preview.legacyUserReadmes.join('、')}。确认整理时会先备份，再重命名为同目录下的 README-user-… 文件保留，不会覆盖原内容。`))
                  : null,
                h('div', { className: 'crew-field' },
                  h('label', { className: 'crew-field-label' }, '将移入项目笔记（原话保留）'),
                  preview.notesAdded
                    ? h('pre', { className: 'crew-organize-pre' }, preview.notesAdded)
                    : h('div', { className: 'crew-helper' }, '没有从旧 README 中识别到模板之外的自定义内容。'),
                  preview.notesCurrent
                    ? h('details', { className: 'crew-organize-details', style: { marginTop: '8px' } }, h('summary', null, '查看现有项目笔记（会原样保留）'), h('pre', { className: 'crew-organize-pre' }, preview.notesCurrent))
                    : null,
                ),
                h('div', { className: 'crew-field' },
                  h('label', { className: 'crew-field-label' }, '目录规范 README'),
                  h('div', { className: 'crew-helper' }, '将更新根 README，并为各目录写入最新格式规范；目录 README 是系统规范，不会出现在列表、计数和摘要索引中。'),
                ),
                h('details', { className: 'crew-organize-details' },
                  h('summary', null, '查看最新根 README 模板'),
                  h('pre', { className: 'crew-readme-pre' }, preview.readmeNext || ''),
                ),
                h('div', { className: 'crew-helper', style: { marginTop: '8px' } }, '确认后先备份旧 README、project.yaml 与已有目录 README 到 .project/.backup/ 下，再更新模板版本并同步 SUMMARY.md。旧业务文档不会批量改写；之后 AI 编辑旧文档时会按最新格式更新该文档。'),
              )
            : null,
    );
  };

  const renderProjectKnowledgePanel = (includeEmbeddedInit = false) => {
    if (!overview) return null;
    return h('div', { className: 'crew-panel crew-project-knowledge' },
      h('div', { className: 'crew-project-knowledge-head' },
        h('div', { className: 'crew-row-between', style: { gap: '10px', flexWrap: 'wrap' } },
          h('div', { className: 'crew-project-doc-title' },
            h(Icon, { name: 'file', size: 15 }),
            h('span', { className: 'crew-project-doc-title-text' }, '项目文档'),
            h('small', { className: 'crew-project-doc-subtitle' }, '工作区 .project 目录下'),
          ),
          h('div', { className: 'crew-row', style: { gap: '6px', flexWrap: 'wrap' } },
            overview.initialized
              ? h(React.Fragment, null,
                h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-primary', onClick: () => openModal(activeKind) }, h(Icon, { name: 'plus', size: 12 }), `新建${activeTab.label}`),
                h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: syncSummary, title: '按当前 .project 文件重新生成 SUMMARY.md（工具生成，不手改）' }, h(Icon, { name: 'rotate', size: 12 }), '同步摘要'),
              )
              : (includeEmbeddedInit
                ? h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-primary', disabled: overviewLoading, onClick: initProject }, h(Icon, { name: 'plus', size: 12 }), overviewLoading ? '正在初始化…' : '初始化 .project')
                : null),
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
                      isSummary ? h(Chip, { tone: 'success' }, '工具生成 · 只读')
                        : isReadme ? h(Chip, { tone: 'success' }, '规则说明 · 只读') : null,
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
    );
  };

  if (embedded) {
    return h(React.Fragment, null,
      h('div', { className: 'crew-project-detail' },
        !selectedPath
          ? h(EmptyState, { icon: 'folder', title: '当前对话没有关联工作区' }, '请先在对话中选择工作区。')
          : overviewError
            ? h('div', { className: 'crew-panel' },
              h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, overviewError)),
              h('div', { className: 'crew-row', style: { marginTop: '10px' } },
                h('button', { type: 'button', className: 'crew-btn', onClick: () => loadOverview(selectedPath) }, '重试'),
              ),
            )
            : overviewLoading && !overview
              ? h('div', { className: 'crew-panel' }, h('div', { className: 'crew-boot', style: { padding: '40px 0' } }, h('span', { className: 'crew-spinner' }), h('span', null, '正在读取 .project/ …')))
              : overview
                ? renderProjectKnowledgePanel(true)
                : null,
      ),
      renderCreateModal(),
      renderReadmeModal(),
    );
  }

  return h('div', { className: 'crew-view' },
    h('div', { className: 'crew-view-head' },
      h('div', null,
        h('div', { className: 'crew-view-title' }, '项目'),
      h('div', { className: 'crew-view-sub' }, '项目知识真实读写：只操作已登记项目工作区（通过目录选择器显式添加或群聊绑定）下的 .project/ 目录。问题与决策用信息块列表、方案用拓扑图、任务用看板泳道展示；编辑规则见 .project/README.md；SUMMARY.md 由工具生成、不可手改；决策可由用户手动编辑/删除；AI 可新增，不能删除，也不能主动修改（修改需用户明确要求并审批授权）。演示工作区位于隔离 DSH 的 crew-workspaces 下；真实项目目录只有在你通过目录选择器明确选取后才会被访问。'),
      ),
    ),
    h('div', { className: 'crew-projects' },
      h('aside', { className: 'crew-project-list' + (listCollapsed ? ' collapsed' : '') },
        listCollapsed
          ? h('div', { className: 'crew-project-list-rail' },
            h('button', {
              type: 'button', className: 'crew-iconbtn',
              title: '展开项目工作区列表', 'aria-label': '展开项目工作区列表',
              onClick: toggleListCollapsed,
            }, h(Icon, { name: 'chevronRight', size: 16 })),
            h('button', {
              type: 'button', className: 'crew-iconbtn',
              title: '添加项目工作区', 'aria-label': '添加项目工作区',
              disabled: addProjectBusy, onClick: chooseProjectDirectory,
            }, h(Icon, { name: 'plus', size: 14 })),
            h('span', { className: 'crew-project-list-rail-count', title: `项目工作区 ${list.length}` }, String(list.length)),
          )
          : h(React.Fragment, null,
            h('div', { className: 'crew-row-between', style: { padding: '8px 6px 6px', gap: '4px' } },
              h('div', { className: 'crew-pane-title' }, `项目工作区 · ${list.length}`),
              h('div', { className: 'crew-row', style: { gap: '3px' } },
                h('button', {
                  type: 'button', className: 'crew-iconbtn',
                  title: '收起项目工作区列表', 'aria-label': '收起项目工作区列表',
                  onClick: toggleListCollapsed,
                }, h(Icon, { name: 'chevronLeft', size: 15 })),
                h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: chooseProjectDirectory, disabled: addProjectBusy, title: '选择本机已有项目目录并添加为团队项目' }, h(Icon, { name: 'plus', size: 12 }), addProjectBusy ? '选择中…' : '添加工作区'),
              ),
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
                        overview.initialized ? h(React.Fragment, null,
                          h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', title: '修改项目显示名称（不改磁盘文件夹名）', onClick: () => openMetaEdit('rename') }, h(Icon, { name: 'sparkle', size: 12 }), '重命名'),
                          h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', title: '编辑项目笔记（保存在 project.yaml.notes，SUMMARY 中展示）', onClick: () => openMetaEdit('notes') }, h(Icon, { name: 'file', size: 12 }), '编辑笔记'),
                          h('button', {
                            type: 'button', className: 'crew-btn crew-btn-sm', onClick: openOrganize,
                            disabled: !organizeAi.available || organize.loading || organize.applying,
                            title: organizeAi.available
                              ? `用 DSH 默认模型${organizeAi.model && (organizeAi.model.label || organizeAi.model.model) ? `（${organizeAi.model.label || organizeAi.model.model}）` : ''}按最新模板整理文档`
                              : (organizeAi.reason || 'DSH 默认模型不可用，无法整理文档；请先在 DSH 配置默认模型'),
                          }, h(Icon, { name: 'rotate', size: 12 }), organizeAi.available ? '整理文档' : '整理文档（不可用）'),
                        ) : null,
                      ),
                    ),
                    h('div', { className: 'crew-project-pathline', style: { marginTop: '10px' } }, h(Icon, { name: 'folder', size: 12 }), selectedPath),
                    overview.manifest && overview.manifest.description ? h('div', { className: 'crew-project-desc' }, overview.manifest.description) : null,
                    overview.manifest && overview.manifest.notes ? h('div', { className: 'crew-project-notes' },
                      h('div', { className: 'crew-project-notes-label' }, '项目笔记'),
                      h('div', { className: 'crew-project-notes-body' }, overview.manifest.notes),
                    ) : null,
                    h('div', { className: 'crew-row', style: { gap: '6px', flexWrap: 'wrap', marginTop: '10px' } },
                      h(Chip, { tone: 'success' }, '项目知识不外带'),
                      h(Chip, { tone: 'brand' }, '.project/ 真实读写'),
                      overview.initialized ? h(Chip, { tone: overview.templateOutdated ? 'warn' : 'success', outline: !overview.templateOutdated, title: '项目知识模板版本（已随插件 1.1.9 升级）' }, overview.templateOutdated ? `模板 v${overview.templateVersion} → v${overview.templateLatest || 1}` : `模板 v${overview.templateVersion || 1}`) : null,
                      overview.initialized
                        ? h(React.Fragment, null,
                           ...CATEGORY_TABS.map(tab => h(Chip, { key: tab.id, outline: true }, `${tab.id} ${categoryCounts[tab.id] || 0}`)),
                        )
                        : null,
                    ),
                    overview.initialized ? null : h('div', { className: 'crew-row', style: { marginTop: '12px' } },
                      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: initProject }, h(Icon, { name: 'plus', size: 13 }), '初始化 .project'),
                      h('span', { className: 'crew-helper' }, '将创建 features / issues / plans / decisions / tasks / docs 目录、根 README.md 与各目录 README.md 格式规范、project.yaml 和 SUMMARY.md 摘要。已有文件不会被覆盖。'),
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
                   renderProjectKnowledgePanel(),
                )
                : null,
      ),
    ),
    renderCreateModal(),
    renderReadmeModal(),
    renderAddProjectModal(),
    renderMetaEditModal(),
    renderOrganizeModal(),
  );
}
