// Native conversation "项目" view: renders the full `.crew-panel.crew-project-knowledge`
// functional block from the project page for the workspace of the current DSH
// Session (features / issues / plans / decisions / docs / tasks, including all
// editing modals), without the project workspace sidebar or project header.
function CrewConversationProjectView({ sessionId, useSessions }) {
  const cwd = typeof useSessions === 'function'
    ? useSessions(snapshot => {
      const row = snapshot && snapshot.byId && sessionId ? snapshot.byId[String(sessionId)] : null
      return row && typeof row.cwd === 'string' ? row.cwd : ''
    })
    : ''
  const [toast, setToast] = useState({ message: '', tone: 'info' })
  const toastTimer = useRef(null)
  useEffect(() => () => {
    if (toastTimer.current) {
      try { window.clearTimeout(toastTimer.current) } catch (e) { /* ignore */ }
      toastTimer.current = null
    }
  }, [])
  const notify = (message, tone = 'info') => {
    if (!message) return
    setToast({ message: String(message), tone: tone || 'info' })
    if (toastTimer.current) {
      try { window.clearTimeout(toastTimer.current) } catch (e) { /* ignore */ }
    }
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null
      setToast({ message: '', tone: 'info' })
    }, 3500)
  }

  return h('div', { className: 'crew-root crew-conversation-project-root', 'data-crew-conversation-project': '' },
    h('style', null, CSS),
    cwd
      ? h(HostProjectsView, {
        key: cwd,
        embeddedPath: cwd,
        projects: [],
        notify,
      })
      : h('div', { className: 'crew-project-detail' },
        h(EmptyState, { icon: 'folder', title: '当前对话没有关联工作区' }, '请先在对话中选择工作区，项目知识会读取该工作区的 .project 目录。'),
      ),
    toast.message
      ? h('div', { className: 'crew-conversation-project-toast' + (toast.tone === 'error' ? ' error' : ''), role: 'status' }, toast.message)
      : null,
  )
}
