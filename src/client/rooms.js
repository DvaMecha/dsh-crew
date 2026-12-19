// ── Rooms view: room list + chat + task/member/settings panel ──────────────
function RoomsView({ state, notify, onSelectRoom, onCreateRoom, onSendMessage, onSaveTask, onDeleteTask, onSaveRoom }) {
  const { rooms, employees, messages, tasks, activeRoomId } = state;
  const [tab, setTab] = useState('tasks');
  const [taskModal, setTaskModal] = useState(null); // { task: object|null, roomId }
  const [newRoomOpen, setNewRoomOpen] = useState(false);
  const room = rooms.find(r => r.id === activeRoomId) || null;
  const sortedRooms = useMemo(() => {
    return rooms.slice().sort((a, b) => (b.lastActivityAt || b.createdAt || 0) - (a.lastActivityAt || a.createdAt || 0));
  }, [rooms]);
  const roomTasks = room ? tasks.filter(t => t.roomId === room.id) : [];

  const openNewTask = () => {
    if (!room) return;
    setTaskModal({ task: null, roomId: room.id });
  };
  const openEditTask = task => setTaskModal({ task, roomId: task.roomId });
  const submitTask = draft => {
    if (!taskModal) return;
    onSaveTask(taskModal.roomId, draft, taskModal.task ? taskModal.task.id : null);
    setTaskModal(null);
  };
  const removeTask = id => {
    onDeleteTask(id);
    setTaskModal(null);
  };

  const modalRoom = taskModal ? rooms.find(r => r.id === taskModal.roomId) : null;

  return h('div', { className: 'crew-view' },
    h('div', { className: 'crew-workspace' },
      h('aside', { className: 'crew-roomlist' },
        h('div', { className: 'crew-pane-head' },
          h('div', { className: 'crew-pane-title' }, `群聊 · ${rooms.length}`),
          h('button', { className: 'crew-btn crew-btn-sm crew-btn-primary', type: 'button', onClick: () => setNewRoomOpen(true), title: '拉起一个临时小组' },
            h(Icon, { name: 'plus', size: 13 }), '新建群聊'),
        ),
        h('div', { className: 'crew-room-scroll' },
          sortedRooms.length === 0
            ? h(EmptyState, { icon: 'chat', title: '还没有群聊' }, '创建一个群聊，拉入几位员工开始协作。')
            : sortedRooms.map(r => {
              const active = room && r.id === room.id;
              const members = r.members.map(m => employees.find(e => e.id === m.employeeId)).filter(Boolean);
              const typing = messages.some(m => m.roomId === r.id && m.type === 'status');
              const lastMsg = [...messages].reverse().find(m => m.roomId === r.id && m.type !== 'status');
              return h('button', {
                key: r.id, type: 'button', className: 'crew-room-item' + (active ? ' active' : ''),
                onClick: () => onSelectRoom(r.id),
              },
                h('div', { className: 'crew-room-item-top' },
                  h('span', { className: 'crew-room-item-name' }, r.name),
                  typing ? h('span', { className: 'crew-room-new-dot', title: '员工回复中' }) : null,
                ),
                h('div', { className: 'crew-room-item-topic' }, r.topic || '（未填写主题）'),
                h('div', { className: 'crew-room-item-meta' },
                  members.length
                    ? h('span', { className: 'crew-avatar-stack' }, members.slice(0, 3).map(emp => h(Avatar, { key: emp.id, emp, size: 17, dim: !modelAvailable(emp) })))
                    : null,
                  h('span', null, `${r.members.length} 人 · ${MODE_NAME[displayModeOf(r)]}`),
                  h('span', { className: 'crew-room-item-time' }, lastMsg ? formatTime(lastMsg.time) : formatTime(r.createdAt)),
                ),
              );
            }),
        ),
        h('div', { className: 'crew-side-note' },
          '员工库就是整个公司；群聊是按任务临时拉起的小组，成员共享房间上下文。'),
      ),
      room
        ? h(ChatRoom, {
          key: room.id, room, employees, messages: messages.filter(m => m.roomId === room.id),
          onSend: onSendMessage, onNewTask: openNewTask, onEditTask: openEditTask,
        })
        : h('main', { className: 'crew-chat-main' },
          h(EmptyState, { icon: 'chat', title: '还没有选择群聊' }, '从左侧选择一个群聊，或点击「新建群聊」拉起一个临时小组。'),
        ),
      room
        ? h(RoomSidePanel, {
          // Distinct from ChatRoom's key: both are siblings in this children list,
          // and duplicate sibling keys make React keep the previous ChatRoom DOM.
          key: 'info-' + room.id, tab, setTab, room, employees, tasks: roomTasks, messages,
          onEditTask: openEditTask, onNewTask: openNewTask, onSaveRoom, notify,
        })
        : null,
    ),
    newRoomOpen ? h(NewRoomModal, {
      employees, onClose: () => setNewRoomOpen(false),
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

function MessageRow({ msg, employees }) {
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
  return h('div', { className: 'crew-msg' + (isUser ? ' crew-msg-user' : '') },
    h('div', { className: 'crew-msg-avatar' }, isUser ? h(Avatar, { you: true, size: 30 }) : h(Avatar, { emp: emp || { name: '?' }, size: 30, dim: off })),
    h('div', { className: 'crew-msg-body' },
      h('div', { className: 'crew-msg-meta' },
        h('span', { className: 'crew-msg-name' }, isUser ? '你' : (emp ? emp.name : '未知成员')),
        !isUser && emp ? h('span', { className: 'crew-msg-role' }, emp.title) : null,
        msg.demo ? h('span', { className: 'crew-msg-demo', title: '脚本化演示回复，未调用真实模型' }, '演示回复') : null,
        h('span', { className: 'crew-msg-time' }, formatTime(msg.time)),
      ),
      h('div', { className: 'crew-bubble' }, h(RichText, { text: msg.content })),
    ),
  );
}

function StatusRow({ msg, mode }) {
  let icon = h('span', { className: 'crew-spinner' });
  let body = null;
  if (msg.statusKind === 'approval') {
    icon = h(Icon, { name: 'shield', size: 13 });
    body = h('span', null, '等待审批（演示）：', h('strong', null, msg.approvalText || '写入项目文件'));
  } else if (msg.statusKind === 'tool') {
    body = mode === 'detailed'
      ? h('span', null, '正在调用工具 ', h('code', null, msg.toolName || 'tool'), msg.toolDetail ? h('span', null, ' · ', h('code', null, msg.toolDetail)) : null, '…')
      : h('span', null, '正在调用工具…');
  } else {
    body = h('span', null, '正在阅读房间上下文并思考…');
  }
  return h('div', { className: 'crew-status' }, icon, body);
}

function ChatRoom({ room, employees, messages, onSend, onNewTask, onEditTask }) {
  const [draft, setDraft] = useState('');
  const listRef = useRef(null);
  const taRef = useRef(null);
  const mode = displayModeOf(room);
  const rank = MODE_RANK[mode];
  // Status rows stay in the ordered log; the room's display mode decides which
  // minimum rank is rendered (concise = 0 hides all statuses).
  const visible = messages.filter(m => (m.minRank || 0) <= rank);
  const pending = messages.filter(m => m.type === 'status');
  const tick = messages.map(m => `${m.id}:${m.type}:${m.statusKind || ''}:${(m.content || '').length}`).join('|');

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tick, room.id, mode]);

  const memberEmps = room.members.map(m => employees.find(e => e.id === m.employeeId)).filter(Boolean);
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
    if (taRef.current) taRef.current.focus();
  };
  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    onSend(room.id, text);
    setDraft('');
    if (taRef.current) { taRef.current.style.height = 'auto'; taRef.current.focus(); }
  };
  const resize = el => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(132, el.scrollHeight) + 'px';
  };
  const onInput = e => {
    setDraft(e.target.value);
    resize(e.target);
  };
  const onKeyDown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return h('main', { className: 'crew-chat-main' },
    h('div', { className: 'crew-chat-head' },
      h('div', { className: 'crew-chat-head-main' },
        h('div', { className: 'crew-chat-title-row' },
          h('span', { className: 'crew-chat-title' }, room.name),
          h(Chip, { tone: 'brand' }, `${MODE_NAME[mode]}模式`),
        ),
        h('div', { className: 'crew-chat-topic', title: room.topic }, room.topic || '（未填写主题）'),
        h('div', { className: 'crew-chat-head-meta' },
          h('span', { className: 'crew-workspace-chip', title: '当前群聊绑定的项目工作区' }, h(Icon, { name: 'folder', size: 11 }), room.workspacePath || '未绑定工作区'),
          h('span', { className: 'crew-workspace-chip', title: '项目知识保存在工作区的 .project/ 目录' }, '.project/'),
        ),
      ),
      h('div', { className: 'crew-avatar-stack', title: `${room.members.length} 位成员` },
        memberEmps.slice(0, 4).map(emp => h(Avatar, { key: emp.id, emp, size: 23, dim: !modelAvailable(emp) })),
      ),
    ),
    h('div', { className: 'crew-messages', ref: listRef },
      visible.length === 0 && pending.length === 0
        ? h(EmptyState, { icon: 'chat', title: '这个群聊还很安静' }, '在下方输入框 @ 员工，开始第一次协作；用 @all 一次唤起所有可用成员。')
        : visible.map(m => {
          if (m.type === 'status') return h(StatusRow, { key: m.id, msg: m, mode });
          return h(MessageRow, { key: m.id, msg: m, employees });
        }),
      mode === 'concise' && pending.length > 0
        ? h('div', { className: 'crew-typing' },
          h('div', { className: 'crew-typing-dots' }, h('i'), h('i'), h('i')),
          h('span', null, `${pendingNames.join('、')} 正在输入…`),
        )
        : null,
    ),
    h('div', { className: 'crew-composer' },
      h('div', { className: 'crew-mention-bar' },
        h('span', null, '点名：'),
        memberEmps.map(emp => {
          const ok = modelAvailable(emp);
          return h('button', {
            key: emp.id, type: 'button', className: 'crew-mention-chip' + (ok ? '' : ' off'),
            disabled: !ok, title: ok ? `@${emp.name} 发言` : `@${emp.name} · ${modelStatus(emp.model).reason}`,
            onClick: () => { if (ok) appendMention(emp.name); },
          }, `@${emp.name}`);
        }),
        h('button', { type: 'button', className: 'crew-mention-chip', onClick: () => appendMention('all'), title: '@all 唤起所有模型可用的成员' }, '@all'),
      ),
      h('div', { className: 'crew-composer-box' },
        h('textarea', {
          ref: taRef, className: 'crew-composer-textarea', rows: 1, value: draft,
          placeholder: '输入消息，@ 员工姓名或 @all 唤起回复…', onChange: onInput, onKeyDown,
          'aria-label': '群聊消息输入框',
        }),
        h('button', { type: 'button', className: 'crew-send', onClick: submit, disabled: !draft.trim(), title: '发送 (Enter)' },
          h(Icon, { name: 'send', size: 15 }),
        ),
      ),
      h('div', { className: 'crew-composer-hint' },
        h('span', null, 'Enter 发送 · Shift+Enter 换行'),
        h('span', null, `${MODE_NAME[mode]}模式 · 演示回复不调用模型`),
      ),
    ),
  );
}

function RoomSidePanel({ tab, setTab, room, employees, tasks, messages, onEditTask, onNewTask, onSaveRoom, notify }) {
  const counts = { doing: 0, todo: 0, blocked: 0, done: 0 };
  for (const t of tasks) { if (counts[t.status] != null) counts[t.status] += 1; }
  return h('aside', { className: 'crew-infopanel' },
    h('div', { className: 'crew-infotabs' },
      h('button', { type: 'button', className: 'crew-infotab' + (tab === 'tasks' ? ' active' : ''), onClick: () => setTab('tasks') },
        h(Icon, { name: 'task', size: 13 }), '任务卡', h('span', { style: { opacity: .65 } }, String(tasks.length))),
      h('button', { type: 'button', className: 'crew-infotab' + (tab === 'members' ? ' active' : ''), onClick: () => setTab('members') },
        h(Icon, { name: 'users', size: 13 }), '成员', h('span', { style: { opacity: .65 } }, String(room.members.length))),
      h('button', { type: 'button', className: 'crew-infotab' + (tab === 'settings' ? ' active' : ''), onClick: () => setTab('settings') },
        h(Icon, { name: 'settings', size: 13 }), '设置'),
    ),
    h('div', { className: 'crew-infobody' },
      tab === 'tasks'
        ? h(TasksPanel, { room, employees, tasks, messages, onEditTask, onNewTask })
        : tab === 'members'
          ? h(MembersPanel, { room, employees })
          : h(RoomSettingsPanel, { key: room.id, room, employees, onSaveRoom, notify }),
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

function MembersPanel({ room, employees }) {
  const rows = room.members.map(m => ({ member: m, emp: employees.find(e => e.id === m.employeeId) })).filter(x => x.emp);
  if (rows.length === 0) {
    return h(EmptyState, { icon: 'users', title: '这个群聊还没有成员' }, '到「设置」里邀请员工加入。');
  }
  return h(React.Fragment, null,
    h('div', { className: 'crew-infosection-title', style: { margin: 0 } }, `成员 · ${rows.length}`),
    rows.map(({ member, emp }) => {
      const st = modelStatus(emp.model);
      const off = !st.ok;
      return h('div', { key: emp.id, className: 'crew-member-card' + (off ? ' off' : '') },
        h(Avatar, { emp, size: 36, dim: off }),
        h('div', { className: 'crew-member-main' },
          h('div', { className: 'crew-member-name' },
            emp.name,
            off ? h(Chip, { tone: 'danger' }, '模型不可用') : null,
          ),
          h('div', { className: 'crew-member-role' }, member.role || emp.title),
          h('div', { className: 'crew-member-model' + (off ? ' off' : '') },
            h(Icon, { name: 'sparkle', size: 11 }),
            h('span', null, off ? st.reason : `${st.providerName} / ${st.modelName}${emp.model.reasoningEffort ? ' · ' + emp.model.reasoningEffort : ''}`),
          ),
        ),
      );
    }),
    h('div', { className: 'crew-helper' },
      '所有成员在下一次被唤起时，都会得到房间里其他人新产生的工作成果与公共消息（知悉），但不会被别人说话自动唤醒（第一版由人点名触发）。'),
  );
}

function RoomSettingsPanel({ room, employees, onSaveRoom, notify }) {
  const [draft, setDraft] = useState(() => ({
    name: room.name, topic: room.topic, rules: room.rules || '',
    displayMode: displayModeOf(room),
    projectId: room.projectId || (DEMO_PROJECTS.find(p => p.path === room.workspacePath) || {}).id || DEMO_PROJECTS[0].id,
    workspacePath: room.workspacePath || '',
    members: room.members.map(m => ({ employeeId: m.employeeId, role: m.role || '' })),
  }));
  const [addId, setAddId] = useState('');
  const set = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  const inviteCandidates = employees.filter(e => !draft.members.some(m => m.employeeId === e.id) && modelAvailable(e));
  const chosenProject = DEMO_PROJECTS.find(p => p.id === draft.projectId) || DEMO_PROJECTS[0];
  const changeProject = id => setDraft(d => ({ ...d, projectId: id, workspacePath: (DEMO_PROJECTS.find(p => p.id === id) || {}).path || d.workspacePath }));
  const addMember = () => {
    if (!addId) return;
    const emp = employees.find(e => e.id === addId);
    if (!emp) return;
    setDraft(d => ({ ...d, members: [...d.members, { employeeId: addId, role: emp.title + ' · 群成员' }] }));
    setAddId('');
  };
  const removeMember = id => setDraft(d => ({ ...d, members: d.members.filter(m => m.employeeId !== id) }));
  const setRole = (id, role) => setDraft(d => ({ ...d, members: d.members.map(m => m.employeeId === id ? { ...m, role } : m) }));
  const save = async () => {
    if (!draft.name.trim()) { notify('群聊名称不能为空', 'error'); return; }
    if (draft.members.length === 0) { notify('群聊至少需要保留一位成员', 'error'); return; }
    try {
      const ok = await onSaveRoom(room.id, {
        name: draft.name.trim(), topic: draft.topic.trim() || '（未填写主题）', rules: draft.rules,
        displayMode: draft.displayMode, projectId: draft.projectId,
        workspacePath: chosenProject ? chosenProject.path : draft.workspacePath,
        members: draft.members.map(m => ({ employeeId: m.employeeId, role: (m.role || '').trim() })),
      });
      if (ok !== false) notify('群设置已保存', 'success');
    } catch (e) { /* Host mode already notified the error */ }
  };
  return h(React.Fragment, null,
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '群聊名称'),
      h('input', { className: 'crew-input', value: draft.name, onChange: e => set('name', e.target.value), placeholder: '例如：bizfin 试点小组' }),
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
      h('label', { className: 'crew-field-label' }, '绑定项目工作区'),
      h('select', { className: 'crew-select', value: draft.projectId, onChange: e => changeProject(e.target.value) },
        DEMO_PROJECTS.map(p => h('option', { key: p.id, value: p.id }, `${p.name} — ${p.path}`)),
      ),
      h('div', { className: 'crew-helper' }, '一个群聊绑定一个项目目录；项目知识只读写该目录下的 .project/。'),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '群规'),
      h('textarea', { className: 'crew-textarea', rows: 5, value: draft.rules, onChange: e => set('rules', e.target.value), placeholder: '这个小组成立后要遵守的协作规则' }),
    ),
    h('div', { className: 'crew-divider' }),
    h('div', { className: 'crew-infosection-title', style: { margin: 0 } }, `成员与职责 · ${draft.members.length}`),
    draft.members.map(m => {
      const emp = employees.find(e => e.id === m.employeeId);
      if (!emp) return null;
      const off = !modelAvailable(emp);
      return h('div', { key: m.employeeId, style: { display: 'flex', flexDirection: 'column', gap: '5px', padding: '8px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', background: 'var(--dsw-alias-bg-base)' } },
        h('div', { className: 'crew-row' },
          h(Avatar, { emp, size: 24, dim: off }),
          h('div', { className: 'crew-grow', style: { minWidth: 0 } },
            h('div', { style: { fontSize: '12.5px', fontWeight: 650, display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' } },
              emp.name,
              off ? h(Chip, { tone: 'danger', title: modelStatus(emp.model).reason }, '模型不可用') : null,
            ),
          ),
          h('button', {
            type: 'button', className: 'crew-iconbtn danger', title: draft.members.length <= 1 ? '群聊至少保留一位成员' : '移出群聊',
            disabled: draft.members.length <= 1, onClick: () => removeMember(m.employeeId),
          }, h(Icon, { name: 'trash', size: 14 })),
        ),
        h('input', { className: 'crew-input', style: { height: '30px', fontSize: '12px' }, value: m.role, placeholder: '在本群里的责任定位', onChange: e => setRole(m.employeeId, e.target.value) }),
      );
    }),
    inviteCandidates.length > 0
      ? h('div', { className: 'crew-row' },
        h('select', { className: 'crew-select crew-grow', value: addId, onChange: e => setAddId(e.target.value) },
          h('option', { value: '' }, '邀请员工加入…'),
          inviteCandidates.map(e => h('option', { key: e.id, value: e.id }, `${e.name} · ${e.title}`)),
        ),
        h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: addMember, disabled: !addId }, '添加'),
      )
      : h('div', { className: 'crew-helper' }, '所有可用的员工都已在本群中。模型不可用的员工暂不能被邀请。'),
    h('button', { type: 'button', className: 'crew-btn crew-btn-primary', style: { width: '100%', marginTop: '2px' }, onClick: save }, h(Icon, { name: 'check', size: 14 }), '保存设置'),
  );
}

function NewRoomModal({ employees, onClose, onCreate, notify }) {
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [projectId, setProjectId] = useState(DEMO_PROJECTS[0].id);
  const [rules, setRules] = useState(DEFAULT_ROOM_RULES);
  const [displayMode, setDisplayMode] = useState('standard');
  const [selected, setSelected] = useState({});
  const [roles, setRoles] = useState({});
  const project = DEMO_PROJECTS.find(p => p.id === projectId) || DEMO_PROJECTS[0];
  const toggle = id => setSelected(s => ({ ...s, [id]: !s[id] }));
  const chosen = employees.filter(e => selected[e.id]);
  const submit = () => {
    if (!name.trim()) { notify('请填写群聊名称', 'error'); return; }
    if (chosen.length === 0) { notify('至少拉入一位可用的员工', 'error'); return; }
    const members = chosen.map(e => ({ employeeId: e.id, role: (roles[e.id] || '').trim() || (e.title + ' · 群成员') }));
    onCreate({
      name: name.trim(), topic: topic.trim() || '（未填写主题）', rules: rules.trim(),
      projectId, workspacePath: project.path, displayMode, members,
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
        h('input', { className: 'crew-input', value: name, onChange: e => setName(e.target.value), placeholder: '例如：bizfin 试点小组' }),
      ),
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '群聊主题'),
        h('input', { className: 'crew-input', value: topic, onChange: e => setTopic(e.target.value), placeholder: '这个小组要完成什么？' }),
      ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '绑定项目工作区', h('small', null, '第一版：一个群聊绑定一个项目目录')),
      h('select', { className: 'crew-select', value: projectId, onChange: e => setProjectId(e.target.value) },
        DEMO_PROJECTS.map(p => h('option', { key: p.id, value: p.id }, `${p.name} — ${p.path}`)),
      ),
      h('div', { className: 'crew-project-pathline' }, h(Icon, { name: 'folder', size: 12 }), project.path),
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
              off ? h(Chip, { tone: 'danger', title: modelStatus(emp.model).reason }, '模型不可用') : null,
            ),
            on ? h('input', {
              className: 'crew-input', style: { height: '30px', fontSize: '12px' },
              value: roles[emp.id] || '', placeholder: '在这个群里的责任定位（例如：负责需求梳理与前端实现）',
              onChange: e => setRoles(r => ({ ...r, [emp.id]: e.target.value })),
            }) : h('span', { className: 'crew-helper' }, off ? modelStatus(emp.model).reason : `${modelBadgeText(emp)} · 勾选后填写职责`),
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

function TaskEditorModal({ room, employees, messages, task, onClose, onSave, onDelete }) {
  const editing = Boolean(task);
  const [draft, setDraft] = useState(() => task
    ? { title: task.title, description: task.description || '', assignee: task.assignee || '', status: task.status || 'todo', priority: task.priority || 'medium' }
    : { title: '', description: '', assignee: '', status: 'todo', priority: 'medium' });
  const [confirmDel, setConfirmDel] = useState(false);
  const [triedSave, setTriedSave] = useState(false);
  const set = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  const assigneeEmp = employees.find(e => e.id === draft.assignee);
  const assigneeOff = assigneeEmp && !modelAvailable(assigneeEmp);
  const linked = task && task.messageId ? messages.find(m => m.id === task.messageId) : null;
  const submit = () => {
    if (!draft.title.trim()) { setTriedSave(true); return; }
    onSave({ ...draft, title: draft.title.trim(), description: draft.description.trim() });
  };
  return h(Modal, {
    title: editing ? '编辑任务卡' : '新建任务卡',
    subtitle: `群聊：${room.name}`,
    onClose, width: 560,
    footer: h(React.Fragment, null,
      editing ? h('button', {
        type: 'button', className: 'crew-btn crew-btn-danger', onClick: () => { if (confirmDel) onDelete(task.id); else setConfirmDel(true); },
      }, h(Icon, { name: 'trash', size: 13 }), confirmDel ? '再点一次确认删除' : '删除') : null,
      h('span', { className: 'crew-spacer' }),
      h('button', { type: 'button', className: 'crew-btn', onClick: onClose }, '取消'),
      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: submit }, editing ? '保存修改' : '创建任务'),
    ),
  },
    linked ? h('div', { className: 'crew-warnbox' },
      h(Icon, { name: 'chat', size: 14 }),
      h('div', null, h('div', { style: { fontWeight: 650, marginBottom: '2px' } }, '关联的群聊消息'), h('div', null, linked.content.length > 160 ? linked.content.slice(0, 160) + '…' : linked.content)),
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
      h('div', null, `${assigneeEmp.name} 当前模型不可用（${modelStatus(assigneeEmp.model).reason}），头像会置灰；任务卡可以保留给他，但暂时不会被唤起。`),
    ) : null,
    editing ? h('div', { className: 'crew-helper' },
      `创建人：${personLabel(task.createdBy, employees)} · 创建于 ${new Date(task.createdAt).toLocaleString('zh-CN', { hour12: false })}。每次修改都会在房间日志里留下一条系统事件，所有成员下次被唤起时都能看到。`,
    ) : h('div', { className: 'crew-helper' }, '创建后会向房间追加一条系统事件；员工以后可以通过工具创建、认领、更新任务卡。'),
  );
}
