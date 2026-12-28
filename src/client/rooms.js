// ── Rooms view: room list + chat + task/member/settings panel ──────────────
function RoomsView({ state, notify, onSelectRoom, onCreateRoom, onSendMessage, onSaveTask, onDeleteTask, onSaveRoom, projects = DEMO_PROJECTS, onCancelRoom, canCancel = false, onOpenTrace, pendingRequests = [], onAnswerHitl, executionMode = 'demo', scriptedReplies = false, composeRequest = null, onComposeConsumed = null, onFeedback, onBranchRoom, onRescueEmployee }) {
  const { rooms, employees, messages, tasks, activeRoomId } = state;
  // R03: Host mode passes [] when /projects is unavailable/not ready; never
  // substitute static demo paths for real room bindings.
  const projectOptions = Array.isArray(projects) ? projects : [];
  const [tab, setTab] = useState('tasks');
  const [sideCollapsed, setSideCollapsed] = useState(false);
  const [taskModal, setTaskModal] = useState(null); // { task: object|null, roomId }
  const [newRoomOpen, setNewRoomOpen] = useState(false);
  const [newRoomProjectPath, setNewRoomProjectPath] = useState('');
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  useEffect(() => {
    if (composeRequest && composeRequest.path) {
      setNewRoomProjectPath(composeRequest.path);
      setNewRoomOpen(true);
      // One-shot request: clear it after opening so remounting the rooms view
      // (for example after clicking a sidebar room) never replays the dialog.
      if (typeof onComposeConsumed === 'function') onComposeConsumed();
    }
  }, [composeRequest && composeRequest.seq]);
  const room = rooms.find(r => r.id === activeRoomId) || null;
  const roomTasks = room ? tasks.filter(t => t.roomId === room.id) : [];
  useEffect(() => { setAddMemberOpen(false); }, [room && room.id]);

  const openNewTask = () => {
    if (!room) return;
    setTaskModal({ task: null, roomId: room.id });
  };
  const openEditTask = task => setTaskModal({ task, roomId: task.roomId });
const submitTask = async (draft, explicitTaskId) => {
  if (!taskModal) return false;
  const targetTaskId = explicitTaskId !== undefined && explicitTaskId !== null ? explicitTaskId : (taskModal.task ? taskModal.task.id : null);
  try { return await onSaveTask(taskModal.roomId, draft, targetTaskId); } catch (e) { return false; }
  };
  const removeTask = id => {
    onDeleteTask(id);
    setTaskModal(null);
  };
  const removeRoomMember = async emp => {
    if (!room || !emp) return;
    if (room.members.length <= 1) { notify('群聊至少需要保留一位成员', 'error'); return; }
    try {
      const ok = await onSaveRoom(room.id, { members: room.members.filter(m => m.employeeId !== emp.id).map(m => ({ employeeId: m.employeeId, role: m.role || '' })) });
      if (ok !== false) notify(`已将「${emp.name}」移出群聊`, 'success');
    } catch (e) { /* App already notified */ }
  };

  const modalRoom = taskModal ? rooms.find(r => r.id === taskModal.roomId) : null;

  return h('div', { className: 'crew-view' },
    h('div', { className: 'crew-workspace' },
      room ? h(MemberRail, { room, employees, messages, onOpenAdd: () => setAddMemberOpen(true), onRemoveMember: removeRoomMember, onRescueEmployee: emp => onRescueEmployee && onRescueEmployee(room.id, emp) }) : null,
      room
        ? h(ChatRoom, {
          key: room.id, room, employees, messages: messages.filter(m => m.roomId === room.id),
          onSend: onSendMessage, onNewTask: openNewTask, onEditTask: openEditTask,
    onCancel: onCancelRoom, canCancel, onOpenTrace, executionMode, scriptedReplies,
          pendingRequests: (pendingRequests || []).filter(p => p.roomId === room.id), onAnswerHitl,
          sideCollapsed, onToggleSide: () => setSideCollapsed(v => !v),
          onOpenSettings: () => { setSideCollapsed(false); setTab('settings'); },
          onFeedback, onBranch: onBranchRoom,
        })
        : h('main', { className: 'crew-chat-main' },
        h(EmptyState, { icon: 'chat', title: '还没有选择群聊' }, '从左侧「团队项目」选择一个群聊，或点击团队项目右侧的 + 新建团队项目。'),
        ),
      room && !sideCollapsed
        ? h(RoomSidePanel, {
          // Distinct from ChatRoom's key: both are siblings in this children list,
          // and duplicate sibling keys make React keep the previous ChatRoom DOM.
          key: 'info-' + room.id, tab, setTab, room, employees, tasks: roomTasks, messages, projects: projectOptions,
          onEditTask: openEditTask, onNewTask: openNewTask, onSaveRoom, notify,
        })
        : null,
    ),
    addMemberOpen && room ? h(AddMembersModal, {
      key: 'add-members-' + room.id, room, employees, onClose: () => setAddMemberOpen(false), onSaveRoom, notify,
    }) : null,
    newRoomOpen ? h(NewRoomModal, {
    employees, projects: projectOptions, initialProjectPath: newRoomProjectPath, onClose: () => setNewRoomOpen(false),
      onCreate: draft => { onCreateRoom(draft); setNewRoomOpen(false); },
      notify,
    }) : null,
    taskModal && modalRoom ? h(TaskEditorModal, {
      key: taskModal.task ? taskModal.task.id : 'new-task',
      room: modalRoom, employees, messages, task: taskModal.task,
      onClose: () => setTaskModal(null), onSave: submitTask, onDelete: removeTask,
    }) : null,
  );
}

function MemberRail({ room, employees, messages, onOpenAdd, onRemoveMember, onRescueEmployee }) {
  const rows = room.members.map(m => ({ member: m, emp: employees.find(e => e.id === m.employeeId) })).filter(x => x.emp);
  const typingIds = new Set(messages.filter(m => m.type === 'status' && m.senderId).map(m => m.senderId));
  return h('aside', { className: 'crew-member-rail', 'aria-label': `群聊成员（${rows.length + 1}）` },
    h('div', { className: 'crew-member-rail-scroll' },
      h('button', { type: 'button', className: 'crew-member-avatar current-user', title: `${DSH_USER_PROFILE.name || '你'}（DSH 登录账号）`, 'aria-label': `我：${DSH_USER_PROFILE.name || '你'}（DSH 登录账号）`, onClick: () => {} },
        h(Avatar, { you: true, size: 32 }),
        h('span', { className: 'crew-member-presence', title: '当前账号' }),
      ),
      rows.length ? h('span', { className: 'crew-member-rail-divider', 'aria-hidden': true }) : null,
      rows.map(({ member, emp }) => {
        const ok = modelAvailable(emp);
        const typing = typingIds.has(emp.id);
        return h('div', { key: emp.id, className: 'crew-member-rail-item' },
          h('button', {
            type: 'button', className: 'crew-member-avatar' + (typing ? ' typing' : '') + (ok ? '' : ' offline'),
            title: `${emp.name} · ${member.role || emp.title}${typing ? ' · 回复中' : ''}${ok ? '' : ' · 模型不可用'}`,
            'aria-label': `${emp.name}${typing ? '（回复中）' : ''}${ok ? '' : '（模型不可用）'}`,
            'aria-busy': typing ? 'true' : 'false', onClick: () => {},
          }, h(Avatar, { emp, size: 32, dim: !ok }), ok && !typing ? h('span', { className: 'crew-member-presence', title: '模型可用' }) : null),
          room.members.length > 1 ? h('button', {
            type: 'button', className: 'crew-member-remove', title: `将「${emp.name}」移出群聊`, 'aria-label': `将「${emp.name}」移出群聊`,
            onClick: event => { event.preventDefault(); event.stopPropagation(); onRemoveMember(emp); },
          }, h(Icon, { name: 'x', size: 10 })) : null,
          h('button', {
            type: 'button', className: 'crew-member-rescue', title: `换新「${emp.name}」的 DSH 会话（上下文救援；旧会话日志保留）`, 'aria-label': `换新「${emp.name}」的会话`,
            onClick: event => { event.preventDefault(); event.stopPropagation(); if (onRescueEmployee) onRescueEmployee(emp); },
          }, h(Icon, { name: 'rotate', size: 10 })),
        );
      }),
    ),
    h('button', { type: 'button', className: 'crew-member-add-btn', 'aria-label': '添加群聊成员', title: '添加群聊成员', onClick: onOpenAdd }, h(Icon, { name: 'plus', size: 17 })),
  );
}

function MessageRow({ msg, employees, onOpenTrace, mode = 'standard', onQuote, onFeedback, onBranch }) {
  if (msg.type === 'system' || msg.type === 'receipt') {
    const receipt = msg.type === 'receipt';
    return h('div', { className: 'crew-event' + (receipt ? ' tone-brand' : (msg.tone === 'danger' ? ' tone-danger' : '')) },
      h(Icon, { name: receipt ? 'eye' : 'clock', size: 12 }),
      h('span', null, msg.content),
    );
  }
  const isUser = msg.type === 'user';
  const emp = isUser ? null : employees.find(e => e.id === msg.senderId);
  const off = !isUser && emp ? !modelAvailable(emp) : false;
  const userName = DSH_USER_PROFILE.name || '你';
  const thinking = !isUser && mode !== 'concise' && msg.trace && typeof msg.trace.reasoning === 'string' ? msg.trace.reasoning.trim() : '';
  return h('div', { className: 'crew-msg' + (isUser ? ' crew-msg-user' : '') },
    h('div', { className: 'crew-msg-body' },
      h('div', { className: 'crew-msg-meta' },
        h('span', { className: 'crew-msg-avatar' }, isUser ? h(Avatar, { you: true, size: 24 }) : h(Avatar, { emp: emp || { name: '?' }, size: 24, dim: off, title: emp ? emp.name : '' })),
        h('span', { className: 'crew-msg-name', title: isUser && DSH_USER_PROFILE.name ? `${DSH_USER_PROFILE.name}（DSH 登录账号）` : undefined }, isUser ? userName : (emp ? emp.name : '未知成员')),
        !isUser && emp ? h('span', { className: 'crew-msg-role' }, emp.title) : null,
        msg.demo ? h('span', { className: 'crew-msg-demo', title: '脚本化演示回复，未调用真实模型' }, '演示回复') : null,
        !isUser && msg.sessionId ? h('a', {
          className: 'crew-msg-role crew-msg-trace-link', href: '#dsh-crew-session', title: `打开这个员工在 DSH 中的真实会话轨迹（Session：${msg.sessionId}）`,
          onClick: e => { e.preventDefault(); if (onOpenTrace) onOpenTrace(msg.sessionId); },
        }, 'DSH 会话') : null,
        !isUser && msg.trace && Array.isArray(msg.trace.tools) && msg.trace.tools.length > 0
          ? h('span', { className: 'crew-msg-role', title: msg.trace.tools.map(t => `${t.name} ${t.argsPreview || ''}`).join('\n') }, `工具 ×${msg.trace.tools.length}`)
          : null,
        h('span', { className: 'crew-msg-time' }, formatTime(msg.time)),
      ),
      thinking ? h('details', { className: 'crew-msg-thinking', 'data-crew-thinking': 'collapsed' },
        h('summary', { className: 'crew-msg-thinking-summary' }, h(Icon, { name: 'clock', size: 11 }), '思考过程'),
        h('pre', { className: 'crew-msg-thinking-text' }, thinking),
      ) : null,
      h('div', { className: 'crew-bubble' }, h(RichText, { text: msg.content })),
      h('div', { className: 'crew-msg-actions' },
        h('button', { type: 'button', className: 'crew-msg-action', title: '引用这条消息继续对话', onClick: () => onQuote && onQuote(msg) }, '引用'),
        h('button', { type: 'button', className: 'crew-msg-action' + (msg.feedback === 'up' ? ' active' : ''), 'aria-pressed': msg.feedback === 'up', title: '点赞', onClick: () => onFeedback && onFeedback(msg, msg.feedback === 'up' ? null : 'up') }, msg.feedback === 'up' ? '已赞' : '点赞'),
        h('button', { type: 'button', className: 'crew-msg-action warn' + (msg.feedback === 'down' ? ' active' : ''), 'aria-pressed': msg.feedback === 'down', title: '标记这条回答有问题', onClick: () => onFeedback && onFeedback(msg, msg.feedback === 'down' ? null : 'down') }, msg.feedback === 'down' ? '已标记问题' : '有问题'),
        h('button', { type: 'button', className: 'crew-msg-action', title: '以这条消息及之前的记录新建分支群聊', onClick: () => onBranch && onBranch(msg) }, '分支'),
      ),
    ),
  );
}

function StatusRow({ msg, mode }) {
  const log = Array.isArray(msg.liveLog)
    ? msg.liveLog.filter(entry => entry && ['reasoning', 'text', 'tool', 'note'].includes(entry.kind))
    : [];
  const logRef = useRef(null);
  const logSig = log.map(entry => `${entry.kind}:${entry.done ? 1 : 0}:${entry.text ? entry.text.length : 0}:${entry.name || ''}:${entry.detail || ''}:${entry.error ? 1 : 0}`).join('|');
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logSig, mode]);
  if (msg.statusKind === 'approval') {
    return h('div', { className: 'crew-status' }, h(Icon, { name: 'shield', size: 13 }),
      h('span', null, '等待审批（演示）：', h('strong', null, msg.approvalText || '写入项目文件')));
  }
  const runningTool = [...log].reverse().find(entry => entry.kind === 'tool' && !entry.done);
  const latest = log.length ? log[log.length - 1] : null;
  if (mode === 'detailed' && log.length) {
    const title = runningTool
      ? `正在调用工具 ${runningTool.name || 'tool'}…`
      : latest && latest.kind === 'text' ? '正在生成回复…' : '正在思考…';
    return h('div', { className: 'crew-status crew-status-live' },
      h('div', { className: 'crew-status-live-head' }, h('span', { className: 'crew-spinner' }), h('span', null, title)),
      h('div', {
        className: 'crew-live-log', ref: logRef, role: 'log', 'aria-label': '员工思考与执行日志',
        'aria-live': 'polite', tabIndex: 0,
      },
        log.map((entry, index) => {
          if (entry.kind === 'reasoning') {
            return h('div', { key: index, className: 'crew-live-log-item reasoning' },
              h('span', { className: 'crew-live-log-label' }, '思考'),
              h('div', { className: 'crew-live-log-text' }, entry.text || ''));
          }
          if (entry.kind === 'text') {
            return h('div', { key: index, className: 'crew-live-log-item text' },
              h('span', { className: 'crew-live-log-label' }, '回复'),
              h('div', { className: 'crew-live-log-text' }, entry.text || ''));
          }
          if (entry.kind === 'tool') {
            return h('div', {
              key: index,
              className: 'crew-live-log-item tool' + (entry.done ? ' done' : '') + (entry.error ? ' error' : ''),
            },
              h('span', { className: 'crew-live-log-label' }, '工具'),
              h(Icon, { name: entry.done ? 'check' : 'tool', size: 12 }),
              h('code', null, entry.name || 'tool'),
              entry.detail ? h('span', { className: 'crew-live-log-detail' }, entry.detail) : null,
              h('span', { className: 'crew-live-log-state' }, entry.error ? '失败' : entry.done ? '已完成' : '调用中'));
          }
          return h('div', { key: index, className: 'crew-live-log-item note' },
            h('div', { className: 'crew-live-log-text' }, entry.text || ''));
        }),
      ),
    );
  }
  let icon = h('span', { className: 'crew-spinner' });
  let body = null;
  if (msg.statusKind === 'tool') {
    body = mode === 'detailed'
      ? h('span', null, '正在调用工具 ', h('code', null, msg.toolName || 'tool'), msg.toolDetail ? h('span', null, ' · ', h('code', null, msg.toolDetail)) : null, '…')
      : h('span', null, '正在调用工具…');
  } else {
    body = h('span', null, '正在阅读房间上下文并思考…');
  }
  return h('div', { className: 'crew-status' }, icon, body);
}

function HitlCard({ request, onAnswer }) {
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick(n => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const remaining = request.expiresAt ? Math.max(0, Math.ceil((request.expiresAt - Date.now()) / 1000)) : null;
  const timeoutText = request.expiresAt ? (remaining > 0 ? `剩余 ${remaining} 秒` : '即将超时') : '一直等待';
  const answer = async payload => {
    if (busy) return;
    setBusy(true);
    try { await onAnswer(request.id, payload); } catch (e) { /* App already notified */ } finally { setBusy(false); }
  };
  if (request.kind === 'approval') {
    return h('div', { className: 'crew-hitl-card', 'data-hitl-kind': 'approval' },
      h('div', { className: 'crew-hitl-head' },
        h(Icon, { name: 'shield', size: 14 }),
        h('strong', null, `${request.employeeName} 请求权限`),
        h('span', { className: 'crew-hitl-timeout' }, timeoutText),
      ),
      h('div', { className: 'crew-hitl-body' },
        h('div', { className: 'crew-hitl-tool' }, h(Icon, { name: 'tool', size: 12 }), h('code', null, request.toolName || 'tool')),
        h('div', { className: 'crew-hitl-question' }, request.reason || '该操作需要你的确认。'),
        h('div', { className: 'crew-helper' }, '沿用当前 DSH 权限预设（approval = ask）；仅本次允许，不会记住“总是允许”。不回答超时按拒绝处理（fail-closed）。'),
      ),
      h('div', { className: 'crew-hitl-actions' },
        h('button', { type: 'button', className: 'crew-btn crew-btn-sm', disabled: busy, onClick: () => answer({ decision: 'reject' }), 'aria-label': '拒绝权限请求' }, '拒绝'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-primary', disabled: busy, onClick: () => answer({ decision: 'allow' }), 'aria-label': '允许一次权限请求' }, '允许一次'),
      ),
    );
  }
  const questions = request.questions || [];
  const toggleOption = (q, label) => setDrafts(prev => {
    const cur = prev[q.id] || { selected: [], custom: '' };
    let selected;
    if (q.multiSelect) selected = cur.selected.includes(label) ? cur.selected.filter(x => x !== label) : [...cur.selected, label];
    else selected = cur.selected[0] === label ? [] : [label];
    return { ...prev, [q.id]: { ...cur, selected } };
  });
  const setCustom = (qid, custom) => setDrafts(prev => ({ ...prev, [qid]: { ...(prev[qid] || { selected: [] }), custom } }));
  const submitQuestion = async skip => {
    if (busy) return;
    const answers = questions.map(q => {
      if (skip) return { id: q.id, selected: [] };
      const d = drafts[q.id] || { selected: [], custom: '' };
      const custom = String(d.custom || '').trim();
      return custom ? { id: q.id, selected: d.selected || [], custom } : { id: q.id, selected: d.selected || [] };
    });
    await answer({ answers });
  };
  return h('div', { className: 'crew-hitl-card', 'data-hitl-kind': 'question' },
    h('div', { className: 'crew-hitl-head' },
      h(Icon, { name: 'chat', size: 14 }),
      h('strong', null, `${request.employeeName} 向你提问`),
      h('span', { className: 'crew-hitl-timeout' }, timeoutText),
    ),
    h('div', { className: 'crew-hitl-body' },
      questions.map((q, idx) => {
        const d = drafts[q.id] || { selected: [], custom: '' };
        return h('div', { key: q.id, className: 'crew-hitl-q' },
          h('div', { className: 'crew-hitl-question' }, q.header ? h('span', { className: 'crew-hitl-qheader' }, `${q.header} · `) : null, q.question),
          q.detail ? h('div', { className: 'crew-helper', style: { whiteSpace: 'pre-wrap' } }, q.detail) : null,
          (q.options || []).length > 0
            ? h('div', { className: 'crew-hitl-options' },
              q.options.map(o => {
                const on = (d.selected || []).includes(o.label);
                return h('button', {
                  key: o.label, type: 'button', className: 'crew-hitl-option' + (on ? ' active' : ''),
                  'aria-label': `${q.id}: ${o.label}`, 'aria-pressed': on ? 'true' : 'false',
                  onClick: () => toggleOption(q, o.label), title: o.description || '',
                }, h(Icon, { name: on ? 'check' : 'plus', size: 11 }), h('span', null, o.label), o.description ? h('small', null, o.description) : null);
              }),
            )
            : null,
          h('input', {
            className: 'crew-input', style: { marginTop: 6, height: 32, fontSize: '12px' },
            value: d.custom || '', placeholder: '其他 / 补充回答（可选）', 'aria-label': `回答 ${q.id}`,
            onChange: e => setCustom(q.id, e.target.value),
          }),
        );
      }),
    ),
    h('div', { className: 'crew-hitl-actions' },
      h('button', { type: 'button', className: 'crew-btn crew-btn-sm', disabled: busy, onClick: () => submitQuestion(true) }, '跳过全部'),
      h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-primary', disabled: busy, onClick: () => submitQuestion(false) }, '提交回答'),
    ),
  );
}

function mentionTokenAt(value, caret) {
  const text = String(value == null ? '' : value);
  const pos = Number.isInteger(caret) && caret >= 0 && caret <= text.length ? caret : text.length;
  const before = text.slice(0, pos);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  const query = before.slice(at + 1);
  if (/[\s@]/.test(query)) return null;
  return { start: at, end: pos, query };
}

function buildMentionCandidates(memberEmps, query) {
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  if (!q || 'all'.includes(q)) out.push({ key: 'all', name: 'all', label: '@all', desc: '唤起所有可用成员' });
  for (const emp of memberEmps) {
    if (!emp || !modelStatus(emp.model).ok) continue;
    const haystack = `${emp.name || ''} ${emp.id || ''} ${emp.title || ''}`.toLowerCase();
    if (q && !haystack.includes(q)) continue;
    out.push({ key: emp.id, name: emp.name, label: `@${emp.name}`, desc: [emp.id, emp.title].filter(Boolean).join(' · ') });
  }
  return out;
}

function ChatRoom({ room, employees, messages, onSend, onNewTask, onEditTask, onCancel, canCancel = false, onOpenTrace, pendingRequests = [], onAnswerHitl, executionMode = 'demo', scriptedReplies = false, sideCollapsed = false, onToggleSide, onOpenSettings, onFeedback, onBranch }) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [mentionMenu, setMentionMenu] = useState(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const listRef = useRef(null);
  const taRef = useRef(null);
  const stickRef = useRef(true);
  const [replyTarget, setReplyTarget] = useState(null);
  const mode = displayModeOf(room);
  const rank = MODE_RANK[mode];
  // Status rows stay in the ordered log; the room's display mode decides which
  // minimum rank is rendered (concise = 0 hides all statuses).
  const visible = messages.filter(m => (m.minRank || 0) <= rank);
  const pending = messages.filter(m => m.type === 'status');
  const tick = messages.map(m => `${m.id}:${m.type}:${m.statusKind || ''}:${(m.content || '').length}:${m.liveLog ? JSON.stringify(m.liveLog).length : 0}`).join('|');

  useEffect(() => {
    stickRef.current = true;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [room.id]);
  useEffect(() => {
    // Only follow streaming updates when the reader is already at the bottom.
    // If the user scrolled up to read earlier messages, keep their position.
    if (!stickRef.current) return;
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tick, mode]);

  const memberEmps = room.members.map(m => employees.find(e => e.id === m.employeeId)).filter(Boolean);
  const mentionItems = mentionMenu ? buildMentionCandidates(memberEmps, mentionMenu.query) : [];
  const pendingNames = [];
  for (const m of pending) {
    const emp = employees.find(e => e.id === m.senderId);
    if (emp && !pendingNames.includes(emp.name)) pendingNames.push(emp.name);
  }

  const appendMention = name => {
    setDraft(d => {
      const sep = d && !/\s$/.test(d) ? ' ' : '';
      return `${d}${sep}@${name} `;
    });
    setMentionMenu(null);
    if (taRef.current) taRef.current.focus();
  };
  const chooseMention = item => {
    if (!item || !mentionMenu) return;
    const token = mentionMenu;
    setDraft(d => `${d.slice(0, token.start)}@${item.name} ${d.slice(token.end)}`);
    setMentionMenu(null);
    setMentionIndex(0);
    const caret = token.start + item.name.length + 2;
    setTimeout(() => {
      const ta = taRef.current;
      if (!ta) return;
      ta.focus();
      try { ta.setSelectionRange(caret, caret); } catch (e) { /* ignore */ }
    }, 0);
  };
  const submit = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    const wasSticking = stickRef.current;
    stickRef.current = true;
    const quotedText = replyTarget
      ? `> 引用 ${replyTarget.name}（${formatTime(replyTarget.time)}）：${String(replyTarget.content || '').replace(/\s+/g, ' ').slice(0, 500)}\n\n`
      : '';
    setSending(true);
    let ok = false;
    try { const res = await onSend(room.id, quotedText + text); ok = res !== false; } catch (e) { ok = false; } finally { setSending(false); }
    if (!ok) {
      // R24: failed/timed-out send keeps the original draft intact and must not
      // silently re-enable auto-follow while the reader stays scrolled up.
      stickRef.current = wasSticking;
      return;
    }
    // Clear only the version that was actually submitted; typing during the
    // request is preserved.
    setDraft(d => (d.trim() === text ? '' : d));
    setMentionMenu(null);
    setReplyTarget(null);
    if (taRef.current) { if (taRef.current.style) taRef.current.style.height = 'auto'; taRef.current.focus(); }
  };
  const resize = el => {
    if (!el || !el.style) return;
    el.style.height = 'auto';
    el.style.height = Math.min(132, el.scrollHeight) + 'px';
  };
  const onInput = e => {
    setDraft(e.target.value);
    const token = mentionTokenAt(e.target.value, e.target.selectionStart == null ? e.target.value.length : e.target.selectionStart);
    setMentionMenu(token);
    setMentionIndex(0);
    resize(e.target);
  };
  const onKeyDown = e => {
    if (mentionMenu) {
      if (e.key === 'ArrowDown' && mentionItems.length) {
        e.preventDefault();
        setMentionIndex(i => (i + 1) % mentionItems.length);
        return;
      }
      if (e.key === 'ArrowUp' && mentionItems.length) {
        e.preventDefault();
        setMentionIndex(i => (i - 1 + mentionItems.length) % mentionItems.length);
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && mentionItems.length) {
        e.preventDefault();
        chooseMention(mentionItems[mentionIndex] || mentionItems[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionMenu(null);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (sending) return;
      submit();
    }
  };

  return h('main', { className: 'crew-chat-main' },
    h('div', { className: 'crew-chat-head' },
      h('div', { className: 'crew-chat-head-main' },
        h('div', { className: 'crew-chat-title-row' },
          h('span', { className: 'crew-chat-title' }, room.name),
          h(Chip, { tone: 'brand' }, `${MODE_NAME[mode]}模式`),
          autoHandoffOf(room) ? h(Chip, { outline: true, title: `AI 互相 @ 自动接棒已开启：人工消息之后，AI 之间最多自动接棒 ${handoffLimitOf(room)} 次；一次 @ 多位同事算 1 次` }, `自动接棒 · ${handoffLimitOf(room)} 次`) : null,
        ),
        h('div', { className: 'crew-chat-topic', title: room.topic }, room.topic || '（未填写主题）'),
        h('div', { className: 'crew-chat-head-meta' },
          h('span', { className: 'crew-workspace-chip', title: '当前群聊绑定的项目工作区' }, h(Icon, { name: 'folder', size: 11 }), room.workspacePath || '未绑定工作区'),
          h('span', { className: 'crew-workspace-chip', title: '项目知识保存在工作区的 .project/ 目录' }, '.project/'),
        ),
      ),
    h('div', { className: 'crew-chat-head-actions' },
      h('button', {
        type: 'button', className: 'crew-iconbtn',
        title: sideCollapsed ? '展开右侧边栏' : '收起右侧边栏',
        'aria-label': sideCollapsed ? '展开右侧边栏' : '收起右侧边栏', 'aria-expanded': sideCollapsed ? 'false' : 'true',
        onClick: () => onToggleSide && onToggleSide(),
      }, h(Icon, { name: sideCollapsed ? 'chevronLeft' : 'chevronRight', size: 16 })),
      h('button', {
        type: 'button', className: 'crew-iconbtn', title: '群聊设置', 'aria-label': '群聊设置',
        onClick: () => onOpenSettings && onOpenSettings(),
      }, h(Icon, { name: 'settings', size: 16 })),
    ),
    canCancel && pending.length > 0
        ? h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-danger', onClick: () => onCancel && onCancel(room.id), title: '停止当前房间所有员工的本轮工作' }, h(Icon, { name: 'x', size: 12 }), '停止')
        : null,
    ),
    h('div', {
      className: 'crew-messages', ref: listRef,
      // scrolling to the bottom re-enables follow mode; scrolling up disables automatic jumps
      onScroll: e => { const el = e.currentTarget; stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48 },
    },
      visible.length === 0 && pending.length === 0
        ? h(EmptyState, { icon: 'chat', title: '这个群聊还很安静' }, '在下方输入框 @ 员工，开始第一次协作；用 @all 一次唤起所有可用成员。')
        : visible.map(m => {
          if (m.type === 'status') return h(StatusRow, { key: m.id, msg: m, mode });
          const sender = m.type === 'user' ? (DSH_USER_PROFILE.name || '你') : ((employees.find(e => e.id === m.senderId) || {}).name || '同事');
          return h(MessageRow, { key: m.id, msg: m, employees, onOpenTrace, mode,
            onQuote: target => setReplyTarget({ id: target.id, name: sender, content: target.content || '', time: target.time }),
            onFeedback: (target, feedback) => onFeedback && onFeedback(room.id, target, feedback),
            onBranch: target => onBranch && onBranch(room.id, target),
          });
        }),
      mode === 'concise' && pending.length > 0
        ? h('div', { className: 'crew-typing' },
          h('div', { className: 'crew-typing-dots' }, h('i'), h('i'), h('i')),
          h('span', null, `${pendingNames.join('、')} 正在输入…`),
        )
        : null,
    ),
    pendingRequests.map(p => h(HitlCard, { key: p.id, request: p, onAnswer: onAnswerHitl })),
    h('div', { className: 'crew-composer' },
      replyTarget ? h('div', { className: 'crew-quote-reply' },
        h('span', { className: 'crew-quote-reply-text' }, `引用 ${replyTarget.name}：${String(replyTarget.content || '').replace(/\s+/g, ' ').slice(0, 160)}`),
        h('button', { type: 'button', className: 'crew-msg-action', onClick: () => setReplyTarget(null), 'aria-label': '取消引用' }, '取消'),
      ) : null,
      h('div', { className: 'crew-mention-bar' },
        h('span', null, '点名：'),
      memberEmps.map((emp, idx) => {
        const ok = modelStatus(emp.model).ok;
        const fault = CREW_RUNTIME_FAULTS[emp.id];
        return h('button', {
          key: emp.id, type: 'button', className: 'crew-mention-chip' + (ok ? '' : ' off'),
          style: { '--chip-color': MACARON_ACCENTS[idx % MACARON_ACCENTS.length] },
            disabled: !ok, title: ok ? (fault ? `@${emp.name} 重试（上次调用故障：${fault.reason}）` : `@${emp.name} 发言`) : `@${emp.name} · ${modelUnavailableReason(emp)}`,
                onClick: () => { if (ok) appendMention(emp.name); },
          }, `@${emp.name}`);
        }),
        h('button', { type: 'button', className: 'crew-mention-chip', onClick: () => appendMention('all'), title: '@all 唤起所有模型可用的成员' }, '@all'),
      ),
      h('div', { className: 'crew-composer-box' },
        h('textarea', {
          ref: taRef, className: 'crew-composer-textarea', rows: 1, value: draft,
          placeholder: '输入消息，直接输入 @ 点名员工，或 @all 唤起回复…', onChange: onInput, onKeyDown,
          'aria-label': '群聊消息输入框',
        }),
            h('button', { type: 'button', className: 'crew-send', onClick: submit, disabled: !draft.trim() || sending, title: '发送 (Enter)' },
          h(Icon, { name: 'send', size: 15 }),
        ),
      ),
      mentionMenu && mentionItems.length ? h('div', { className: 'crew-mention-menu', role: 'listbox', 'aria-label': '选择要点名的员工' },
        mentionItems.map((item, index) => h('button', {
          key: item.key, type: 'button', role: 'option', 'aria-selected': index === mentionIndex,
          className: 'crew-mention-option' + (index === mentionIndex ? ' active' : ''),
          onMouseDown: e => e.preventDefault(), onClick: () => chooseMention(item),
        }, h('strong', null, item.label), h('small', null, item.desc))),
      ) : null,
      h('div', { className: 'crew-composer-hint' },
        h('span', null, 'Enter 发送 · Shift+Enter 换行'),
            h('span', null, `${MODE_NAME[mode]}模式 · ${canCancel ? '真实员工由 DSH Agent 生成（模型调用）' : executionMode === 'unknown' ? 'Host 执行方式未知：不追加脚本演示回复，也不保证是否调用模型' : (executionMode === 'store-only' && scriptedReplies) ? 'Host 显式脚本演示（不调用模型）' : '演示回复不调用模型'}`),
      ),
    ),
  );
}

function RoomSidePanel({ tab, setTab, room, employees, tasks, messages, onEditTask, onNewTask, onSaveRoom, notify, projects }) {
  const counts = { doing: 0, todo: 0, blocked: 0, done: 0 };
  for (const t of tasks) { if (counts[t.status] != null) counts[t.status] += 1; }
  return h('aside', { className: 'crew-infopanel' },
    h('div', { className: 'crew-infotabs' },
      h('button', { type: 'button', className: 'crew-infotab' + (tab === 'tasks' ? ' active' : ''), onClick: () => setTab('tasks') },
        h(Icon, { name: 'task', size: 13 }), '任务卡', h('span', { style: { opacity: .65 } }, String(tasks.length))),
      h('button', { type: 'button', className: 'crew-infotab' + (tab === 'settings' ? ' active' : ''), onClick: () => setTab('settings') },
        h(Icon, { name: 'settings', size: 13 }), '设置'),
    ),
    h('div', { className: 'crew-infobody' },
      tab === 'tasks'
        ? h(TasksPanel, { room, employees, tasks, messages, onEditTask, onNewTask })
        : h(RoomSettingsPanel, { key: room.id, room, employees, onSaveRoom, notify, projects }),
    ),
  );
}

function TasksPanel({ room, employees, tasks, messages, onEditTask, onNewTask }) {
  const [filter, setFilter] = useState('all');
  const filters = [['all', '全部'], ['doing', '进行中'], ['todo', '待办'], ['blocked', '阻塞'], ['done', '已完成']];
  const filtered = tasks.filter(t => filter === 'all' || t.status === filter).slice().sort((a, b) => {
    const sa = TASK_STATUS_ORDER.indexOf(a.status); const sb = TASK_STATUS_ORDER.indexOf(b.status);
    return sa !== sb ? sa - sb : (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  return h(React.Fragment, null,
    h('div', { className: 'crew-row-between' },
      h('div', { className: 'crew-infosection-title', style: { margin: 0 } }, '任务板'),
      h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: onNewTask, title: '在当前群聊里新建任务卡' },
        h(Icon, { name: 'plus', size: 12 }), '新建任务'),
    ),
    h('div', { className: 'crew-filter-row' },
      filters.map(([id, label]) => {
        const n = id === 'all' ? tasks.length : tasks.filter(t => t.status === id).length;
        return h('button', { key: id, type: 'button', className: 'crew-filter' + (filter === id ? ' active' : ''), onClick: () => setFilter(id) }, `${label} ${n}`);
      }),
    ),
    filtered.length === 0
      ? h(EmptyState, { icon: 'task', title: '这里还没有任务卡' }, '点击「新建任务」分配工作；员工以后可以通过工具创建、认领、更新任务。')
      : filtered.map(t => {
        const st = TASK_STATUSES[t.status] || TASK_STATUSES.todo;
        const pr = PRIORITIES[t.priority] || PRIORITIES.medium;
        const assignee = t.assignee === 'you' ? null : employees.find(e => e.id === t.assignee);
        const off = assignee && t.assignee !== 'you' ? !modelAvailable(assignee) : false;
        const linked = t.messageId ? messages.find(m => m.id === t.messageId) : null;
        return h('button', { key: t.id, type: 'button', className: 'crew-task-card' + (t.status === 'done' ? ' done' : ''), onClick: () => onEditTask(t) },
          h('div', { className: 'crew-task-card-top' },
            h(Chip, { tone: st.tone }, st.label),
            h(Chip, { tone: pr.tone, outline: pr.tone === 'idle' }, pr.short),
            linked ? h(Chip, { tone: 'brand', outline: true, title: '关联了群聊消息：' + linked.content.slice(0, 60) }, '关联消息') : null,
          ),
          h('div', { className: 'crew-task-title' }, t.title),
          t.description ? h('div', { className: 'crew-task-desc' }, String(t.description).replace(/[`*]/g, '')) : null,
          h('div', { className: 'crew-task-foot' },
            h('span', { className: 'crew-task-owner' },
              t.assignee === 'you'
                ? h(Avatar, { you: true, size: 18 })
                : assignee
                  ? h(Avatar, { emp: assignee, size: 18, dim: off })
                  : h('span', { className: 'crew-avatar dim', style: { width: 18, height: 18, minWidth: 18, fontSize: 10 } }, '?'),
              h('span', null, personLabel(t.assignee, employees)),
            ),
            h('span', { style: { fontSize: '10.5px', color: 'var(--dsw-alias-label-secondary)' } }, formatTime(t.updatedAt || t.createdAt)),
          ),
        );
      }),
  );
}

function AddMembersModal({ room, employees, onClose, onSaveRoom, notify }) {
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState('');
  const memberIds = new Set(room.members.map(m => m.employeeId));
  const candidates = employees.filter(e => !memberIds.has(e.id));
  const q = query.trim().toLowerCase();
  const filtered = q ? candidates.filter(e => `${e.name || ''} ${e.title || ''}`.toLowerCase().includes(q)) : candidates;
  const addMember = async emp => {
    if (busyId) return;
    if (!modelAvailable(emp)) { notify(`「${emp.name}」的模型当前不可用，无法邀请`, 'error'); return; }
    setBusyId(emp.id);
    try {
      const next = room.members.map(m => ({ employeeId: m.employeeId, role: m.role || '' }))
        .concat([{ employeeId: emp.id, role: `${emp.title || '成员'} · 群成员` }]);
      const ok = await onSaveRoom(room.id, { members: next });
      if (ok !== false) { notify(`已将「${emp.name}」加入群聊`, 'success'); setQuery(''); }
    } catch (e) { /* App already notified */ } finally { setBusyId(''); }
  };
  return h(Modal, {
    title: '添加群聊成员', subtitle: `从员工库邀请成员加入「${room.name}」。加入后，成员下一次被唤起时即可看到房间上下文。`, onClose, width: 520,
    footer: h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: onClose }, '完成'),
  },
    h('input', {
      className: 'crew-input crew-add-member-search', value: query, onChange: e => setQuery(e.target.value),
      placeholder: '搜索员工姓名或岗位…', 'aria-label': '搜索可添加的群聊成员',
    }),
    filtered.length === 0
      ? h('div', { className: 'crew-add-member-empty' }, candidates.length === 0 ? '所有员工都已在群里了。' : '没有匹配的员工。')
      : h('div', { className: 'crew-add-member-list' }, filtered.map(emp => {
        const off = !modelAvailable(emp);
        return h('div', { key: emp.id, className: 'crew-add-member-row' + (off ? ' off' : '') },
          h(Avatar, { emp, size: 36, dim: off }),
          h('div', { className: 'crew-add-member-main' },
            h('div', { className: 'crew-add-member-name' }, emp.name),
            h('div', { className: 'crew-add-member-role' }, emp.title || '员工'),
            off ? h('div', { className: 'crew-helper' }, modelUnavailableReason(emp)) : null,
          ),
          h('button', {
            type: 'button', className: 'crew-btn crew-btn-sm', disabled: off || Boolean(busyId),
            onClick: () => addMember(emp), title: off ? modelUnavailableReason(emp) : `邀请 ${emp.name} 加入群聊`,
            'aria-label': `添加 ${emp.name} 到群聊`,
          }, h(Icon, { name: 'plus', size: 12 }), busyId === emp.id ? '添加中…' : '添加'),
        );
      })),
    h('div', { className: 'crew-helper' }, '不会自动唤醒成员；需要在对话中 @ 成员姓名或 @all 才会发言。模型不可用的员工暂不能被邀请。'),
  );
}

function RoomSettingsPanel({ room, employees, onSaveRoom, notify, projects = [] }) {
  const projectOptions = Array.isArray(projects) ? projects : [];
  const [draft, setDraft] = useState(() => ({
    name: room.name, topic: room.topic, rules: room.rules || '',
    displayMode: displayModeOf(room),
    autoHandoff: autoHandoffOf(room),
    handoffLimit: handoffLimitOf(room),
    hitlTimeoutSec: Number.isInteger(room.hitlTimeoutSec) && room.hitlTimeoutSec >= 0 && room.hitlTimeoutSec <= 1800 ? room.hitlTimeoutSec : 120,
    permissionPreset: typeof room.permissionPreset === 'string' ? room.permissionPreset : '',
    projectId: (projectOptions.find(p => p.path === room.workspacePath) || {}).id || room.projectId || (projectOptions.find(p => p.id === room.projectId || p.projectId === room.projectId) || {}).id || '',
    workspacePath: room.workspacePath || '',
    summaryEnabled: room.summaryEnabled !== false,
    summaryIntervalRounds: Number.isInteger(room.summaryIntervalRounds) && room.summaryIntervalRounds >= 1 ? room.summaryIntervalRounds : 20,
    summaryModelChoice: room.summaryModel && room.summaryModel.provider && room.summaryModel.model ? `${room.summaryModel.provider}\u001f${room.summaryModel.model}` : '',
    summaryReasoningEffort: room.summaryModel && room.summaryModel.reasoningEffort ? String(room.summaryModel.reasoningEffort) : '',
    sessionTokenPercent: Number.isInteger(room.sessionTokenPercent) && room.sessionTokenPercent >= 10 && room.sessionTokenPercent <= 95 ? room.sessionTokenPercent : 50,
  }));
  const summaryChoices = [];
  for (const group of MODEL_CATALOG) {
    for (const model of group.models || []) summaryChoices.push({ value: `${group.id}\u001f${model.id}`, label: `${group.name || group.id} / ${model.name || model.id}` });
  }
  if (draft.summaryModelChoice && !summaryChoices.some(c => c.value === draft.summaryModelChoice)) summaryChoices.unshift({ value: draft.summaryModelChoice, label: `当前固定模型（${room.summaryModel && room.summaryModel.provider || '?'} / ${room.summaryModel && room.summaryModel.model || '?'}）` });
  const summaryModelInfo = (() => {
    if (!draft.summaryModelChoice) return null;
    const parts = draft.summaryModelChoice.split('\u001f');
    const groupId = parts[0];
    const modelId = parts.slice(1).join('\u001f');
    const group = MODEL_CATALOG.find(g => String(g.id) === groupId);
    return group && Array.isArray(group.models) ? (group.models.find(m => String(m.id) === modelId) || null) : null;
  })();
  const summaryEfforts = summaryModelInfo && summaryModelInfo.reasoning && Array.isArray(summaryModelInfo.reasoning.efforts)
    ? summaryModelInfo.reasoning.efforts.filter(e => e && typeof e.id === 'string' && e.id.trim()).map(e => ({ id: String(e.id), name: String(e.name || e.id) }))
    : [];
  if (draft.summaryReasoningEffort && !summaryEfforts.some(e => e.id === draft.summaryReasoningEffort)) summaryEfforts.unshift({ id: draft.summaryReasoningEffort, name: `${draft.summaryReasoningEffort}（当前模型不支持）` });
  const [projectChanged, setProjectChanged] = useState(false);
  const [pendingPermission, setPendingPermission] = useState(null);
  const [permissionAck, setPermissionAck] = useState(false);
  const set = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  const choosePermission = value => {
    if (value === draft.permissionPreset) return;
    if (permissionRiskCopy(value)) {
      setPermissionAck(false);
      setPendingPermission(value);
      return;
    }
    set('permissionPreset', value);
  };
  const closePermissionConfirm = () => { setPermissionAck(false); setPendingPermission(null); };
  const confirmPermission = () => {
    if (!pendingPermission || !permissionAck) return;
    set('permissionPreset', pendingPermission);
    closePermissionConfirm();
  };
  const chosenProject = projectOptions.find(p => p.id === draft.projectId) || projectOptions.find(p => p.path === draft.workspacePath) || null;
  const changeProject = id => {
    const picked = projectOptions.find(p => p.id === id);
    if (!picked) return;
    setDraft(d => ({ ...d, projectId: picked.id, workspacePath: picked.path }));
    setProjectChanged(true);
  };
  const save = async () => {
    if (!draft.name.trim()) { notify('群聊名称不能为空', 'error'); return; }
    try {
      const patch = {
        name: draft.name.trim(), topic: draft.topic.trim() || '（未填写主题）', rules: draft.rules,
        displayMode: draft.displayMode,
        autoHandoff: draft.autoHandoff !== false, handoffLimit: Number(draft.handoffLimit),
        hitlTimeoutSec: Number(draft.hitlTimeoutSec), permissionPreset: draft.permissionPreset || '',
        summaryEnabled: draft.summaryEnabled !== false,
        summaryIntervalRounds: Number(draft.summaryIntervalRounds),
        summaryModel: draft.summaryModelChoice ? {
          provider: draft.summaryModelChoice.split('\u001f')[0],
          model: draft.summaryModelChoice.split('\u001f').slice(1).join('\u001f'),
          ...(draft.summaryReasoningEffort ? { reasoningEffort: draft.summaryReasoningEffort } : {}),
        } : null,
        sessionTokenPercent: Number(draft.sessionTokenPercent) || 50,
      };
      // R03: only an explicit, successful project-list selection may change a
      // binding; ordinary settings saves never submit a path.
      if (projectChanged) {
        if (!chosenProject || !projectOptions.some(p => p.id === chosenProject.id && p.path === chosenProject.path)) {
          notify('项目列表尚未就绪或不可用，无法切换绑定；其他设置请先直接保存，稍后再切项目', 'error');
          return;
        }
        patch.projectId = chosenProject.projectId || chosenProject.id || '';
        patch.workspacePath = chosenProject.path;
      }
      const ok = await onSaveRoom(room.id, patch);
      if (ok !== false) notify('群设置已保存', 'success');
    } catch (e) { /* Host mode already notified the error */ }
  };
  return h(React.Fragment, null,
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '群聊名称'),
      h('input', { className: 'crew-input', value: draft.name, onChange: e => set('name', e.target.value), placeholder: '例如：产品需求评审小组' }),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '群聊主题'),
      h('input', { className: 'crew-input', value: draft.topic, onChange: e => set('topic', e.target.value), placeholder: '这个小组成立的目的是什么？' }),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '显示档位', h('small', null, '保存后生效')),
      h('div', { className: 'crew-mode-grid' },
        DISPLAY_MODES.map(m => h('button', {
          key: m.id, type: 'button', className: 'crew-mode-option' + (draft.displayMode === m.id ? ' active' : ''),
          onClick: () => set('displayMode', m.id), style: { textAlign: 'left', color: 'inherit' },
        },
          h('span', { className: 'crew-radio' }),
          h('span', null, h('div', { className: 'crew-mode-name' }, m.name), h('div', { className: 'crew-mode-desc' }, m.desc)),
        )),
      ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, 'AI 自动接棒', h('small', null, '人工消息之后 · AI 回复 @同事 自动继续')),
      h('label', { className: 'crew-row', style: { gap: 8, alignItems: 'center', fontSize: '12.5px', cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: draft.autoHandoff !== false, onChange: e => set('autoHandoff', e.target.checked), 'aria-label': '允许 AI 自动接棒' }),
        h('span', null, '允许 AI 员工互相 @ 自动接棒（人工消息后按下方上限计数）'),
      ),
      h('div', { className: 'crew-form-grid' },
        h('div', { className: 'crew-field', style: { marginTop: 0 } },
          h('label', { className: 'crew-field-label' }, '自动接棒上限（次）'),
          h('input', {
            type: 'number', className: 'crew-input', min: 1, max: 12, step: 1,
            value: draft.handoffLimit,
            onChange: e => set('handoffLimit', e.target.value === '' ? '' : Number(e.target.value)),
            'aria-label': '自动接棒上限（次）', title: '人工回复一次后，AI 之间最多自动传递的次数（默认 6，1–12）',
          }),
        ),
        h('div', { className: 'crew-helper', style: { alignSelf: 'end', paddingBottom: 8 } }, `自动接棒上限 ${handoffLimitOf({ handoffLimit: draft.handoffLimit })} 次：人工回复一次后，AI 之间最多互相接棒 ${handoffLimitOf({ handoffLimit: draft.handoffLimit })} 次；一次回复 @ 多位同事只算 1 次。人工消息最初点名的员工不占次数；达到上限会停止并提示。`),
      ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '人工响应等待', h('small', null, 'AI 询问 / 权限请求共用的等待上限')),
      h('div', { className: 'crew-form-grid' },
        h('div', { className: 'crew-field', style: { marginTop: 0 } },
          h('label', { className: 'crew-field-label' }, '超时（秒）'),
          h('input', {
            type: 'number', className: 'crew-input', min: 0, max: 1800, step: 5,
            value: draft.hitlTimeoutSec,
            onChange: e => set('hitlTimeoutSec', e.target.value === '' ? '' : Number(e.target.value)),
            'aria-label': '人工响应超时（秒）',
          }),
        ),
        h('div', { className: 'crew-helper', style: { alignSelf: 'end', paddingBottom: 8 } }, '默认 120 秒；0 表示一直等待。询问超时按“未回答”返回给 AI；权限请求超时按拒绝处理（fail-closed），不会默认授权。'),
      ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '自动总结与员工会话换新', h('small', null, '长群聊上下文管理')),
      h('label', { className: 'crew-row', style: { gap: 8, alignItems: 'center', fontSize: '12.5px', cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: draft.summaryEnabled !== false, onChange: e => set('summaryEnabled', e.target.checked), 'aria-label': '启用群聊自动总结与会话换新' }),
        h('span', null, '启用自动总结：定期把群聊记录整理到项目的 summaries 文件夹，供 AI 恢复上下文'),
      ),
      h('div', { className: 'crew-form-grid' },
        h('div', { className: 'crew-field', style: { marginTop: 0 } },
          h('label', { className: 'crew-field-label' }, '自动总结间隔（轮）'),
          h('input', { type: 'number', className: 'crew-input', min: 1, max: 1000, step: 1, value: draft.summaryIntervalRounds, 'aria-label': '自动总结间隔（轮）', onChange: e => set('summaryIntervalRounds', e.target.value === '' ? '' : Number(e.target.value)) }),
        ),
        h('div', { className: 'crew-helper', style: { alignSelf: 'end', paddingBottom: 8 } }, '一轮 = 1 条人工消息 + 由此产生的全部 AI 回复/自动接棒，直到群聊重新空闲。默认每 20 轮整理一次；定期总结不会立刻打断员工会话。'),
      ),
      h('div', { className: 'crew-field', style: { marginTop: 8 } },
        h('label', { className: 'crew-field-label' }, '群聊总结模型'),
        h('select', { className: 'crew-select', value: draft.summaryModelChoice, 'aria-label': '群聊总结模型', onChange: e => setDraft(d => ({ ...d, summaryModelChoice: e.target.value, summaryReasoningEffort: '' })) },
          h('option', { value: '' }, '跟随 DSH 默认模型（默认）'),
          summaryChoices.map(c => h('option', { key: c.value, value: c.value }, c.label)),
        ),
        draft.summaryModelChoice && (summaryEfforts.length || draft.summaryReasoningEffort)
          ? h('div', { className: 'crew-field', style: { marginTop: 8 } },
            h('label', { className: 'crew-field-label' }, '群聊总结推理强度'),
            h('select', { className: 'crew-select', value: draft.summaryReasoningEffort, 'aria-label': '群聊总结推理强度', onChange: e => set('summaryReasoningEffort', e.target.value) },
              h('option', { value: '' }, '跟随模型默认'),
              summaryEfforts.map(e => h('option', { key: e.id, value: e.id }, e.name)),
            ),
            h('div', { className: 'crew-helper' }, '仅影响固定总结模型的推理强度；模型切换后会恢复为模型默认。保存时会按当前 DSH 模型目录校验该强度。'),
          )
          : null,
        h('div', { className: 'crew-helper' }, '只用于后台生成群聊阶段总结（AI 写、AI 读），不改变任何员工的模型或人设，也不会以员工身份在群里发言。模型不可用时总结失败并提示，不会静默改用其他模型。'),
      ),
      h('div', { className: 'crew-field', style: { marginTop: 8 } },
        h('label', { className: 'crew-field-label' }, '员工会话换新阈值（%）'),
        h('input', { type: 'number', className: 'crew-input', min: 10, max: 95, step: 5, value: draft.sessionTokenPercent, 'aria-label': '员工会话换新阈值（百分比）', onChange: e => set('sessionTokenPercent', e.target.value === '' ? '' : Number(e.target.value)) }),
        h('div', { className: 'crew-helper' }, '按每位员工实际使用模型的上下文窗口计算：阈值 = 模型上下文长度 × 百分比。默认 50%，例如 128K 模型约为 64K tokens；不同模型分别按自己的长度计算，不用手填固定 tokens。单个员工的 DSH 会话估算占用达到阈值后，在群聊空闲时先总结归档，再只换新该员工的新 DSH 会话（旧日志保留）。用户说“新任务/新的任务/开始新阶段”等口径时，会归档当前阶段并为全部员工开启新会话。'),
      ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '权限预设（DSH 原生）', h('small', null, '与 DSH /permission 同一套 preset')),
      h('select', {
        className: 'crew-select', value: draft.permissionPreset || '', 'aria-label': '权限预设（DSH 原生）',
        onChange: e => choosePermission(e.target.value),
      },
        h('option', { value: '' }, `不覆盖（沿用各员工会话的 DSH 预设${PERMISSION_DEFAULT ? ' · 当前默认 ' + permissionPresetLabel(PERMISSION_DEFAULT, PERMISSION_DEFAULT) : ''}）`),
        PERMISSION_CATALOG.map(o => {
          const desc = permissionPresetDescription(o.value, o.description);
          return h('option', { key: o.value, value: o.value }, `${permissionPresetLabel(o.value, o.name)}${desc ? ' — ' + desc : ''}`);
        }),
      ),
      h('div', { className: 'crew-helper' }, '不另起权限体系：沿用 DSH 的权限预设（沙箱模式 + 审批策略 ask/never）。选择「完全权限」时需像原生一样确认风险；点击「保存设置」后，本群员工下一次被唤起时应用到其 DSH Session。'),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '绑定项目工作区'),
      h('select', { className: 'crew-select', value: draft.projectId || '', disabled: !projectOptions.length, onChange: e => changeProject(e.target.value), 'aria-label': '绑定项目工作区' },
        !chosenProject ? h('option', { value: draft.projectId || '' }, `${room.workspacePath || '（未绑定工作区）'} — ${projectOptions.length ? '当前绑定（不在项目列表）' : '项目列表不可用（保留当前绑定）'}`) : null,
        projectOptions.map(p => h('option', { key: p.id, value: p.id }, `${p.name} — ${p.path}`)),
      ),
      h('div', { className: 'crew-helper' }, projectOptions.length
        ? '一个群聊绑定一个项目目录；项目知识只读写该目录下的 .project/。只有主动选择其他项目才会改绑。'
        : '项目列表尚未就绪或不可用：仍可保存群名等设置，当前工作区绑定保持不变；项目恢复后再切换。'),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '群规'),
      h('textarea', { className: 'crew-textarea', rows: 5, value: draft.rules, onChange: e => set('rules', e.target.value), placeholder: '这个小组成立后要遵守的协作规则' }),
    ),
      h('div', { className: 'crew-helper' }, '成员列表与添加/移出成员已移到群聊左侧成员栏；这里只保存群聊本身与项目绑定的设置。'),
    h('button', { type: 'button', className: 'crew-btn crew-btn-primary', style: { width: '100%', marginTop: '2px' }, onClick: save }, h(Icon, { name: 'check', size: 14 }), '保存设置'),
    pendingPermission ? h(Modal, {
      title: (permissionRiskCopy(pendingPermission) || {}).title || '确认权限变更',
      subtitle: '权限预设 · 群聊设置',
      onClose: closePermissionConfirm,
      width: 520,
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'crew-btn', onClick: closePermissionConfirm }, (permissionRiskCopy(pendingPermission) || {}).cancel || '取消'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', disabled: !permissionAck, onClick: confirmPermission }, (permissionRiskCopy(pendingPermission) || {}).confirm || '确认'),
      ),
    },
      h('div', { className: 'crew-helper', style: { fontSize: '13px', lineHeight: 1.7 } }, (permissionRiskCopy(pendingPermission) || {}).description || ''),
      h('label', { className: 'crew-row', style: { gap: 8, alignItems: 'center', fontSize: '13px', cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: permissionAck, onChange: e => setPermissionAck(e.target.checked), 'aria-label': (permissionRiskCopy(pendingPermission) || {}).acknowledge || '我已了解风险' }),
        h('span', null, (permissionRiskCopy(pendingPermission) || {}).acknowledge || '我已了解风险'),
      ),
    ) : null,
  );
}

function NewRoomModal({ employees, onClose, onCreate, notify, projects = [], initialProjectPath = '' }) {
  const projectOptions = Array.isArray(projects) ? projects : [];
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const normalizedInitialPath = String(initialProjectPath || '').replace(/\\/g, '/').toLowerCase();
  const initialProject = projectOptions.find(p => String(p.path || p.workspacePath || '').replace(/\\/g, '/').toLowerCase() === normalizedInitialPath) || projectOptions[0] || null;
  const [projectId, setProjectId] = useState(initialProject ? initialProject.id : '');
  const [rules, setRules] = useState(DEFAULT_ROOM_RULES);
  const [displayMode, setDisplayMode] = useState('standard');
  const [selected, setSelected] = useState({});
  const [roles, setRoles] = useState({});
  const project = projectOptions.find(p => p.id === projectId) || null;
  const toggle = id => setSelected(s => ({ ...s, [id]: !s[id] }));
  const chosen = employees.filter(e => selected[e.id]);
  const submit = () => {
    if (!name.trim()) { notify('请填写群聊名称', 'error'); return; }
    if (chosen.length === 0) { notify('至少拉入一位可用的员工', 'error'); return; }
    if (!project) { notify('项目列表尚未就绪或不可用，暂时不能新建群聊；请稍后重试', 'error'); return; }
    const members = chosen.map(e => ({ employeeId: e.id, role: (roles[e.id] || '').trim() || (e.title + ' · 群成员') }));
    onCreate({
      name: name.trim(), topic: topic.trim() || '（未填写主题）', rules: rules.trim(),
      projectId: project.projectId || project.id || '', workspacePath: project.path, displayMode, members,
    });
  };
  return h(Modal, {
    title: '新建群聊', subtitle: '按任务临时拉起一个小组成员；员工库就是整个公司，没有额外的「团队」对象。',
    onClose, width: 660,
    footer: h(React.Fragment, null,
      h('button', { type: 'button', className: 'crew-btn', onClick: onClose }, '取消'),
      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: submit }, h(Icon, { name: 'plus', size: 14 }), '创建群聊'),
    ),
  },
    h('div', { className: 'crew-form-grid' },
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '群聊名称'),
      h('input', { className: 'crew-input', value: name, onChange: e => setName(e.target.value), placeholder: '例如：产品需求评审小组' }),
      ),
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '群聊主题'),
        h('input', { className: 'crew-input', value: topic, onChange: e => setTopic(e.target.value), placeholder: '这个小组要完成什么？' }),
      ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '绑定项目工作区', h('small', null, '第一版：一个群聊绑定一个项目目录')),
      h('select', { className: 'crew-select', value: projectId, disabled: !projectOptions.length, onChange: e => setProjectId(e.target.value) },
        !project ? h('option', { value: '' }, '项目列表不可用（请稍后重试）') : null,
        projectOptions.map(p => h('option', { key: p.id, value: p.id }, `${p.name} — ${p.path}`)),
      ),
      h('div', { className: 'crew-project-pathline' }, h(Icon, { name: 'folder', size: 12 }), project ? project.path : '无可用项目工作区'),
      h('div', { className: 'crew-helper' }, '项目知识保存在该目录的 .project/ 下；员工换到别的群聊时，只带着自己的技能、记忆和人设，不带该项目知识。'),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '拉入员工并设置群内责任定位'),
      employees.map(emp => {
        const off = !modelAvailable(emp);
        const on = Boolean(selected[emp.id]) && !off;
        return h('div', { key: emp.id, className: 'crew-member-pick' + (on ? ' on' : '') + (off ? ' off' : '') },
          h('button', {
            type: 'button', className: 'crew-checkbox' + (on ? ' on' : ''), disabled: off,
            'aria-label': on ? `取消选择 ${emp.name}` : `选择 ${emp.name}`, onClick: () => { if (!off) toggle(emp.id); },
            style: { cursor: off ? 'not-allowed' : 'pointer' },
          }, on ? h(Icon, { name: 'check', size: 11, strokeWidth: 2.4 }) : null),
          h(Avatar, { emp, size: 30, dim: off }),
          h('div', { className: 'crew-member-pick-main' },
            h('div', { className: 'crew-member-pick-top' },
              h('button', {
                type: 'button', onClick: () => { if (!off) toggle(emp.id); }, disabled: off,
                style: { border: 'none', background: 'transparent', padding: 0, color: 'inherit', cursor: off ? 'not-allowed' : 'pointer', textAlign: 'left' },
              }, h('span', { className: 'crew-member-pick-name' }, emp.name)),
              h('span', { className: 'crew-member-pick-title' }, emp.title),
              off ? h(Chip, { tone: 'danger', title: modelUnavailableReason(emp) }, '模型不可用') : null,
            ),
            on ? h('input', {
              className: 'crew-input', style: { height: '30px', fontSize: '12px' },
              value: roles[emp.id] || '', placeholder: '在这个群里的责任定位（例如：负责需求梳理与前端实现）',
              onChange: e => setRoles(r => ({ ...r, [emp.id]: e.target.value })),
            }) : h('span', { className: 'crew-helper' }, off ? modelUnavailableReason(emp) : `${modelBadgeText(emp)} · 勾选后填写职责`),
          ),
        );
      }),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '群规', h('small', null, '进入房间上下文')),
      h('textarea', { className: 'crew-textarea', rows: 5, value: rules, onChange: e => setRules(e.target.value) }),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '默认显示档位', h('small', null, '创建后可在群设置修改')),
      h('div', { className: 'crew-form-grid three' },
        DISPLAY_MODES.map(m => h('button', {
          key: m.id, type: 'button', className: 'crew-mode-option' + (displayMode === m.id ? ' active' : ''),
          onClick: () => setDisplayMode(m.id), style: { textAlign: 'left', color: 'inherit', padding: '7px 8px' },
        },
          h('span', { className: 'crew-radio' }),
          h('span', null, h('div', { className: 'crew-mode-name' }, m.name), h('div', { className: 'crew-mode-desc' }, m.desc)),
        )),
      ),
    ),
  );
}

// E4: read-only view over the actual DSH Session log (fetched through the crew
// Host from the live/resumed Agent session — not a copy stored by Crew).
function TraceModal({ sessionId, trace, loading, error, onClose }) {
  const items = trace && Array.isArray(trace.items) ? trace.items : [];
  const labelOf = item => item.type === 'user' ? '用户 / 房间上下文' : item.type === 'assistant' ? '助手回复'
    : item.type === 'tool_call' ? `工具调用 · ${item.name}` : `工具结果 · ${item.name}`;
  return h(Modal, {
    title: 'DSH 会话轨迹', subtitle: `真实的 DSH Session：${sessionId}`, onClose, width: 820,
    footer: h('button', { type: 'button', className: 'crew-btn', onClick: onClose }, '关闭'),
  },
    loading ? h('div', { className: 'crew-helper' }, '正在读取 DSH 会话日志…') : null,
    error ? h('div', { className: 'crew-warnbox' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, error)) : null,
    !loading && !error && items.length === 0 ? h('div', { className: 'crew-helper' }, '这个 DSH 会话里还没有可显示的事件。') : null,
    !loading && !error && items.length > 0 ? h('div', { className: 'crew-trace-list' },
      items.map((item, idx) => h('div', { key: idx, className: 'crew-trace-item ' + item.type },
        h('div', { className: 'crew-trace-head' },
          h('span', { className: 'crew-trace-badge' }, labelOf(item)),
          item.isError ? h(Chip, { tone: 'danger' }, '工具返回错误') : null,
        ),
        h('pre', { className: 'crew-trace-text' }, item.text || '（空）'),
      )),
    ) : null,
  );
}

function TaskEditorModal({ room, employees, messages, task, onClose, onSave, onDelete }) {
  const editing = Boolean(task);
  const [savedTaskId, setSavedTaskId] = useState(task ? task.id : null);
  const [saveNotice, setSaveNotice] = useState('');
  const [draft, setDraft] = useState(() => task
    ? { title: task.title, description: task.description || '', assignee: task.assignee || '', status: task.status || 'todo', priority: task.priority || 'medium' }
    : { title: '', description: '', assignee: '', status: 'todo', priority: 'medium' });
  const [confirmDel, setConfirmDel] = useState(false);
  const [triedSave, setTriedSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const set = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  const assigneeEmp = employees.find(e => e.id === draft.assignee);
  const assigneeOff = assigneeEmp && !modelAvailable(assigneeEmp);
  const linked = task && task.messageId ? messages.find(m => m.id === task.messageId) : null;
  const submit = async () => {
    if (!draft.title.trim()) { setTriedSave(true); return; }
    if (saving) return;
    const submitted = { ...draft, title: draft.title.trim(), description: draft.description.trim() };
    setSaving(true);
    setSaveNotice('');
    try {
      const result = await onSave(submitted, savedTaskId);
      if (result && result.ok === true) {
        if (result.taskId) setSavedTaskId(result.taskId);
        const current = draftRef.current;
        const normalized = { ...current, title: current.title.trim(), description: current.description.trim() };
        if (JSON.stringify(normalized) === JSON.stringify(submitted)) onClose();
        else setSaveNotice(result.taskId && !editing
          ? '已创建并保存提交时的内容；保存期间的新修改尚未保存，请再次保存（将更新同一张任务卡）。'
          : '已保存提交时的内容；保存期间的新修改尚未保存，请再次保存。');
      }
    } catch (e) { /* R24: keep draft */ } finally { setSaving(false); }
  };
  return h(Modal, {
    title: (editing || savedTaskId) ? '编辑任务卡' : '新建任务卡',
    subtitle: `群聊：${room.name}`,
    onClose: () => { if (!saving) onClose(); }, width: 560,
    footer: h(React.Fragment, null,
      editing ? h('button', {
        type: 'button', className: 'crew-btn crew-btn-danger', onClick: () => { if (confirmDel) onDelete(task.id); else setConfirmDel(true); }, disabled: saving,
      }, h(Icon, { name: 'trash', size: 13 }), confirmDel ? '再点一次确认删除' : '删除') : null,
      h('span', { className: 'crew-spacer' }),
        h('button', { type: 'button', className: 'crew-btn', onClick: () => { if (!saving) onClose(); }, disabled: saving }, '取消'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: submit, disabled: saving }, saving ? '保存中…' : ((editing || savedTaskId) ? '保存修改' : '创建任务')),
    ),
  },
    linked ? h('div', { className: 'crew-warnbox' },
      h(Icon, { name: 'chat', size: 14 }),
      h('div', null, h('div', { style: { fontWeight: 650, marginBottom: '2px' } }, '关联的群聊消息'), h('div', null, linked.content.length > 160 ? linked.content.slice(0, 160) + '…' : linked.content)),
    ) : null,
    saveNotice ? h('div', { className: 'crew-warnbox' },
      h(Icon, { name: 'alert', size: 14 }),
      h('div', null, saveNotice),
    ) : null,
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '标题', h('small', null, '必填')),
      h('input', {
        className: 'crew-input', value: draft.title, placeholder: '例如：梳理现有功能与契约',
        onChange: e => set('title', e.target.value),
        style: triedSave && !draft.title.trim() ? { borderColor: 'var(--dsw-alias-state-error-primary)' } : undefined,
      }),
      triedSave && !draft.title.trim() ? h('div', { className: 'crew-helper', style: { color: 'var(--dsw-alias-state-error-primary)' } }, '请填写任务标题') : null,
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '说明与验收标准'),
      h('textarea', { className: 'crew-textarea', rows: 4, value: draft.description, onChange: e => set('description', e.target.value), placeholder: '要做什么、做到什么程度算完成；员工会照着验收标准交付。' }),
    ),
    h('div', { className: 'crew-form-grid three' },
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '负责人'),
        h('select', { className: 'crew-select', value: draft.assignee, onChange: e => set('assignee', e.target.value) },
          h('option', { value: '' }, '未分配'),
          h('option', { value: 'you' }, '你'),
          room.members.map(m => {
            const emp = employees.find(e => e.id === m.employeeId);
            if (!emp) return null;
            return h('option', { key: emp.id, value: emp.id }, `${emp.name}${modelAvailable(emp) ? '' : '（模型不可用）'}`);
          }),
        ),
      ),
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '状态'),
        h('select', { className: 'crew-select', value: draft.status, onChange: e => set('status', e.target.value) },
          Object.keys(TASK_STATUSES).map(id => h('option', { key: id, value: id }, TASK_STATUSES[id].label)),
        ),
      ),
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '优先级'),
        h('select', { className: 'crew-select', value: draft.priority, onChange: e => set('priority', e.target.value) },
          Object.keys(PRIORITIES).map(id => h('option', { key: id, value: id }, PRIORITIES[id].label)),
        ),
      ),
    ),
    assigneeOff ? h('div', { className: 'crew-warnbox' },
      h(Icon, { name: 'alert', size: 14 }),
      h('div', null, `${assigneeEmp.name} 当前模型不可用（${modelUnavailableReason(assigneeEmp)}），头像会置灰；任务卡可以保留给他，但暂时不会被唤起。`),
    ) : null,
    editing ? h('div', { className: 'crew-helper' },
      `创建人：${personLabel(task.createdBy, employees)} · 创建于 ${new Date(task.createdAt).toLocaleString('zh-CN', { hour12: false })}。每次修改都会在房间日志里留下一条系统事件，所有成员下次被唤起时都能看到。`,
    ) : h('div', { className: 'crew-helper' }, '创建后会向房间追加一条系统事件；员工以后可以通过工具创建、认领、更新任务卡。'),
  );
}
