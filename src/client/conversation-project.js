// Native conversation "项目" view: a single read-only project-documents block
// for the workspace of the current DSH Session. It intentionally does not
// reproduce the Crew Projects management page; it only shows .project docs
// (rules, generated summary and user docs) and offers an init button when the
// workspace has no .project yet.
function conversationProjectName(workspacePath) {
  const cleaned = String(workspacePath || '').replace(/[\\/]+$/, '')
  return cleaned.split(/[\\/]/).pop() || 'project'
}

function CrewConversationProjectView({ sessionId, useSessions }) {
  const cwd = typeof useSessions === 'function'
    ? useSessions(snapshot => {
      const row = snapshot && snapshot.byId && sessionId ? snapshot.byId[String(sessionId)] : null
      return row && typeof row.cwd === 'string' ? row.cwd : ''
    })
    : ''
  const [state, setState] = useState({
    loadedCwd: '', loading: false, ready: false, initializing: false,
    error: '', overview: null, readme: '', summary: '', docs: [],
  })
  const [refreshSeq, setRefreshSeq] = useState(0)

  useEffect(() => {
    let cancelled = false
    if (!cwd) {
      setState({ loadedCwd: '', loading: false, ready: true, initializing: false, error: '', overview: null, readme: '', summary: '', docs: [] })
      return () => { cancelled = true }
    }
    setState(prev => {
      if (prev.loadedCwd === cwd) return Object.assign({}, prev, { loading: true, error: '' })
      return { loadedCwd: cwd, loading: true, ready: false, initializing: false, error: '', overview: null, readme: '', summary: '', docs: [] }
    })
    ;(async () => {
      try {
        let overview = null
        try {
          overview = await hostGetProject(cwd)
        } catch (err) {
          if (err && err.code === 'workspace_not_bound') {
            // Native DSH workspaces are not necessarily registered in Crew's
            // project list yet; register the current DSH workspace once so the
            // existing same-origin project API can read/initialize .project.
            await hostProjectCommand('project.register', { path: cwd, name: conversationProjectName(cwd) })
            overview = await hostGetProject(cwd)
          } else {
            throw err
          }
        }
        if (cancelled) return
        if (!overview || !overview.initialized) {
          setState({ loadedCwd: cwd, loading: false, ready: true, initializing: false, error: '', overview: overview || null, readme: '', summary: '', docs: [] })
          return
        }
        const readDoc = async path => {
          try {
            const res = await hostReadProjectFile(cwd, path)
            return res && res.file && typeof res.file.content === 'string' ? res.file.content : ''
          } catch (err) {
            return ''
          }
        }
        const docFiles = (Array.isArray(overview.files) ? overview.files : [])
          .filter(f => f && f.kind === 'docs' && /\.(md|markdown|txt)$/i.test(String(f.path || '')))
          .slice(0, 12)
        const contents = await Promise.all([
          readDoc('README.md'),
          readDoc('SUMMARY.md'),
          ...docFiles.map(f => readDoc(f.path)),
        ])
        if (cancelled) return
        const readme = String(contents[0] || '').trim()
        const summaryFile = String(contents[1] || '').replace(/<!--\s*CREW:SUMMARY:(?:BEGIN|END)\s*-->\s*/g, '').trim()
        const summary = summaryFile || String(overview.summary || '').trim()
        const docs = docFiles.map((f, i) => ({
          path: String(f.path || ''),
          title: String(f.path || '').split('/').pop() || String(f.path || ''),
          content: String(contents[2 + i] || '').trim(),
        }))
        setState({ loadedCwd: cwd, loading: false, ready: true, initializing: false, error: '', overview, readme, summary, docs })
      } catch (err) {
        if (cancelled) return
        setState(prev => Object.assign({}, prev, {
          loading: false, ready: true, initializing: false,
          error: (err && err.message) || '读取项目文档失败',
        }))
      }
    })()
    return () => { cancelled = true }
  }, [cwd, refreshSeq])

  const initialize = async () => {
    if (!cwd || state.initializing) return
    setState(prev => Object.assign({}, prev, { initializing: true, error: '' }))
    try {
      await hostProjectCommand('project.init', { path: cwd, name: conversationProjectName(cwd) })
      setRefreshSeq(v => v + 1)
    } catch (err) {
      setState(prev => Object.assign({}, prev, {
        initializing: false,
        error: (err && err.message) || '初始化 .project 失败',
      }))
    }
  }

  const active = state.loadedCwd === cwd ? state : null
  const initialized = Boolean(active && active.overview && active.overview.initialized)
  const busy = Boolean(active && active.loading)
  const initializing = Boolean(active && active.initializing)
  const renderDocSection = (key, title, path, content) => h('section', { key, className: 'crew-project-doc-section' },
    h('div', { className: 'crew-project-doc-section-head' },
      h('h3', { className: 'crew-project-doc-section-title' }, title),
      h('span', { className: 'crew-project-doc-section-path' }, path),
    ),
    h('pre', { className: 'crew-project-doc-text' }, content || '（暂无内容）'),
  )

  return h('div', { className: 'crew-project-doc-view', 'data-crew-conversation-project': '' },
    h('style', null, CREW_CONVERSATION_PROJECT_CSS),
    h('div', { className: 'crew-project-doc-head' },
      h('div', { className: 'crew-project-doc-title-wrap' },
        h('h2', { className: 'crew-project-doc-title' }, '项目文档'),
        cwd ? h('span', { className: 'crew-project-doc-path', title: cwd }, cwd) : null,
      ),
      cwd ? h('button', {
        type: 'button', className: 'crew-project-doc-refresh',
        title: '刷新项目文档', 'aria-label': '刷新项目文档',
        disabled: busy, onClick: () => setRefreshSeq(v => v + 1),
      }, busy ? '刷新中…' : '刷新') : null,
    ),
    !cwd
      ? h('div', { className: 'crew-project-doc-empty' },
        h('div', { className: 'crew-project-doc-empty-title' }, '当前对话没有关联工作区'),
        h('div', { className: 'crew-project-doc-empty-desc' }, '请先在对话中选择工作区，项目文档会读取该工作区下的 .project 内容。'))
      : !active
        ? h('div', { className: 'crew-project-doc-loading', role: 'status' }, '正在读取项目文档…')
        : !active.ready
          ? h('div', { className: 'crew-project-doc-loading', role: 'status' }, '正在读取项目文档…')
          : h(React.Fragment, null,
            active.error && !initialized ? h('div', { className: 'crew-project-doc-error', role: 'alert' },
              h('span', null, active.error),
              h('button', { type: 'button', className: 'crew-project-doc-retry', onClick: () => setRefreshSeq(v => v + 1) }, '重试'),
            ) : null,
            active.error && initialized ? h('div', { className: 'crew-project-doc-error', role: 'alert' },
              h('span', null, active.error),
              h('button', { type: 'button', className: 'crew-project-doc-retry', onClick: () => setRefreshSeq(v => v + 1) }, '重试'),
            ) : null,
            !initialized && !active.error
              ? h('div', { className: 'crew-project-doc-empty' },
                h('div', { className: 'crew-project-doc-empty-title' }, '当前工作区还没有 .project 项目文档'),
                h('div', { className: 'crew-project-doc-empty-desc' }, `初始化后会在 ${cwd}/.project 下创建 README.md、SUMMARY.md 与项目知识目录。`),
                h('button', {
                  type: 'button', className: 'crew-project-doc-init',
                  disabled: initializing, onClick: initialize,
                }, initializing ? '正在初始化…' : '初始化 .project'))
              : null,
            initialized
              ? h('div', { className: 'crew-project-doc-scroll' },
                renderDocSection('readme', '规则说明', '.project/README.md', active.readme),
                renderDocSection('summary', '项目摘要', '.project/SUMMARY.md', active.summary),
                active.docs.map(doc => renderDocSection('doc:' + doc.path, `用户文档 · ${doc.title}`, `.project/${doc.path}`, doc.content)),
              )
              : null,
          ),
  )
}
