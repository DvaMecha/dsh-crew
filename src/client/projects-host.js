// E2 Projects view backed by the Host project-knowledge API. The read-only
// static DEMO_PROJECTS view remains as the demo fallback when an older Host
// process without /dsh-crew/api/projects is connected.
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
  const generation = useRef(0);
  const saveSeq = useRef(0);
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');
  const [filePath, setFilePath] = useState('');
  const [activeKind, setActiveKind] = useState('docs');
  // Expansion is keyed by workspace + category + folder path so switching
  // categories/projects never leaks a stale tree branch into another view.
  const [expandedFolders, setExpandedFolders] = useState({});
  const [fileData, setFileData] = useState(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [savingKey, setSavingKey] = useState(null);
  const [modal, setModal] = useState(null); // 'issue' | 'decision' | 'task'
  const [modalDraft, setModalDraft] = useState({});
  const [modalError, setModalError] = useState('');
  const [modalBusy, setModalBusy] = useState(false);
  const [addProjectError, setAddProjectError] = useState('');
  const [addProjectBusy, setAddProjectBusy] = useState(false);
  const saving = Boolean(savingKey && fileData && savingKey.workspace === selectedPath && savingKey.file === fileData.path);

  useEffect(() => {
    if (!selectedPath && list.length > 0) {
      const next = list[0].workspacePath;
      generation.current += 1;
      activeRef.current = { workspace: next, file: '' };
      setSelectedPath(next);
    }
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
  useEffect(() => {
    if (focusPath && focusSeq) selectProject(focusPath);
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
    // R04 re-review: A→B→A returns to the same workspace/file identity, so a
    // unique request token AND the generation captured at save start are both
    // required. A late A response from the old edit cycle must not apply to the
    // new A cycle, and its finally must not clear the new save's busy state.
    const key = { workspace, file, seq: ++saveSeq.current };
    const startGen = generation.current;
    const content = draft;
    setSavingKey(key); setFileError('');
    try {
      const res = await hostProjectCommand('project.write', { path: workspace, file, content });
      if (generation.current !== startGen || !isCurrent(workspace, file)) return; // switched away (even if back) while saving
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

  const openModal = kind => {
    setModal(kind); setModalError('');
    if (kind === 'issues') setModalDraft({ title: '', severity: 'medium', module: '', description: '', workaround: '' });
    else if (kind === 'decisions') setModalDraft({ title: '', body: '', status: 'accepted', supersedes: '' });
    else if (kind === 'tasks') setModalDraft({ title: '', description: '', assignee: '', status: 'todo', priority: 'medium' });
    else setModalDraft({ title: '', description: '' });
  };
  const setModalField = (key, value) => setModalDraft(d => Object.assign({}, d, { [key]: value }));
  const submitModal = async () => {
    if (!modal) return;
    if (!String(modalDraft.title || '').trim()) { setModalError('请填写标题'); return; }
    const workspace = activeRef.current.workspace;
    if (!workspace) return;
    const startGen = generation.current;
    setModalBusy(true); setModalError('');
    try {
      let res
      let newFile = ''
      if (modal === 'issues') {
        res = await hostProjectCommand('project.createIssue', { path: workspace, title: modalDraft.title, severity: modalDraft.severity, module: modalDraft.module, description: modalDraft.description, workaround: modalDraft.workaround });
        newFile = res.result.file;
        if (generation.current !== startGen || activeRef.current.workspace !== workspace) return;
        notify(`已创建 Issue ${res.result.id}`, 'success');
      } else if (modal === 'decisions') {
        res = await hostProjectCommand('project.appendDecision', { path: workspace, title: modalDraft.title, body: modalDraft.body, status: modalDraft.status, supersedes: modalDraft.supersedes || undefined });
        newFile = res.result.file;
        if (generation.current !== startGen || activeRef.current.workspace !== workspace) return;
        notify(`已追加决策 ${res.result.id}${res.result.supersedes ? '，旧决策已标为 superseded' : ''}`, 'success');
      } else if (modal === 'tasks') {
        res = await hostProjectCommand('project.upsertTask', { path: workspace, title: modalDraft.title, description: modalDraft.description, assignee: modalDraft.assignee, status: modalDraft.status, priority: modalDraft.priority });
        newFile = res.result.file;
        if (generation.current !== startGen || activeRef.current.workspace !== workspace) return;
        notify(`已写入任务卡文件 ${res.result.id}`, 'success');
      } else {
        const slug = String(modalDraft.title || 'doc').trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'doc';
        res = await hostProjectCommand('project.createDoc', { path: workspace, title: modalDraft.title, description: modalDraft.description, slug, kind: modal });
        newFile = res.result.file;
        if (generation.current !== startGen || activeRef.current.workspace !== workspace) return;
        notify(`已写入 ${activeTab.label} 文件 ${res.result.id || newFile}`, 'success');
      }
      if (generation.current !== startGen || activeRef.current.workspace !== workspace) return;
      setModal(null);
      setOverview(res.project);
      refreshList();
      activeRef.current = { workspace, file: newFile };
      setFilePath(newFile);
      await loadFileContent(workspace, newFile);
    } catch (e) {
      if (generation.current !== startGen || activeRef.current.workspace !== workspace) return;
      setModalError((e && e.message) || '操作失败');
    } finally { setModalBusy(false); }
  };

  const project = list.find(p => p.workspacePath === selectedPath) || null;
  const relatedRooms = state.rooms.filter(r => normalizePathKey(r.workspacePath) === normalizePathKey(selectedPath));
  const files = (overview && overview.files) || [];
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
    tab.id, files.filter(f => f.kind === tab.id || (tab.id === 'docs' && f.kind === 'doc')).length,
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
  const decisions = overview && overview.items ? (overview.items.decisions || []) : [];

  const chooseProjectDirectory = async () => {
    if (addProjectBusy) return;
    setAddProjectBusy(true); setAddProjectError('');
    try {
      // Same official DSH directory picker as native "add workspace" and the
      // sidebar 团队项目 + button; no manual path entry.
      const picked = await pickCrewProjectDirectory();
      if (!picked) return;
      const res = await hostProjectCommand('project.register', { path: picked });
      const added = res.result && res.result.project;
      if (!added || !added.workspacePath) throw new Error('Host 未返回已添加的项目工作区');
      notify(res.result && res.result.created === false ? `已打开已有项目工作区「${added.name || added.workspacePath}」` : `已添加项目工作区「${added.name || added.workspacePath}」`, 'success');
      selectProject(added.workspacePath);
      refreshList();
    } catch (e) {
      setAddProjectError((e && e.message) || '添加项目工作区失败');
    } finally { setAddProjectBusy(false); }
  };

  return h('div', { className: 'crew-view' },
    h('div', { className: 'crew-view-head' },
      h('div', null,
        h('div', { className: 'crew-view-title' }, '项目'),
      h('div', { className: 'crew-view-sub' }, '项目知识真实读写：只操作已登记项目工作区（通过目录选择器显式添加或群聊绑定）下的 .project/ 目录。编辑规则见 .project/README.md；SUMMARY.md 由工具生成、不可手改；决策正文只追加。演示工作区位于隔离 DSH 的 crew-workspaces 下；真实项目目录只有在你通过目录选择器明确选取后才会被访问。'),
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
          : list.map(p => h('button', {
            key: p.workspacePath, type: 'button', className: 'crew-project-item' + (p.workspacePath === selectedPath ? ' active' : ''),
            onClick: () => selectProject(p.workspacePath),
          },
            h('div', { className: 'crew-project-item-name' }, p.name || p.workspacePath),
            h('div', { className: 'crew-project-item-path', title: p.workspacePath }, p.workspacePath),
            h('div', { className: 'crew-row', style: { gap: '4px', flexWrap: 'wrap', marginTop: '2px' } },
              p.initialized ? h(Chip, { tone: 'success' }, '.project/ 已初始化') : h(Chip, { tone: 'warn' }, '.project/ 未初始化'),
              h(Chip, { outline: true }, `${(p.rooms || []).length} 个群聊`),
              p.error ? h(Chip, { tone: 'danger', title: p.error.message }, p.error.code === 'workspace_not_found' ? '工作区不存在' : '读取失败') : null,
            ),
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
                           ...CATEGORY_TABS.map(tab => h(Chip, { key: tab.id, outline: true }, `${tab.id} ${overview.counts[tab.id] || 0}`)),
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
                         )
                       : h(EmptyState, { icon: 'folder', title: '.project/ 尚未初始化' }, '点击上方「初始化 .project」创建默认目录、README 编辑规则和摘要。'),
                   ),
                )
                : null,
      ),
    ),
    modal ? h(Modal, {
      title: modal === 'issues' ? '新建 Issue' : modal === 'decisions' ? '追加决策' : modal === 'tasks' ? '新建任务文件' : `新建${activeTab.label}文档`,
      subtitle: `写入 .project/ · 工作区：${selectedPath}`,
      onClose: () => { if (!modalBusy) setModal(null); }, width: 560,
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'crew-btn', onClick: () => { if (!modalBusy) setModal(null); }, disabled: modalBusy }, '取消'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: submitModal, disabled: modalBusy }, modalBusy ? '写入中…' : (modal === 'issues' ? '创建 Issue' : modal === 'decisions' ? '追加决策' : modal === 'tasks' ? '写入任务文件' : `写入${activeTab.label}文档`)),
      ),
    },
      modalError ? h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, modalError)) : null,
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '标题', h('small', null, '必填')),
        h('input', { className: 'crew-input', value: modalDraft.title || '', placeholder: modal === 'issues' ? '问题的一句话描述' : modal === 'decisions' ? '决定了什么' : modal === 'tasks' ? '任务标题' : '文档标题', onChange: e => setModalField('title', e.target.value) }),
      ),
      modal === 'issues' ? h(React.Fragment, null,
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '严重程度'),
            h('select', { className: 'crew-select', value: modalDraft.severity || 'medium', onChange: e => setModalField('severity', e.target.value) },
              h('option', { value: 'low' }, 'low · 低'), h('option', { value: 'medium' }, 'medium · 中'), h('option', { value: 'high' }, 'high · 高'), h('option', { value: 'critical' }, 'critical · 严重'))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '模块'),
            h('input', { className: 'crew-input', value: modalDraft.module || '', placeholder: '例如 project-knowledge', onChange: e => setModalField('module', e.target.value) }))),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '现象 / 描述'),
          h('textarea', { className: 'crew-textarea', rows: 3, value: modalDraft.description || '', onChange: e => setModalField('description', e.target.value), placeholder: '发现了什么问题？' })),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '临时方案'),
          h('textarea', { className: 'crew-textarea', rows: 2, value: modalDraft.workaround || '', onChange: e => setModalField('workaround', e.target.value), placeholder: '可选；没有就留空' })),
      ) : null,
      modal === 'decisions' ? h(React.Fragment, null,
        h('div', { className: 'crew-form-grid' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '状态'),
            h('select', { className: 'crew-select', value: modalDraft.status || 'accepted', onChange: e => setModalField('status', e.target.value) },
              h('option', { value: 'accepted' }, 'accepted · 已定'), h('option', { value: 'proposed' }, 'proposed · 提议中'))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '取代旧决策'),
            h('select', { className: 'crew-select', value: modalDraft.supersedes || '', onChange: e => setModalField('supersedes', e.target.value) },
              h('option', { value: '' }, '不取代'),
              decisions.filter(d => d.status === 'accepted').map(d => h('option', { key: d.id, value: d.id }, `${d.id} · ${d.title}`)),
            )),
        ),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '正文', h('small', null, '背景 / 决定 / 后果')),
          h('textarea', { className: 'crew-textarea', rows: 6, value: modalDraft.body || '', onChange: e => setModalField('body', e.target.value), placeholder: 'Markdown 正文；创建后正文不可修改（决策只追加）。' })),
      ) : null,
      modal === 'tasks' ? h(React.Fragment, null,
        h('div', { className: 'crew-form-grid three' },
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '负责人'),
          h('input', { className: 'crew-input', value: modalDraft.assignee || '', placeholder: '员工姓名或 you', onChange: e => setModalField('assignee', e.target.value) })),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '状态'),
            h('select', { className: 'crew-select', value: modalDraft.status || 'todo', onChange: e => setModalField('status', e.target.value) },
              h('option', { value: 'todo' }, '待办'), h('option', { value: 'doing' }, '进行中'), h('option', { value: 'blocked' }, '阻塞'), h('option', { value: 'done' }, '已完成'))),
          h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '优先级'),
            h('select', { className: 'crew-select', value: modalDraft.priority || 'medium', onChange: e => setModalField('priority', e.target.value) },
              h('option', { value: 'low' }, '低'), h('option', { value: 'medium' }, '中'), h('option', { value: 'high' }, '高'))),
        ),
        h('div', { className: 'crew-field' }, h('label', { className: 'crew-field-label' }, '说明与验收标准'),
          h('textarea', { className: 'crew-textarea', rows: 4, value: modalDraft.description || '', onChange: e => setModalField('description', e.target.value) })),
      ) : null,
      !['issues', 'decisions', 'tasks'].includes(modal) ? h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '文档内容 / 说明'),
        h('textarea', { className: 'crew-textarea', rows: 10, value: modalDraft.description || '', onChange: e => setModalField('description', e.target.value), placeholder: 'Markdown 文档内容…' }),
      ) : null,
      h('div', { className: 'crew-helper' },
        modal === 'decisions' ? '新决策写成新文件；若选择了「取代旧决策」，旧决策的状态会被改为 superseded，正文保持不变。'
          : modal === 'issues' ? '会按顺序生成 I-00x 文件（issues/I-xxx-<标题>.md），并自动重建 SUMMARY.md。'
            : '会写入 tasks/<id>-<标题>.md 并自动重建 SUMMARY.md；这是项目知识文件，与群聊任务板的 Host 记录当前分别存在。'),
    ) : null,
  );
}
