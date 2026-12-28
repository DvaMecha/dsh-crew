// ── App: state, actions, top bar, view switch ──────────────────────────────
function App({ mode = 'demo', initialState = null, initialRev = 0, capabilities = {}, initialActiveTurns = [], initialPendingRequests = [], initialWarning = '', initialRecovery = null, onRefreshModels = null }) {
  const isHost = mode === 'host';
  const realAgents = Boolean(isHost && capabilities.realAgents);
  const executionMode = isHost ? (capabilities.executionMode || 'unknown') : 'demo';
  const scriptedReplies = !isHost || capabilities.scriptedReplies === true;
  // R09 re-review: an undeclared/legacy Host must not get scripted replies,
  // but if its responses report active turns/pending requests we still poll so
  // real background work/hitl cards are not invisible.
  const pollingAllowed = realAgents || Boolean(isHost && executionMode === 'unknown');
  const [state, setState] = useState(() => initialState || loadState());
  const [pendingRequests, setPendingRequests] = useState(() => Array.isArray(initialPendingRequests) ? initialPendingRequests : []);
  CREW_RUNTIME_FAULTS = (state && state.runtimeFaults) || {};
  const [toasts, setToasts] = useState([]);
  const [traceModal, setTraceModal] = useState({ open: false, sessionId: '', trace: null, loading: false, error: '' });
  const [projectFocus, setProjectFocus] = useState(() => (
    initialState && initialState.activeView === 'projects' ? activeRoomProjectFocus(initialState, null) : null
  ) || { path: '', seq: 0 });
  const [composeRequest, setComposeRequest] = useState(null);
  const [accountProfile, setAccountProfile] = useState(() => ({ avatarUrl: '', name: '' }));
  const [projectApi, setProjectApi] = useState(() => isHost ? { available: false, list: [] } : { available: false, list: DEMO_PROJECTS });
  const timersRef = useRef(new Set());
  const toastTimersRef = useRef(new Set());
  const revRef = useRef(initialRev || 0);
  const pollTimerRef = useRef(null);
  const pollingRef = useRef(false);
  const pollInFlightRef = useRef(false);
  const pollAttemptRef = useRef(0);
  const pollNowRef = useRef(null);
  const [pollIssue, setPollIssue] = useState('');

  // Use the DSH signed-in account picture/name for the user's chat messages
  // and member rail. accountUi updates asynchronously after login/profile load,
  // so poll gently (and on window focus) until it settles.
  useEffect(() => {
    let stopped = false;
    const sync = () => {
      if (stopped) return;
      try {
        const snap = getDshAccountSnapshot();
        const av = snap && snap.avatar;
        const prof = snap && snap.details && snap.details.profile;
        const ready = prof && prof.status === 'ready' && prof.value;
        const url = av && av.status === 'ready' && av.url ? av.url : '';
        const name = ready ? String(prof.value.name || prof.value.contact || '') : '';
        if (url !== DSH_USER_PROFILE.avatarUrl || name !== DSH_USER_PROFILE.name) {
          DSH_USER_PROFILE = { avatarUrl: url, name };
          setAccountProfile(DSH_USER_PROFILE);
        }
      } catch (e) { /* account unavailable: fall back to 你/首字 */ }
    };
    sync();
    const timer = window.setInterval(sync, 500);
    window.addEventListener('focus', sync);
    return () => { stopped = true; window.clearInterval(timer); window.removeEventListener('focus', sync); };
  }, []);

  const applyHostResult = useCallback(res => {
    if (!res) return false;
    if (typeof res.rev === 'number') {
      // Responses can arrive out of order when several demo status timers run;
      // never let an older snapshot overwrite a newer committed one.
      if (res.rev < revRef.current) return false;
      revRef.current = res.rev;
    }
    if (res.state) setState(res.state);
    if (Array.isArray(res.pendingRequests)) setPendingRequests(res.pendingRequests);
    try { window.dispatchEvent(new CustomEvent('crew-state-changed')); } catch (e) { /* ignore */ }
    return true;
  }, []);

  const schedule = useCallback((fn, ms) => {
    const id = window.setTimeout(() => { timersRef.current.delete(id); fn(); }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  const stopPolling = useCallback(() => {
    pollingRef.current = false;
    if (pollTimerRef.current) { window.clearTimeout(pollTimerRef.current); pollTimerRef.current = null; }
    pollNowRef.current = null;
  }, []);

  const startPolling = useCallback(() => {
    if (!pollingAllowed || pollingRef.current) return;
    pollingRef.current = true;
    pollAttemptRef.current = 0;
    const tick = async () => {
      if (!pollingRef.current) return;
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      let result = null;
      try {
        result = await hostGetStateDetailed();
      } catch (e) {
        result = { ok: false, unavailable: true }
      } finally {
        pollInFlightRef.current = false;
      }
      if (!pollingRef.current) return;
      if (result && result.ok === true) {
        // R18: only a confirmed "no active turns" state stops polling.
        pollAttemptRef.current = 0;
        setPollIssue('');
        const accepted = applyHostResult(result.data);
        if (pollingRef.current) {
          if (!accepted) {
            // R18 re-review: a stale low-rev response (typically an old idle
            // snapshot arriving after a newer active response) must NOT stop a
            // poller driven by newer state. Keep polling; the next fresh state
            // decides whether work has really finished.
            pollTimerRef.current = window.setTimeout(() => { pollTimerRef.current = null; tick(); }, 650);
          } else {
            const active = Array.isArray(result.data && result.data.activeTurns) ? result.data.activeTurns.length : 0;
            const pendingCount = Array.isArray(result.data && result.data.pendingRequests) ? result.data.pendingRequests.length : 0;
            if (active > 0 || pendingCount > 0) {
              pollTimerRef.current = window.setTimeout(() => { pollTimerRef.current = null; tick(); }, 650);
            } else {
              pollingRef.current = false;
              pollNowRef.current = null;
            }
          }
        }
      } else {
        // R18: a transient read failure is "disconnected", not idle. Keep
        // retrying with capped backoff and surface the connection state.
        const message = (result && result.error && result.error.message) || '无法连接 Crew Host'
        setPollIssue(message);
        const attempt = pollAttemptRef.current++;
        const delay = Math.min(5000, 650 * Math.pow(2, Math.min(attempt, 3)));
        pollTimerRef.current = window.setTimeout(() => { pollTimerRef.current = null; tick(); }, delay);
      }
    };
    pollNowRef.current = () => {
      if (!pollingRef.current) return;
      pollAttemptRef.current = 0;
      setPollIssue('');
      if (pollTimerRef.current) { window.clearTimeout(pollTimerRef.current); pollTimerRef.current = null; }
      if (!pollInFlightRef.current) tick();
    };
    tick();
  }, [pollingAllowed, applyHostResult]);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current.clear();
      for (const id of toastTimersRef.current) window.clearTimeout(id);
      toastTimersRef.current.clear();
    pollingRef.current = false;
    if (pollTimerRef.current) { window.clearTimeout(pollTimerRef.current); pollTimerRef.current = null; }
    pollInFlightRef.current = false;
    pollNowRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (pollingAllowed && Array.isArray(initialActiveTurns) && initialActiveTurns.length > 0) startPolling();
    return () => stopPolling();
  }, [pollingAllowed]);

  useEffect(() => {
    if (isHost) return;
    try {
      const copy = { ...state, messages: state.messages.filter(m => m.type !== 'status') };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));
    } catch (e) { /* storage full / disabled: keep in-memory state */ }
  }, [state, isHost]);

  const notify = useCallback((message, tone = 'info') => {
    const id = uid('toast');
    setToasts(list => [...list, { id, message, tone }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(timer);
      setToasts(list => list.filter(t => t.id !== id));
    }, 2800);
    toastTimersRef.current.add(timer);
  }, []);

  // Sidebar project group-chat rows dispatch `crew-open-room`; Host mode also
  // selects the room authoritatively via room.select (which sets activeView).
  // A pending id is consumed when the Crew panel mounts for the first time.
  const sidebarRoomOpenerRef = useRef(null);
  sidebarRoomOpenerRef.current = roomId => {
    const id = String(roomId || '');
    if (!id || !Array.isArray(state.rooms) || !state.rooms.some(r => r.id === id)) return;
    if (isHost) {
      hostCommand('room.select', { roomId: id })
        .then(res => { applyHostResult(res); })
        .catch(e => notify((e && e.message) || '打开群聊失败', 'error'));
    } else {
      setState(prev => ({ ...prev, activeRoomId: id, activeView: 'rooms' }));
    }
  };
  useEffect(() => {
    // Sidebar requests are one-shot handoffs. Once the panel is live and
    // handles any delivered event, every older pending marker is obsolete;
    // clearing the whole module marker set prevents a stale request from a
    // different event type replaying on the next mount.
    const clearPendingSidebarRequests = () => {
      crewPendingRoomOpen = null;
      crewPendingProjectOpen = null;
      crewPendingNewRoom = null;
    };
    const onOpenRoom = event => {
      const id = event && event.detail && event.detail.roomId;
      if (!id) return;
      clearPendingSidebarRequests();
      if (sidebarRoomOpenerRef.current) sidebarRoomOpenerRef.current(id);
    };
    const onOpenProject = event => {
      const path = String(event && event.detail && event.detail.workspacePath || '');
      if (!path) return;
      clearPendingSidebarRequests();
      setProjectFocus({ path, seq: Date.now() });
      if (isHost) {
        hostCommand('view.set', { view: 'projects' }).then(res => { applyHostResult(res); }).catch(() => { setState(prev => ({ ...prev, activeView: 'projects' })); });
      } else {
        setState(prev => ({ ...prev, activeView: 'projects' }));
      }
    };
    const onNewRoom = event => {
      const path = String(event && event.detail && event.detail.workspacePath || '');
      if (!path) return;
      clearPendingSidebarRequests();
      setComposeRequest({ path, seq: Date.now() });
      if (isHost) {
        hostCommand('view.set', { view: 'rooms' }).then(res => { applyHostResult(res); }).catch(() => { setState(prev => ({ ...prev, activeView: 'rooms' })); });
      } else {
        setState(prev => ({ ...prev, activeView: 'rooms' }));
      }
    };
    window.addEventListener('crew-open-room', onOpenRoom);
    window.addEventListener('crew-open-project', onOpenProject);
    window.addEventListener('crew-new-room', onNewRoom);
    // Consume the pre-mount pending markers once, capturing all of them before
    // the first handler clears the shared handoff set.
    const pendingRoom = crewPendingRoomOpen;
    const pendingProject = crewPendingProjectOpen;
    const pendingNewRoom = crewPendingNewRoom;
    clearPendingSidebarRequests();
    if (pendingRoom) onOpenRoom({ detail: { roomId: pendingRoom } });
    if (pendingProject) onOpenProject({ detail: { workspacePath: pendingProject } });
    if (pendingNewRoom) onNewRoom({ detail: { workspacePath: pendingNewRoom } });
    return () => {
      window.removeEventListener('crew-open-room', onOpenRoom);
      window.removeEventListener('crew-open-project', onOpenProject);
      window.removeEventListener('crew-new-room', onNewRoom);
    };
  }, [isHost, applyHostResult]);
  useEffect(() => {
    const onNotify = event => {
      const detail = event && event.detail;
      if (detail && detail.message) notify(detail.message, detail.tone || 'info');
    };
    window.addEventListener('crew-notify', onNotify);
    return () => window.removeEventListener('crew-notify', onNotify);
  }, [notify]);

  const openTrace = useCallback(async sessionId => {
    const sid = String(sessionId || '');
    if (!sid) return;
    setTraceModal({ open: true, sessionId: sid, trace: null, loading: true, error: '' });
    const out = await hostGetSessionTrace(sid);
    setTraceModal(prev => prev.sessionId !== sid ? prev : {
      ...prev, loading: false,
      trace: out && out.trace ? out.trace : null,
      error: out && out.error ? `无法读取该 DSH 会话：${out.error}` : (!out || !out.trace ? '无法读取该 DSH 会话' : ''),
    });
  }, []);

  const answerHitl = useCallback(async (id, payload) => {
    try {
      const res = await hostCommand('hitl.answer', { id, ...(payload || {}) });
      if (res && Array.isArray(res.pendingRequests)) setPendingRequests(res.pendingRequests);
      startPolling();
      return res;
    } catch (e) {
      notify((e && e.message) || '提交失败', 'error');
      throw e;
    }
  }, [startPolling, notify]);

  const runHostAction = async (command, payload, successMessage) => {
    try {
      const res = await hostCommand(command, payload);
      applyHostResult(res);
      if (successMessage) notify(successMessage, 'success');
      return res;
    } catch (e) {
      notify((e && e.message) || 'Host 操作失败', 'error');
      throw e;
    }
  };

  const refreshProjects = useCallback(() => {
    if (!isHost) { setProjectApi({ available: false, list: DEMO_PROJECTS }); return; }
    hostGetProjects().then(list => {
      if (Array.isArray(list)) setProjectApi({ available: true, list });
      else setProjectApi({ available: false, list: [] });
    }).catch(() => setProjectApi({ available: false, list: [] }));
  }, [isHost]);

  useEffect(() => { refreshProjects(); }, [refreshProjects]);
  useEffect(() => {
    const onProjectsChanged = () => { refreshProjects(); };
    window.addEventListener('crew-projects-changed', onProjectsChanged);
    return () => window.removeEventListener('crew-projects-changed', onProjectsChanged);
  }, [refreshProjects]);

  const setView = view => {
    if (view === 'projects') {
      // Whenever entering the Projects view, focus the project workspace of the
      // currently selected group chat (rather than keeping an older project).
      setProjectFocus(prev => activeRoomProjectFocus(state, prev) || prev);
    }
    if (isHost) { hostCommand('view.set', { view }).then(applyHostResult).catch(() => {}); return; }
    setState(prev => ({ ...prev, activeView: view }));
  };
  const selectRoom = id => {
    if (isHost) { hostCommand('room.select', { roomId: id }).then(applyHostResult).catch(() => {}); return; }
    setState(prev => ({ ...prev, activeRoomId: id, activeView: 'rooms' }));
  };
  const appendMessage = useCallback((roomId, msg) => {
    setState(prev => ({
      ...prev,
      messages: [...prev.messages, msg],
      rooms: prev.rooms.map(r => r.id === roomId ? { ...r, lastActivityAt: msg.time || Date.now() } : r),
    }));
  }, []);

  const scheduleReplies = (room, targets, text) => {
    const mode = displayModeOf(room);
    const totalDelay = mode === 'concise' ? 1150 : mode === 'standard' ? 2000 : 2700;
    targets.forEach((emp, index) => {
      const base = 320 + index * 420;
      const statusId = uid('status');
      const firstSkill = (emp.skills || []).find(id => TASK_TOOL[id]);
      const tool = TASK_TOOL[firstSkill] || { name: 'read_file', detail: '.project/README.md' };
      schedule(() => appendMessage(room.id, {
        id: statusId, roomId: room.id, type: 'status', senderId: emp.id,
        statusKind: 'thinking', minRank: 1, time: Date.now(),
      }), base);
      schedule(() => setState(prev => ({
        ...prev,
        messages: prev.messages.map(m => m.id === statusId && m.type === 'status'
          ? { ...m, statusKind: 'tool', toolName: tool.name, toolDetail: tool.detail, minRank: 1 }
          : m),
      })), base + 700);
      if (mode === 'detailed') {
        schedule(() => setState(prev => ({
          ...prev,
          messages: prev.messages.map(m => m.id === statusId && m.type === 'status'
            ? { ...m, statusKind: 'approval', approvalText: '将结论写入 .project/tasks/ 并同步摘要', minRank: 2 }
            : m),
        })), base + 1280);
      }
      schedule(() => {
        const replyText = demoReply(emp, { text, room });
        const now = Date.now();
        setState(prev => ({
          ...prev,
          messages: [
            ...prev.messages.filter(m => m.id !== statusId),
            { id: uid('m'), roomId: room.id, type: 'assistant', senderId: emp.id, content: replyText, demo: true, time: now, minRank: 0 },
          ],
          rooms: prev.rooms.map(r => r.id === room.id ? { ...r, lastActivityAt: now } : r),
        }));
      }, base + totalDelay);
    });
  };

  // Host-mode demo replies: every status transition and the final scripted
  // reply is persisted through the Host API (transient statuses stay in memory).
  const scheduleHostReplies = (room, targets, text) => {
    const mode = displayModeOf(room);
    const totalDelay = mode === 'concise' ? 1150 : mode === 'standard' ? 2000 : 2700;
    targets.forEach((emp, index) => {
      const base = 320 + index * 420;
      const firstSkill = (emp.skills || []).find(id => TASK_TOOL[id]);
      const tool = TASK_TOOL[firstSkill] || { name: 'read_file', detail: '.project/README.md' };
      schedule(async () => {
        let statusId = null;
        try {
          const added = await hostCommand('message.status.add', { roomId: room.id, senderId: emp.id });
          applyHostResult(added);
          statusId = added.result && added.result.id;
        } catch (e) {
          return;
        }
        if (!statusId) return;
        schedule(async () => {
          try {
            applyHostResult(await hostCommand('message.status.patch', { id: statusId, patch: { statusKind: 'tool', toolName: tool.name, toolDetail: tool.detail, minRank: 1 } }));
          } catch (e) { /* status may already have been finalized */ }
        }, 700);
        // Approval is a detailed-mode-only state; never send it after the
        // concise/standard finalization time or the status is already gone.
        if (mode === 'detailed') {
          schedule(async () => {
            try {
              applyHostResult(await hostCommand('message.status.patch', { id: statusId, patch: { statusKind: 'approval', approvalText: '将结论写入 .project/tasks/ 并同步摘要', minRank: 2 } }));
            } catch (e) { /* status may already have been finalized */ }
          }, 1280);
        }
        schedule(async () => {
          try {
            const replyText = demoReply(emp, { text, room });
            applyHostResult(await hostCommand('message.reply', { roomId: room.id, statusId, senderId: emp.id, content: replyText, demo: true }));
          } catch (e) { /* finalization failure keeps UI usable; error is surfaced by toast if needed */ }
        }, totalDelay);
      }, base);
    });
  };

  const sendMessage = (roomId, rawText) => {
    const text = String(rawText || '').trim();
    if (!text) return Promise.resolve(false);
    if (isHost) {
      const knownRoom = state.rooms.find(r => r.id === roomId);
      if (!knownRoom) return Promise.resolve(false);
      const priorUserIds = new Set((state.messages || []).filter(m => m.type === 'user').map(m => m.id));
      return (async () => {
        try {
          const res = await hostCommand('message.send', { roomId, text });
          applyHostResult(res);
          const targetRefs = (res.result && res.result.targets) || [];
          const targets = targetRefs
            .map(ref => state.employees.find(e => e.id === ref.id) || state.employees.find(e => e.name === ref.name))
            .filter(Boolean);
              // R09: one reply source only. The Host response's explicit
              // execution declaration wins over any cached/initial capability.
              const exec = res && res.execution && typeof res.execution === 'object' ? res.execution : null;
              const execReal = exec ? exec.realAgents === true : realAgents;
              const execMode = exec && typeof exec.mode === 'string' ? exec.mode : executionMode;
              const execScripted = exec ? exec.scriptedReplies === true : scriptedReplies;
              const hasActive = (Array.isArray(res.activeTurns) && res.activeTurns.length > 0)
                || (Array.isArray(res.pendingRequests) && res.pendingRequests.length > 0);
              if (execReal) {
              // Real DSH Agent turns are already queued by the Host orchestrator.
              // Poll /state until they finish; never append local scripted replies,
              // even when /models failed and the live catalog is unavailable.
              if (targets.length > 0 || hasActive) startPolling();
              } else if (execScripted && execMode !== 'unknown') {
              if (targets.length > 0) scheduleHostReplies(knownRoom, targets, text);
              } else {
              // Unknown/undeclared legacy Host: do not claim a free demo reply
              // and do not generate one. Poll only if the Host itself reports
              // active background work.
              if (hasActive) startPolling();
              else if (targets.length > 0) notify('Host 未声明执行方式：未追加脚本演示回复，避免与真实执行混淆', 'info');
              }
          return true;
        } catch (e) {
          // R24: a timeout/disconnect may still have committed on the Host.
          // Reconcile against /state before telling the user to retry; if the
          // user message is confirmed in the log, treat the send as succeeded
          // (no duplicate send). Otherwise keep the draft and report failure.
          const maybeCommitted = e && (e.code === 'network_error' || /超时|timeout/i.test(String(e.message || '')));
          if (maybeCommitted) {
            try {
              const latest = await hostGetState();
              if (latest && Array.isArray(latest.state && latest.state.messages)) {
                const landed = latest.state.messages.some(m => m.type === 'user' && m.roomId === roomId && m.senderId === 'you' && m.content === text && !priorUserIds.has(m.id));
                applyHostResult(latest);
                if (landed) {
                  notify('发送响应超时，但已确认消息写入 Host；未重复发送', 'info');
                  if (realAgents || (Array.isArray(latest.activeTurns) && latest.activeTurns.length > 0)) startPolling();
                  return true;
                }
              }
            } catch { /* reconciliation unavailable: keep draft */ }
          }
          notify(((e && e.message) || '发送失败') + '；草稿已保留', 'error');
          return false;
        }
      })();
    }
    const room = state.rooms.find(r => r.id === roomId);
    if (!room) return Promise.resolve(false);
    const now = Date.now();
    const entries = room.members
      .map(m => ({ member: m, emp: state.employees.find(e => e.id === m.employeeId) }))
      .filter(x => x.emp);
    const available = entries.filter(x => modelAvailable(x.emp));
    const unavailable = entries.filter(x => !modelAvailable(x.emp));
    const parsedMention = clientParseMentions(text, room, state.employees);
    const wantsAll = parsedMention.wantsAll;
    const mentionedIds = new Set(parsedMention.employees.map(e => e.id));
    let targets = wantsAll
    ? available.map(x => x.emp)
    : available.filter(x => mentionedIds.has(x.emp.id)).map(x => x.emp);
    const seen = new Set();
    targets = targets.filter(e => { if (seen.has(e.id)) return false; seen.add(e.id); return true; });
    const skipped = unavailable
    .filter(x => wantsAll || mentionedIds.has(x.emp.id))
      .map(x => x.emp);

    const extra = [];
    if (skipped.length) {
      extra.push({
        id: uid('sys'), roomId, type: 'system', tone: 'danger',
        content: `${skipped.map(e => '@' + e.name).join('、')} 当前模型不可用（头像已置灰），本次未被唤起。`,
        time: now + 1, minRank: 0,
      });
    }
    if (targets.length === 0 && skipped.length === 0) {
      extra.push({
        id: uid('sys'), roomId, type: 'system',
        content: '没有 @ 到可用的员工。第一版由人点名唤起员工：试试 @员工姓名 或 @all。',
        time: now + 1, minRank: 0,
      });
    }
    setState(prev => ({
      ...prev,
      messages: [...prev.messages, { id: uid('m'), roomId, type: 'user', senderId: 'you', content: text, time: now, minRank: 0 }, ...extra],
      rooms: prev.rooms.map(r => r.id === roomId ? { ...r, lastActivityAt: now } : r),
    }));
    if (targets.length > 0) scheduleReplies(room, targets, text);
    return Promise.resolve(true);
  };

  const createRoom = draft => {
    if (isHost) {
      runHostAction('room.create', { draft }, `已创建群聊「${draft.name}」`).catch(() => {});
      return;
    }
    const now = Date.now();
    const roomId = uid('room');
    const room = {
      id: roomId, name: draft.name, topic: draft.topic, rules: draft.rules,
      workspacePath: draft.workspacePath, projectId: draft.projectId,
      displayMode: draft.displayMode, members: draft.members,
      createdAt: now, lastActivityAt: now,
    };
    const welcome = {
      id: uid('msg'), roomId, type: 'system', minRank: 0, time: now,
      content: `群聊已创建 · 工作区 ${room.workspacePath} · 显示档位：${MODE_NAME[displayModeOf(room)]}`,
    };
    setState(prev => ({ ...prev, rooms: [...prev.rooms, room], messages: [...prev.messages, welcome], activeRoomId: roomId, activeView: 'rooms' }));
    notify(`已创建群聊「${room.name}」`, 'success');
  };

  const saveRoom = (roomId, patch) => {
    if (isHost) {
      return runHostAction('room.update', { roomId, patch }).then(() => true, () => false);
    }
    setState(prev => {
      const old = prev.rooms.find(r => r.id === roomId);
      if (!old) return prev;
      const next = { ...old, ...patch };
      const events = [];
      const now = Date.now();
      if (displayModeOf(old) !== displayModeOf(next)) {
        events.push({
          id: uid('sys'), roomId, type: 'system', minRank: 0, time: now,
          content: `显示档位已切换：${MODE_NAME[displayModeOf(old)]} → ${MODE_NAME[displayModeOf(next)]}`,
        });
      }
      const oldIds = old.members.map(m => m.employeeId).join(',');
      const newIds = next.members.map(m => m.employeeId).join(',');
      if (oldIds !== newIds) {
        events.push({
          id: uid('sys'), roomId, type: 'system', minRank: 1, time: now + 1,
          content: `群成员已更新 · 当前 ${next.members.length} 人：${next.members.map(m => personLabel(m.employeeId, prev.employees)).join('、')}`,
        });
      }
      return {
        ...prev,
        rooms: prev.rooms.map(r => r.id === roomId ? next : r),
        messages: events.length ? [...prev.messages, ...events] : prev.messages,
      };
    });
  };

  const setMessageFeedback = (roomId, msg, feedback) => {
    if (!msg || !msg.id) return;
    if (isHost) {
      runHostAction('message.feedback', { roomId, messageId: msg.id, feedback }).catch(() => {});
      return;
    }
    setState(prev => ({
      ...prev,
      messages: prev.messages.map(m => m.id === msg.id ? { ...m, ...(feedback ? { feedback } : {}) } : m).map(m => {
        if (m.id !== msg.id || feedback) return m;
        const { feedback: _discard, ...rest } = m;
        return rest;
      }),
    }));
  };

  const branchRoomFromMessage = (roomId, msg) => {
    if (!msg || !msg.id) return;
    if (isHost) {
      runHostAction('room.branch', { roomId, messageId: msg.id }, '已从这条消息新建分支群聊').catch(() => {});
      return;
    }
    notify('分支群聊需要 Host 模式（当前为本地演示模式）', 'info');
  };

  const rescueEmployeeSession = (roomId, emp) => {
    if (!emp || !emp.id) return;
    if (isHost) {
      runHostAction('employee.session.rescue', { roomId, employeeId: emp.id }, `已为「${emp.name}」换新会话`).catch(() => {});
      return;
    }
    notify('换新会话需要 Host 模式（当前为本地演示模式）', 'info');
  };

  const taskMatchesDraft = (t, draft) => Boolean(t)
    && t.title === String(draft.title || '').trim()
    && (t.description || '') === String(draft.description || '').trim()
    && (t.assignee || '') === String(draft.assignee || '')
    && t.status === draft.status
    && t.priority === draft.priority;
  const saveTask = async (roomId, draft, taskId) => {
    if (isHost) {
      // R24 re-review: task.save timeout/disconnect is reconciled against the
      // authoritative /state before deciding success vs keeping the draft.
      const before = taskId ? (state.tasks || []).find(t => t.id === taskId) : null;
      const priorIds = new Set((state.tasks || []).map(t => t.id));
      try {
        const res = await hostCommand('task.save', { roomId, draft, taskId: taskId || null });
        applyHostResult(res);
        notify(taskId ? '任务卡已保存' : '任务卡已创建', 'success');
        return { ok: true, taskId: res.result && res.result.taskId ? res.result.taskId : taskId };
      } catch (e) {
        const maybeCommitted = e && (e.code === 'network_error' || /超时|timeout/i.test(String(e.message || '')));
        if (maybeCommitted) {
          try {
            const latest = await hostGetState();
            if (latest && latest.state) {
              applyHostResult(latest);
              const tasks = latest.state.tasks || [];
              let landed = null;
              if (taskId) {
                const t = tasks.find(x => x.id === taskId);
                if (taskMatchesDraft(t, draft) && (!before || t.updatedAt >= before.updatedAt)) landed = t;
              } else {
                landed = tasks.find(t => !priorIds.has(t.id) && t.roomId === roomId && taskMatchesDraft(t, draft));
              }
              if (landed) {
                notify('保存响应异常，但已在 Host 确认任务卡写入成功；未重复提交', 'info');
                return { ok: true, taskId: landed.id, reconciled: true };
              }
            }
          } catch { /* reconciliation unavailable: keep draft */ }
        }
        notify(((e && e.message) || '任务卡保存失败') + '；草稿已保留', 'error');
        return false;
      }
    }
    const newTaskId = taskId || uid('task');
    setState(prev => {
      const now = Date.now();
      const room = prev.rooms.find(r => r.id === roomId);
      if (!room) return prev;
      const events = [];
      let tasks;
      if (taskId) {
        const old = prev.tasks.find(t => t.id === taskId);
        if (!old) return prev;
        const next = { ...old, ...draft, updatedAt: now };
        const changes = [];
        if (old.title !== next.title) changes.push(`标题改为「${next.title}」`);
        if ((old.assignee || '') !== (next.assignee || '')) changes.push(`负责人：${personLabel(old.assignee, prev.employees)} → ${personLabel(next.assignee, prev.employees)}`);
        if (old.status !== next.status) changes.push(`状态：${(TASK_STATUSES[old.status] || {}).label || old.status} → ${(TASK_STATUSES[next.status] || {}).label || next.status}`);
        if (old.priority !== next.priority) changes.push(`优先级：${(PRIORITIES[old.priority] || {}).short || old.priority} → ${(PRIORITIES[next.priority] || {}).short || next.priority}`);
        if ((old.description || '') !== (next.description || '')) changes.push('说明已更新');
        if (changes.length) {
          events.push({
            id: uid('sys'), roomId, type: 'system', minRank: 1, time: now,
            content: `任务卡「${next.title}」已更新：${changes.join('；')} · 操作人：你`,
          });
        }
        tasks = prev.tasks.map(t => t.id === taskId ? next : t);
      } else {
        const task = {
          id: newTaskId, roomId, title: draft.title, description: draft.description,
          assignee: draft.assignee || '', status: draft.status, priority: draft.priority,
          createdBy: 'you', createdAt: now, updatedAt: now,
        };
        tasks = [...prev.tasks, task];
        events.push({
          id: uid('sys'), roomId, type: 'system', minRank: 1, time: now,
          content: `任务卡「${task.title}」已创建 · 负责人：${personLabel(task.assignee, prev.employees)} · 状态：${(TASK_STATUSES[task.status] || {}).label || task.status} · 操作人：你`,
        });
      }
      return {
        ...prev, tasks,
        messages: events.length ? [...prev.messages, ...events] : prev.messages,
        rooms: prev.rooms.map(r => r.id === roomId ? { ...r, lastActivityAt: now } : r),
      };
    });
    notify(taskId ? '任务卡已保存' : '任务卡已创建', 'success');
    return { ok: true, taskId: newTaskId };
  };

  const deleteTask = taskId => {
    if (isHost) {
      runHostAction('task.delete', { taskId }, '任务卡已删除').catch(() => {});
      return;
    }
    setState(prev => {
      const task = prev.tasks.find(t => t.id === taskId);
      if (!task) return prev;
      const now = Date.now();
      return {
        ...prev,
        tasks: prev.tasks.filter(t => t.id !== taskId),
        messages: [...prev.messages, { id: uid('sys'), roomId: task.roomId, type: 'system', minRank: 1, time: now, content: `任务卡「${task.title}」已删除 · 操作人：你` }],
        rooms: prev.rooms.map(r => r.id === task.roomId ? { ...r, lastActivityAt: now } : r),
      };
    });
    notify('任务卡已删除', 'success');
  };

  const employeeMatchesDraft = (emp, draft) => {
    if (!emp) return false;
    const has = key => Object.prototype.hasOwnProperty.call(draft, key);
    for (const key of ['name', 'title', 'color', 'avatar', 'soul']) {
      if (has(key) && String(emp[key] == null ? '' : emp[key]) !== String(draft[key] == null ? '' : draft[key])) return false;
    }
    if (has('model')) {
      const em = emp.model || {}, dm = draft.model || {};
      if (String(em.provider || '') !== String(dm.provider || '') || String(em.model || '') !== String(dm.model || '') || String(em.reasoningEffort || '') !== String(dm.reasoningEffort || '')) return false;
    }
    if (has('skills') && JSON.stringify(Array.isArray(emp.skills) ? emp.skills : []) !== JSON.stringify(Array.isArray(draft.skills) ? draft.skills : [])) return false;
    if (has('skillTags') && JSON.stringify(cleanSkillTagsClient(emp.skillTags)) !== JSON.stringify(cleanSkillTagsClient(draft.skillTags))) return false;
    if (has('memory') && memoryTextOf(emp) !== memoryTextOf({ memory: draft.memory })) return false;
    if (has('memoryCapacity') && memoryCapacityOf(emp) !== memoryCapacityOf({ memoryCapacity: draft.memoryCapacity })) return false;
    return true;
  };
  const saveEmployee = async (draft, isNew) => {
    const existing = !isNew ? state.employees.find(e => e.id === draft.id) : null;
    const label = draft.name || (existing && existing.name) || '员工';
    if (isHost) {
      // R24 re-review: employee.save timeout/disconnect is reconciled against
      // the authoritative /state; only close the editor when the commit is
      // confirmed (live response or reconciliation), otherwise keep the draft.
      const priorIds = new Set((state.employees || []).map(e => e.id));
      try {
        const res = await hostCommand('employee.save', { draft, isNew });
        applyHostResult(res);
        notify(isNew ? `已创建员工「${label}」` : `已保存「${label}」`, 'success');
        const savedId = res.result && res.result.id ? res.result.id : draft.id;
        const savedEmployee = ((res.state && Array.isArray(res.state.employees)) ? res.state.employees : []).find(e => e.id === savedId) || null;
        return { ok: true, id: savedId, employee: savedEmployee };
      } catch (e) {
        const maybeCommitted = e && (e.code === 'network_error' || /超时|timeout/i.test(String(e.message || '')));
        if (maybeCommitted) {
          try {
            const latest = await hostGetState();
            if (latest && latest.state) {
              applyHostResult(latest);
              const employees = latest.state.employees || [];
              let landed = null;
              if (isNew) {
                // Draft for a new employee is the full clean object; Host adds
                // id/handle/timestamps, so match every submitted business field.
                landed = employees.find(e => !priorIds.has(e.id) && employeeMatchesDraft(e, draft));
              } else {
                const before = state.employees.find(e => e.id === draft.id);
                const after = employees.find(e => e.id === draft.id);
                if (after && employeeMatchesDraft(after, draft) && (!before || after.updatedAt >= before.updatedAt)) landed = after;
              }
              if (landed) {
                notify('保存响应异常，但已在 Host 确认员工写入成功；未重复提交', 'info');
                return { ok: true, id: landed.id, employee: landed, reconciled: true };
              }
            }
          } catch { /* reconciliation unavailable: keep draft */ }
        }
        notify(((e && e.message) || '员工保存失败') + '；草稿已保留', 'error');
        return false;
      }
    }
    const expectedMemoryMismatch = Boolean(existing) && draft.memory !== undefined && (
      (draft.expectedMemoryUpdatedAt !== undefined && draft.expectedMemoryUpdatedAt !== null && Number(draft.expectedMemoryUpdatedAt) !== Number(existing.memoryUpdatedAt || 0))
      || (draft.expectedMemoryVersion !== undefined && draft.expectedMemoryVersion !== null && Number(draft.expectedMemoryVersion) !== (Number.isInteger(existing.memoryVersion) && existing.memoryVersion >= 0 ? existing.memoryVersion : 0))
    );
    if (!isNew && expectedMemoryMismatch) {
      notify('记忆已被其他操作更新，请关闭并重新打开员工资料后再试；本次保存未改动', 'error');
      return false;
    }
    const probe = !isNew && existing ? { ...existing, ...draft } : draft;
    if (!isNew && memoryCharCount(memoryTextOf(probe)) > memoryCapacityOf(probe)) {
      notify(`记忆内容超出容量：已用 ${memoryCharCount(memoryTextOf(probe))} 字符 / 容量 ${memoryCapacityOf(probe)} 字符`, 'error');
      return false;
    }
    const now = Date.now();
     if (isNew) {
       const { expectedMemoryUpdatedAt, expectedMemoryVersion, ...rest } = draft;
       const newId = String(draft.id || '').trim();
       if (!/^[A-Za-z][A-Za-z0-9]*$/.test(newId)) {
         notify('员工 ID 必须以英文字母开头，且只能包含英文字母或数字', 'error');
         return false;
       }
       if (state.employees.some(e => e.id === newId)) {
         notify('员工 ID 已存在，请换一个 ID', 'error');
         return false;
       }
       const emp = { ...rest, id: newId, handle: '', memoryUpdatedAt: now, memoryVersion: 0, createdAt: now, updatedAt: now, color: draft.color || EMP_COLORS[state.employees.length % EMP_COLORS.length] };
      setState(prev => ({ ...prev, employees: [...prev.employees, emp] }));
      notify(`已创建员工「${label}」`, 'success');
      return { ok: true, id: newId, employee: emp };
    }
    let updatedEmployee = null;
    if (existing) {
      const { expectedMemoryUpdatedAt, expectedMemoryVersion, ...rest } = draft;
      updatedEmployee = { ...existing, ...rest, handle: existing.handle || '', createdAt: existing.createdAt || now, updatedAt: now };
      if (rest.memory !== undefined && memoryTextOf(rest) !== memoryTextOf(existing)) {
        updatedEmployee.memoryUpdatedAt = Math.max(now, Number(existing.memoryUpdatedAt || 0) + 1);
        updatedEmployee.memoryVersion = (Number.isInteger(existing.memoryVersion) && existing.memoryVersion >= 0 ? existing.memoryVersion : 0) + 1;
      }
    }
    setState(prev => {
      return {
        ...prev,
        employees: prev.employees.map(e => {
          if (e.id !== draft.id) return e;
          const { expectedMemoryUpdatedAt, expectedMemoryVersion, ...rest } = draft;
          const next = { ...e, ...rest, handle: e.handle || '', createdAt: e.createdAt || now, updatedAt: now };
          if (rest.memory !== undefined && memoryTextOf(rest) !== memoryTextOf(e)) {
            next.memoryUpdatedAt = Math.max(now, Number(e.memoryUpdatedAt || 0) + 1);
            next.memoryVersion = (Number.isInteger(e.memoryVersion) && e.memoryVersion >= 0 ? e.memoryVersion : 0) + 1;
          }
          return next;
        }),
      };
    });
    notify(`已保存「${label}」`, 'success');
    return { ok: true, id: draft.id, employee: updatedEmployee };
  };

  const deleteEmployee = id => {
    const emp = state.employees.find(e => e.id === id);
    if (!emp) return;
    if (isHost) {
      runHostAction('employee.delete', { id }, `已删除员工「${emp.name}」`).catch(() => {});
      return;
    }
    setState(prev => {
      const now = Date.now();
      const affected = prev.rooms.filter(r => r.members.some(m => m.employeeId === id));
      const notes = affected.map((r, i) => ({
        id: uid('sys'), roomId: r.id, type: 'system', minRank: 0, time: now + i,
        content: `员工「${emp.name}」已从公司删除，并从本群移出；其负责的任务卡改为未分配。`,
      }));
      return {
        ...prev,
        employees: prev.employees.filter(e => e.id !== id),
        rooms: prev.rooms.map(r => r.members.some(m => m.employeeId === id)
          ? { ...r, members: r.members.filter(m => m.employeeId !== id) }
          : r),
        tasks: prev.tasks.map(t => t.assignee === id ? { ...t, assignee: '', updatedAt: now } : t),
        messages: notes.length ? [...prev.messages, ...notes] : prev.messages,
      };
    });
    notify(`已删除员工「${emp.name}」`, 'success');
  };

  const exportEmployee = emp => {
    const payload = buildEmployeePackageClient(emp);
    if (downloadJson(`${safeFileName(emp.name)}.dsh-crew.json`, payload)) notify(`已导出「${emp.name}」`, 'success');
    else notify('导出失败：浏览器未允许下载', 'error');
  };

  const exportAll = () => {
    const payload = buildLibraryPackageClient(state.employees);
    const stamp = new Date().toISOString().slice(0, 10);
    if (downloadJson(`dsh-crew-library-${stamp}.json`, payload)) notify(`已导出 ${state.employees.length} 位员工`, 'success');
    else notify('导出失败：浏览器未允许下载', 'error');
  };

  const importText = text => {
    try {
      const parsed = JSON.parse(text);
      if (isHost) {
        hostCommand('library.importPackage', { payload: parsed })
          .then(res => {
            applyHostResult(res);
            const count = (res.result && res.result.imported) || 0;
            const warnings = (res.result && res.result.warnings) || [];
            const skipped = (res.result && res.result.skipped) || [];
            const isRs = String((res.result && res.result.format) || '').startsWith('ravendell-studio');
            notify(`已导入 ${count} 位员工${isRs ? '（RS 旧员工适配）' : ''}`, 'success');
            if (warnings.length) notify(`导入提醒（${warnings.length}）：${warnings[0]}${warnings.length > 1 ? ' 等' : ''}`, 'info');
            if (skipped.length) notify(`跳过 ${skipped.length} 项：${skipped[0]}${skipped.length > 1 ? ' 等' : ''}`, 'error');
          })
          .catch(e => notify((e && e.message) || '导入失败', 'error'));
        return;
      }
      const normalized = normalizeClientImportPayload(parsed);
      if (!normalized.items.length) { notify(`导入失败：${normalized.skipped[0] || '没有找到员工数据'}`, 'error'); return; }
      setState(prev => {
        const now = Date.now();
        const names = new Set(prev.employees.map(e => e.name));
        const added = [];
        for (const raw of normalized.items) {
          if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name.trim()) continue;
          let name = raw.name.trim();
          if (names.has(name)) {
            let n = 1; let candidate = `${name}（导入）`;
            while (names.has(candidate)) { n += 1; candidate = `${name}（导入 ${n}）`; }
            name = candidate;
          }
          names.add(name);
          const skills = Array.isArray(raw.skills) ? raw.skills.filter(s => typeof s === 'string') : [];
          const skillTags = cleanSkillTagsClient(raw.skillTags);
          const memory = memoryTextOf(raw);
          const memoryCapacity = memoryCapacityOf(raw);
          const model = raw.model && typeof raw.model === 'object'
            ? { provider: String(raw.model.provider || ''), model: String(raw.model.model || ''), reasoningEffort: String(raw.model.reasoningEffort || '') }
            : { provider: '', model: '', reasoningEffort: '' };
          added.push({
            id: uid('emp'), handle: typeof raw.handle === 'string' ? raw.handle : '', name,
            title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '团队成员',
            color: typeof raw.color === 'string' && raw.color ? raw.color : EMP_COLORS[(prev.employees.length + added.length) % EMP_COLORS.length],
            avatar: safeAvatarClient(raw.avatar || ''),
            soul: typeof raw.soul === 'string' ? raw.soul : '',
            model, skills, skillTags, memory, memoryCapacity,
            memoryUpdatedAt: Number.isFinite(raw.memoryUpdatedAt) ? raw.memoryUpdatedAt : now,
            memoryVersion: Number.isInteger(raw.memoryVersion) && raw.memoryVersion >= 0 ? raw.memoryVersion : 0,
            ...(raw.importedFrom ? { importedFrom: raw.importedFrom } : {}), createdAt: now, updatedAt: now,
          });
        }
        if (!added.length) return prev;
        return { ...prev, employees: [...prev.employees, ...added] };
      });
      const isRs = String(normalized.format || '').startsWith('ravendell-studio');
      setTimeout(() => {
        notify(`已导入 ${normalized.items.length} 位员工${isRs ? '（RS 旧员工适配）' : ''}`, 'success');
        if (normalized.warnings.length) notify(`导入提醒（${normalized.warnings.length}）：${normalized.warnings[0]}${normalized.warnings.length > 1 ? ' 等' : ''}`, 'info');
        if (normalized.skipped.length) notify(`跳过 ${normalized.skipped.length} 项：${normalized.skipped[0]}${normalized.skipped.length > 1 ? ' 等' : ''}`, 'error');
      }, 0);
    } catch (e) {
      notify('导入失败：文件不是有效的员工数据包（JSON）', 'error');
    }
  };

  const cancelRoom = roomId => {
    if (!realAgents) return;
    hostCommand('agent.cancel', { roomId })
      .then(() => { startPolling(); })
      .catch(e => notify((e && e.message) || '停止失败', 'error'));
  };

  const saveCustomSkill = async (draft, isNew) => {
    if (isHost) {
      try {
        const res = await hostCommand('skill.save', { draft, isNew: Boolean(isNew) });
        applyHostResult(res);
        notify(isNew ? `已创建自定义技能包「${draft.name}」` : `已保存自定义技能包「${draft.name}」`, 'success');
        return true;
      } catch (e) {
        notify((e && e.message) || '自定义技能包保存失败', 'error');
        return false;
      }
    }
    const checked = normalizeCustomSkillClient(draft, { isNew: Boolean(isNew), existing: state.customSkills || [] });
    if (!checked.ok) { notify(checked.error, 'error'); return false; }
    setState(prev => {
      const list = Array.isArray(prev.customSkills) ? prev.customSkills.slice() : [];
      const index = list.findIndex(s => s && s.name === checked.skill.name);
      if (index >= 0) list[index] = { ...list[index], ...checked.skill, createdAt: list[index].createdAt || checked.skill.createdAt };
      else list.push(checked.skill);
      return { ...prev, customSkills: list };
    });
    notify(isNew ? `已创建自定义技能包「${checked.skill.name}」` : `已保存自定义技能包「${checked.skill.name}」`, 'success');
    return true;
  };

  const deleteCustomSkill = async name => {
    if (isHost) {
      try {
        const res = await hostCommand('skill.delete', { name });
        applyHostResult(res);
        notify(`已删除自定义技能包「${name}」`, 'success');
        return true;
      } catch (e) {
        notify((e && e.message) || '自定义技能包删除失败', 'error');
        return false;
      }
    }
    setState(prev => ({ ...prev, customSkills: (prev.customSkills || []).filter(s => s && s.name !== name) }));
    notify(`已删除自定义技能包「${name}」`, 'success');
    return true;
  };

  const view = ['rooms', 'employees', 'projects', 'usage'].includes(state.activeView) ? state.activeView : 'rooms';
  const tabs = [
    { id: 'rooms', label: '群聊', icon: 'chat' },
    { id: 'employees', label: '员工库', icon: 'users' },
    { id: 'projects', label: '项目', icon: 'folder' },
    { id: 'usage', label: '用量', icon: 'clock' },
  ];

  return h(React.Fragment, null,
    h('style', null, CSS),
  h('div', { className: 'crew-root', 'data-crew-version': APP_VERSION, 'data-crew-mode': mode },
      h('header', { className: 'crew-topbar' },
        h('div', { className: 'crew-brand' },
      h('div', { className: 'crew-brand-mark' }, h(AITeamIcon, { size: 17, strokeWidth: 2 })),
      h('div', { className: 'crew-brand-text' },
        h('span', { className: 'crew-brand-title' }, 'AI团队'),
        h('span', { className: 'crew-brand-sub' }, '一人公司 · 数字员工工作台'),
      ),
        ),
        h('nav', { className: 'crew-tabs', 'aria-label': 'Crew 视图' },
          tabs.map(t => h('button', {
            key: t.id, type: 'button', className: 'crew-tab' + (view === t.id ? ' active' : ''),
            onClick: () => setView(t.id),
          },
            h(Icon, { name: t.icon, size: 14 }),
            h('span', null, t.label),
            t.id === 'rooms' ? h('span', { style: { opacity: .65, fontSize: '11px' } }, String(state.rooms.length)) : null,
            t.id === 'employees' ? h('span', { style: { opacity: .65, fontSize: '11px' } }, String(state.employees.length)) : null,
          )),
        ),
      ),
  initialWarning ? h('div', { className: 'crew-recovery-banner', role: 'status' },
    h(Icon, { name: 'alert', size: 14 }),
    h('div', null,
      h('strong', null, initialRecovery ? '状态已从损坏中恢复 · 请先检查备份与记忆' : 'Host 提示'),
      h('div', { style: { marginTop: '2px', fontSize: '12px', lineHeight: 1.55 } }, initialWarning),
    ),
  ) : null,
  pollIssue && isHost && realAgents ? h('div', { className: 'crew-recovery-banner', role: 'status' },
    h(Icon, { name: 'alert', size: 14 }),
    h('div', null,
      h('strong', null, '与 Crew Host 的连接中断，正在自动重试 · 待答卡片可能会延迟出现'),
      h('div', { style: { marginTop: '2px', fontSize: '12px', lineHeight: 1.55 } }, pollIssue),
    ),
    h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: () => { if (pollNowRef.current) pollNowRef.current(); else startPolling(); } }, '重新连接'),
  ) : null,
  view === 'rooms'
        ? h(RoomsView, {
          state, notify, onSelectRoom: selectRoom, onCreateRoom: createRoom,
          onSendMessage: sendMessage, onSaveTask: saveTask, onDeleteTask: deleteTask, onSaveRoom: saveRoom,
          projects: isHost ? (projectApi.available ? projectApi.list : []) : projectApi.list,
          projectsReady: !isHost || projectApi.available,
          onCancelRoom: cancelRoom, canCancel: realAgents, onOpenTrace: openTrace,
          onFeedback: setMessageFeedback, onBranchRoom: branchRoomFromMessage,
          onRescueEmployee: rescueEmployeeSession,
          executionMode: isHost ? executionMode : 'demo', scriptedReplies: isHost ? scriptedReplies : true,
    pendingRequests, onAnswerHitl: answerHitl, composeRequest,
    onComposeConsumed: () => setComposeRequest(null),
        })
        : view === 'employees'
  ? h(EmployeesView, {
    state, notify, onSaveEmployee: saveEmployee, onDeleteEmployee: deleteEmployee,
    onExportEmployee: exportEmployee, onExportAll: exportAll, onImportText: importText,
    onSaveCustomSkill: saveCustomSkill, onDeleteCustomSkill: deleteCustomSkill,
    liveCatalog: Boolean(isHost && capabilities.liveCatalog),
    hostMode: isHost,
    onRefreshModels,
  })
          : view === 'usage'
            ? h(UsageView, { state })
            : (isHost && projectApi.available)
  ? h(HostProjectsView, { state, projects: projectApi.list, onProjectsChanged: refreshProjects, notify, focusPath: projectFocus.path, focusSeq: projectFocus.seq, onHostResult: applyHostResult })
              : h(ProjectsView, { state }),
    ),
    h('div', { className: 'crew-toasts', 'aria-live': 'polite' },
      toasts.map(t => h('div', { key: t.id, className: `crew-toast ${t.tone || 'info'}` },
        h('span', { className: 'crew-toast-dot' }), h('span', null, t.message),
      )),
    ),
    traceModal.open ? h(TraceModal, {
      sessionId: traceModal.sessionId, trace: traceModal.trace, loading: traceModal.loading, error: traceModal.error,
      onClose: () => setTraceModal({ open: false, sessionId: '', trace: null, loading: false, error: '' }),
    }) : null,
  );
}

class CrewErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) {
    try { console.error('[dsh-crew] UI error', error, info); } catch (e) { /* ignore */ }
  }
  render() {
    if (this.state.error) {
      return h('div', { style: { padding: '24px', color: 'var(--dsw-alias-label-primary)' } },
        h('h3', { style: { margin: '0 0 8px', fontSize: '15px' } }, 'Crew 界面遇到了错误'),
        h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', marginBottom: '12px', wordBreak: 'break-word' } }, String(this.state.error && this.state.error.message || this.state.error)),
        h('button', { type: 'button', className: 'crew-btn', onClick: () => this.setState({ error: null }) }, '重试'),
      );
    }
    return this.props.children;
  }
}

function CrewBootstrap() {
  const [boot, setBoot] = useState(null);
  const refreshModelsRef = useRef(null);
  useEffect(() => {
    let cancelled = false;
    let timer = null;
    let busy = false;
    let lastSig = '';
    const signatureOf = models => JSON.stringify({
      source: (models && models.source) || 'dsh',
      groups: ((models && Array.isArray(models.groups)) ? models.groups : []).map(g => ({
        id: String(g.id), name: String(g.name || g.id),
        models: (Array.isArray(g.models) ? g.models : []).map(m => ({
          id: String(m.id), name: String(m.name || m.id),
          reasoning: m.reasoning ? { defaultEffort: m.reasoning.defaultEffort || '', efforts: (m.reasoning.efforts || []).map(e => [String(e.id), String(e.name || e.id)]) } : null,
        })),
      })),
    });
    const applyModels = (models, forceRender = false) => {
      if (cancelled || !models) return false;
      const live = applyLiveCatalog(models);
      const sig = signatureOf(models);
      if (forceRender || sig !== lastSig) {
        lastSig = sig;
        setBoot(prev => {
          if (!prev || prev.mode !== 'host') return prev;
          return {
            ...prev,
            capabilities: {
              ...prev.capabilities,
              liveCatalog: Boolean(live),
              source: live ? live.source : ((prev.capabilities && prev.capabilities.source) || ''),
            },
          };
        });
      }
      return Boolean(live);
    };
    const refreshModels = async (forceRender = false) => {
      if (cancelled || busy) return false;
      busy = true;
      try {
        const models = await hostGetModels();
        return applyModels(models, forceRender);
      } finally { busy = false; }
    };
    refreshModelsRef.current = refreshModels;
    // Model catalog refresh: account login happens outside Crew; when the live
    // catalog changes, refresh automatically while the panel is visible and
    // immediately when the window regains focus. No page reload is required.
    const onFocus = () => { if (!cancelled) refreshModels(true); };
    const onWake = () => { if (!cancelled && document.visibilityState !== 'hidden') refreshModels(true); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('crew-refresh-models', onWake);
    document.addEventListener('visibilitychange', onWake);
    (async () => {
      const [stateResult, models] = await Promise.all([hostGetStateDetailed(), hostGetModels()]);
      if (cancelled) return;
      if (stateResult && stateResult.ok === false && stateResult.unavailable !== true) {
        setBoot({ mode: 'state_error', error: stateResult.error || { code: 'host_state_error', message: 'Crew Host 状态不可用' } });
        return;
      }
      const host = stateResult && stateResult.ok === true ? stateResult.data : null;
      if (host) {
        const live = models ? applyLiveCatalog(models) : null;
        if (models) lastSig = signatureOf(models);
        const execution = host.execution && typeof host.execution === 'object'
          ? {
              mode: typeof host.execution.mode === 'string' ? host.execution.mode : 'unknown',
              realAgents: host.execution.realAgents === true,
              scriptedReplies: host.execution.scriptedReplies === true,
            }
          : { mode: 'unknown', realAgents: false, scriptedReplies: false };
        setBoot({
          mode: 'host', state: host.state, rev: host.rev || 0,
          activeTurns: Array.isArray(host.activeTurns) ? host.activeTurns : [],
          pendingRequests: Array.isArray(host.pendingRequests) ? host.pendingRequests : [],
          capabilities: {
            realAgents: execution.realAgents, liveCatalog: Boolean(live), source: live ? live.source : '',
            executionMode: execution.mode, scriptedReplies: execution.scriptedReplies,
          },
          warning: typeof host.warning === 'string' ? host.warning : '',
          recovery: host.recovery && typeof host.recovery === 'object' ? host.recovery : null,
        });
        timer = window.setInterval(() => {
          if (document.visibilityState !== 'hidden') refreshModels(false);
        }, 3000);
      } else {
        setBoot({ mode: 'demo', state: loadState(), rev: 0, activeTurns: [], pendingRequests: [], capabilities: {} });
      }
    })();
    return () => {
      cancelled = true;
      if (timer) { try { window.clearInterval(timer) } catch (e) { /* ignore */ } timer = null; }
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('crew-refresh-models', onWake);
      document.removeEventListener('visibilitychange', onWake);
      refreshModelsRef.current = null;
    };
  }, []);
  if (!boot) {
    return h(React.Fragment, null,
      h('style', null, CSS),
      h('div', { className: 'crew-root', 'data-crew-version': APP_VERSION, 'data-crew-mode': 'loading' },
        h('div', { className: 'crew-boot' }, h('span', { className: 'crew-spinner' }), h('span', null, '正在连接 Crew Host 存储…')),
      ),
    );
  }
  if (boot.mode === 'state_error') {
    return h(React.Fragment, null,
      h('style', null, CSS),
      h('div', { className: 'crew-root', 'data-crew-version': APP_VERSION, 'data-crew-mode': 'error' },
        h('div', { className: 'crew-boot-error', role: 'alert' },
          h(Icon, { name: 'alert', size: 18 }),
          h('strong', null, 'Crew Host 状态不可用'),
          h('div', { className: 'crew-helper', style: { marginTop: '6px', lineHeight: 1.6, wordBreak: 'break-word' } }, `${boot.error && boot.error.code ? boot.error.code + ' · ' : ''}${(boot.error && boot.error.message) || 'Host 无法加载状态'}`),
          h('div', { className: 'crew-helper', style: { marginTop: '6px' } }, '为避免误导，界面没有回退到本地演示数据；原状态文件、备份与记忆文件均保持不变。请按提示修复后重试。'),
          h('button', { type: 'button', className: 'crew-btn', style: { marginTop: '10px' }, onClick: () => window.location.reload() }, '重新加载'),
        ),
      ),
    );
  }
  return h(CrewErrorBoundary, { key: boot.mode }, h(App, {
    mode: boot.mode, initialState: boot.state, initialRev: boot.rev,
    capabilities: boot.capabilities || {}, initialActiveTurns: boot.activeTurns || [],
    initialPendingRequests: boot.pendingRequests || [], initialWarning: boot.warning || '', initialRecovery: boot.recovery || null,
    onRefreshModels: () => (refreshModelsRef.current ? refreshModelsRef.current(true) : Promise.resolve(false)),
  }));
}

function CrewPanel() {
  return h(CrewErrorBoundary, null, h(CrewBootstrap));
}

function CrewSidebarIcon({ size = 16 } = {}) {
  return h(AITeamIcon, { size: size || 16, strokeWidth: 1.9 });
}

function CrewEmployeePicker({ ctx, sessionId, useSessions, useInput }) {
  // `conversation.hero.options` is only rendered with a Session; keep the
  // additional guard because this component must never act on another view.
  const selected = useSessions(s => s.byId[sessionId]?.projectionValues?.agentPreset);
  const locked = useSessions(s => s.byId[sessionId]?.projectionValues?.agentPresetSelectable === false);
  const phase = useInput(s => s.phase);
  const [roster, setRoster] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const opRef = useRef(0);
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;
  useEffect(() => {
    mountedRef.current = true;
    busyRef.current = false;
    opRef.current += 1;
    setBusy(false);
    let active = true;
    setError('');
    fetchWithTimeout(`${CREW_API_BASE}/employee-sessions`, { credentials: 'same-origin', cache: 'no-store' }, 6000)
      .then(async response => response.ok ? (await response.json()).employees : null)
      .then(rows => { if (active) setRoster(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (active) setRoster([]); });
    return () => { active = false; opRef.current += 1; busyRef.current = false; mountedRef.current = false; };
  }, [sessionId]);
  if (!sessionId || !roster?.length) return null;
  const chosen = roster.find(e => e.presetId === selected);
  const employeeSelected = typeof selected === 'string' && selected.startsWith('crew-employee-');
  const editable = !busy && phase === 'plain' && !locked;
  const readRoster = async () => {
    const response = await fetchWithTimeout(`${CREW_API_BASE}/employee-sessions`, { credentials: 'same-origin', cache: 'no-store' }, 6000);
    if (!response.ok) throw new Error('无法刷新员工列表，请稍后重试');
    const body = await response.json();
    if (!body || body.ok !== true || !Array.isArray(body.employees)) throw new Error('员工列表响应无效');
    return body.employees;
  };
  const pick = async preset => {
    if (busyRef.current || phase !== 'plain' || locked || preset === selected) return;
    const op = ++opRef.current;
    const sid = sessionId;
    const stillHere = () => mountedRef.current && op === opRef.current && sessionRef.current === sid;
    busyRef.current = true;
    setBusy(true); setError('');
    try {
      if (!preset) {
        const result = await ctx.remote.agentPresets.list();
        if (!result.ok) throw new Error(result.error?.message || '无法读取普通对话模式');
        const ordinary = result.value.presets.filter(p => !p.broken && !p.id.startsWith('crew-employee-'));
        preset = (ordinary.find(p => p.isDefault) || ordinary.find(p => p.id === 'standard') || ordinary[0])?.id;
        if (!preset) throw new Error('找不到可用的普通对话模式');
      } else {
        // Refresh the Host roster/cache first: profile edits must apply to this
        // new session, and a deleted employee must not remain selectable.
        const fresh = await readRoster();
        if (!stillHere()) return;
        setRoster(fresh);
        if (!fresh.some(e => e.presetId === preset)) throw new Error('所选 AI 员工已不存在，请重新选择');
      }
      if (!stillHere()) return;
      // Select on the SAME native blank Session. The Host commits the preset
      // before the first turn; existing text, quotes and attachments stay in
      // place and the native preset lock continues to own later turns.
      const result = await ctx.remote.agentPresets.select(sid, preset);
      if (!result.ok) {
        const details = result.error?.details;
        throw new Error((details && typeof details.reason === 'string' && details.reason) || result.error?.message || '无法选择员工');
      }
    } catch (e) {
      if (stillHere()) setError(e?.message || '无法选择员工');
    } finally {
      if (op === opRef.current) {
        busyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    }
  };
  return h('div', { role: 'group', 'aria-label': '选择 AI 员工', className: 'crew-employee-picker', style: { display: 'flex', alignItems: 'center', gap: 6, color: 'var(--dsw-alias-label-primary)', minWidth: 0, maxWidth: '100%' } },
    h('span', { style: { fontSize: 12 } }, busy ? '正在切换…' : 'AI员工'),
    h('div', { className: 'crew-employee-picker-list', style: { display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, maxWidth: 'min(56vw, 480px)', overflowX: 'auto', overflowY: 'hidden', padding: '2px' } },
      ...roster.map(e => {
        const active = selected === e.presetId;
        return h('button', {
          type: 'button', key: e.presetId, 'aria-label': `与${e.name}对话`, 'aria-pressed': active,
          title: `${e.name}${e.title ? ` · ${e.title}` : ''}${active ? ' · 已选择' : ''}`, disabled: !editable, onClick: () => void pick(e.presetId),
          style: { display: 'inline-flex', alignItems: 'center', gap: 5, borderRadius: 16, padding: '1px 6px 1px 1px', cursor: editable ? 'pointer' : 'default',
            flex: 'none', opacity: editable ? 1 : 0.68, color: 'inherit', background: 'var(--dsw-alias-bg-layer-1)',
            border: `1px solid ${active ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-border-l1)'}` },
        }, e.avatar
          ? h('img', { src: e.avatar, alt: '', width: 24, height: 24, style: { borderRadius: '50%', objectFit: 'cover', boxShadow: active ? `0 0 0 2px var(--dsw-alias-state-success-primary)` : 'none' } })
          : h('span', { 'aria-hidden': true, style: { width: 24, height: 24, lineHeight: '24px', textAlign: 'center', borderRadius: '50%', background: 'var(--dsw-alias-bg-layer-2)', boxShadow: active ? `0 0 0 2px var(--dsw-alias-state-success-primary)` : 'none' } }, Array.from(e.name || '?')[0]), e.name);
      }),
    ),
    employeeSelected ? h('button', {
      type: 'button', disabled: !editable, onClick: () => void pick(null),
      title: '清除员工选择，继续使用普通 DSH 对话', 'aria-label': '清除员工选择，切换到普通对话',
      style: { fontSize: 12, padding: '2px 8px', borderRadius: 12, cursor: editable ? 'pointer' : 'default', color: 'inherit',
        opacity: editable ? 1 : 0.68, background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l1)' },
    }, '普通对话') : null,
    employeeSelected && !chosen ? h('span', { role: 'status', style: { fontSize: 12 } }, '所选员工已不在员工库') : null,
    error ? h('span', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary)' } }, error) : null,
  );
}

module.exports = {
  inject: ['slots', 'layout', 'uiWorkspace', 'accountUi', 'remote', 'remote:agentPresets'],
  apply(ctx) {
    ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'crew' }, CrewPanel));
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'crew', order: 15, label: 'AI团队' }, CrewSidebarIcon));
    ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({ name: 'conversation.hero.options', id: 'dsh-crew.employee-picker', order: 20 }, props => h(CrewEmployeePicker, { ...props, ctx })));
    ctx.slots.inject('conversation.view', () => ctx.slots.register({
      name: 'conversation.view', id: 'dsh-crew.project', order: 50, label: () => '项目',
    }, props => h(CrewConversationProjectView, props)));
    try {
      setCrewUiContext(ctx);
      const disposeSidebar = initCrewSidebar(ctx);
      if (typeof ctx.effect === 'function') ctx.effect(() => disposeSidebar, 'dsh-crew: sidebar project chats');
      else window.addEventListener('beforeunload', disposeSidebar, { once: true });
    } catch (e) {
      try { console.warn('[dsh-crew] sidebar project chats init failed', e); } catch (e2) { /* ignore */ }
    }
  },
};
