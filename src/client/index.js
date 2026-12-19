// ── App: state, actions, top bar, view switch ──────────────────────────────
function App({ mode = 'demo', initialState = null, initialRev = 0 }) {
  const isHost = mode === 'host';
  const [state, setState] = useState(() => initialState || loadState());
  const [toasts, setToasts] = useState([]);
  const [resetOpen, setResetOpen] = useState(false);
  const timersRef = useRef(new Set());
  const toastTimersRef = useRef(new Set());
  const revRef = useRef(initialRev || 0);

  const applyHostResult = useCallback(res => {
    if (!res) return false;
    if (typeof res.rev === 'number') {
      // Responses can arrive out of order when several demo status timers run;
      // never let an older snapshot overwrite a newer committed one.
      if (res.rev < revRef.current) return false;
      revRef.current = res.rev;
    }
    if (res.state) setState(res.state);
    return true;
  }, []);

  const schedule = useCallback((fn, ms) => {
    const id = window.setTimeout(() => { timersRef.current.delete(id); fn(); }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current.clear();
      for (const id of toastTimersRef.current) window.clearTimeout(id);
      toastTimersRef.current.clear();
    };
  }, []);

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

  const setView = view => {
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
    if (!text) return;
    if (isHost) {
      const knownRoom = state.rooms.find(r => r.id === roomId);
      if (!knownRoom) return;
      (async () => {
        try {
          const res = await hostCommand('message.send', { roomId, text });
          applyHostResult(res);
          const targetRefs = (res.result && res.result.targets) || [];
          const targets = targetRefs
            .map(ref => state.employees.find(e => e.id === ref.id) || state.employees.find(e => e.name === ref.name))
            .filter(Boolean);
          if (targets.length > 0) scheduleHostReplies(knownRoom, targets, text);
        } catch (e) {
          notify((e && e.message) || '发送失败', 'error');
        }
      })();
      return;
    }
    const room = state.rooms.find(r => r.id === roomId);
    if (!room) return;
    const now = Date.now();
    const entries = room.members
      .map(m => ({ member: m, emp: state.employees.find(e => e.id === m.employeeId) }))
      .filter(x => x.emp);
    const available = entries.filter(x => modelAvailable(x.emp));
    const unavailable = entries.filter(x => !modelAvailable(x.emp));
    const wantsAll = /@(all|所有人)(?=\s|$|[，。,.!?！？:：;；])/i.test(text);
    let targets = wantsAll
      ? available.map(x => x.emp)
      : available.filter(x => text.includes('@' + x.emp.name)).map(x => x.emp);
    const seen = new Set();
    targets = targets.filter(e => { if (seen.has(e.id)) return false; seen.add(e.id); return true; });
    const skipped = unavailable
      .filter(x => wantsAll || text.includes('@' + x.emp.name))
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

  const saveTask = (roomId, draft, taskId) => {
    if (isHost) {
      runHostAction('task.save', { roomId, draft, taskId: taskId || null }, taskId ? '任务卡已保存' : '任务卡已创建').catch(() => {});
      return;
    }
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
          id: uid('task'), roomId, title: draft.title, description: draft.description,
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

  const saveEmployee = (draft, isNew) => {
    if (isHost) {
      runHostAction('employee.save', { draft, isNew }, isNew ? `已创建员工「${draft.name}」` : `已保存「${draft.name}」`).catch(() => {});
      return;
    }
    setState(prev => {
      const now = Date.now();
      if (isNew) {
        const emp = {
          ...draft, id: uid('emp'), handle: '', createdAt: now, updatedAt: now,
          color: draft.color || EMP_COLORS[prev.employees.length % EMP_COLORS.length],
        };
        return { ...prev, employees: [...prev.employees, emp] };
      }
      return {
        ...prev,
        employees: prev.employees.map(e => e.id === draft.id ? {
          ...e, ...draft, handle: e.handle || '', createdAt: e.createdAt || now, updatedAt: now,
        } : e),
      };
    });
    notify(isNew ? `已创建员工「${draft.name}」` : `已保存「${draft.name}」`, 'success');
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
    const { id, handle, createdAt, updatedAt, ...rest } = emp;
    const payload = {
      format: 'dsh-crew.employee/1',
      exportedAt: new Date().toISOString(),
      note: '原型导出：包含员工配置、人设、记忆、技能包与头像；不含 API 密钥、会话日志、项目知识。',
      employee: rest,
    };
    if (downloadJson(`${safeFileName(emp.name)}.dsh-crew.json`, payload)) notify(`已导出「${emp.name}」`, 'success');
    else notify('导出失败：浏览器未允许下载', 'error');
  };

  const exportAll = () => {
    const payload = {
      format: 'dsh-crew.library/1',
      exportedAt: new Date().toISOString(),
      note: '原型导出：不含 API 密钥、会话日志、项目知识。',
      employees: state.employees.map(({ id, handle, createdAt, updatedAt, ...rest }) => rest),
    };
    const stamp = new Date().toISOString().slice(0, 10);
    if (downloadJson(`dsh-crew-library-${stamp}.json`, payload)) notify(`已导出 ${state.employees.length} 位员工`, 'success');
    else notify('导出失败：浏览器未允许下载', 'error');
  };

  const importText = text => {
    try {
      const parsed = JSON.parse(text);
      let items = [];
      if (Array.isArray(parsed)) items = parsed;
      else if (parsed && Array.isArray(parsed.employees)) items = parsed.employees;
      else if (parsed && parsed.employee && typeof parsed.employee === 'object') items = [parsed.employee];
      else if (parsed && typeof parsed.name === 'string') items = [parsed];
      if (!items.length) { notify('导入失败：没有找到员工数据', 'error'); return; }
      if (isHost) {
        hostCommand('library.import', { items })
          .then(res => {
            applyHostResult(res);
            const count = (res.result && res.result.imported) || 0;
            notify(`已导入 ${count} 位员工`, 'success');
          })
          .catch(e => notify((e && e.message) || '导入失败', 'error'));
        return;
      }
      setState(prev => {
        const now = Date.now();
        const names = new Set(prev.employees.map(e => e.name));
        const added = [];
        for (const raw of items) {
          if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name.trim()) continue;
          let name = raw.name.trim();
          if (names.has(name)) {
            let n = 1; let candidate = `${name}（导入）`;
            while (names.has(candidate)) { n += 1; candidate = `${name}（导入 ${n}）`; }
            name = candidate;
          }
          names.add(name);
          const skills = Array.isArray(raw.skills) ? raw.skills.filter(s => typeof s === 'string') : [];
          const memory = Array.isArray(raw.memory)
            ? raw.memory.filter(m => m && typeof m.text === 'string' && m.text.trim()).map(m => ({ id: uid('mem'), text: m.text.trim(), updatedAt: now }))
            : [];
          const model = raw.model && typeof raw.model === 'object'
            ? { provider: String(raw.model.provider || ''), model: String(raw.model.model || ''), reasoningEffort: String(raw.model.reasoningEffort || '') }
            : { provider: '', model: '', reasoningEffort: '' };
          added.push({
            id: uid('emp'), handle: typeof raw.handle === 'string' ? raw.handle : '', name,
            title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '团队成员',
            color: typeof raw.color === 'string' && raw.color ? raw.color : EMP_COLORS[(prev.employees.length + added.length) % EMP_COLORS.length],
            avatar: typeof raw.avatar === 'string' && raw.avatar.startsWith('data:image/') ? raw.avatar : '',
            soul: typeof raw.soul === 'string' ? raw.soul : '',
            model, skills, memory, createdAt: now, updatedAt: now,
          });
        }
        if (!added.length) return prev;
        setTimeout(() => notify(`已导入 ${added.length} 位员工`, 'success'), 0);
        return { ...prev, employees: [...prev.employees, ...added] };
      });
    } catch (e) {
      notify('导入失败：文件不是有效的员工数据包（JSON）', 'error');
    }
  };

  const resetDemo = () => {
    if (isHost) {
      hostCommand('state.reset', {})
        .then(res => {
          applyHostResult(res);
          setResetOpen(false);
          notify('已重置为演示数据（Host 存储）', 'success');
        })
        .catch(e => notify((e && e.message) || '重置失败', 'error'));
      return;
    }
    try { window.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    setState(createSeedState());
    setResetOpen(false);
    notify('已重置为演示数据', 'success');
  };

  const view = ['rooms', 'employees', 'projects'].includes(state.activeView) ? state.activeView : 'rooms';
  const tabs = [
    { id: 'rooms', label: '群聊', icon: 'chat' },
    { id: 'employees', label: '员工库', icon: 'users' },
    { id: 'projects', label: '项目', icon: 'folder' },
  ];

  return h(React.Fragment, null,
    h('style', null, CSS),
    h('div', { className: 'crew-root', 'data-crew-version': APP_VERSION, 'data-crew-mode': mode },
      h('header', { className: 'crew-topbar' },
        h('div', { className: 'crew-brand' },
          h('div', { className: 'crew-brand-mark' }, h(Icon, { name: 'crew', size: 17, strokeWidth: 2 })),
          h('div', { className: 'crew-brand-text' },
            h('span', { className: 'crew-brand-title' }, 'Crew'),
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
        h('div', { className: 'crew-top-actions' },
          h('span', {
            className: 'crew-mode-pill',
            title: isHost
              ? 'E1 Host 持久化：数据保存在隔离开发实例的 DSH_HOME/dsh-crew/state.json；演示回复仍为脚本，不调用模型'
              : 'UI 交互原型：不调用模型，数据保存在浏览器本地（未连接 Host 存储）',
          },
            h('span', { className: 'crew-dot' }), isHost ? 'Host 持久化 · 本地' : 'UI 演示 · 本地数据',
          ),
          h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: () => setResetOpen(true), title: '清空演示数据并恢复到初始状态' },
            h(Icon, { name: 'rotate', size: 13 }), '重置演示数据'),
        ),
      ),
      view === 'rooms'
        ? h(RoomsView, {
          state, notify, onSelectRoom: selectRoom, onCreateRoom: createRoom,
          onSendMessage: sendMessage, onSaveTask: saveTask, onDeleteTask: deleteTask, onSaveRoom: saveRoom,
        })
        : view === 'employees'
          ? h(EmployeesView, {
            state, notify, onSaveEmployee: saveEmployee, onDeleteEmployee: deleteEmployee,
            onExportEmployee: exportEmployee, onExportAll: exportAll, onImportText: importText,
          })
          : h(ProjectsView, { state }),
    ),
    h('div', { className: 'crew-toasts', 'aria-live': 'polite' },
      toasts.map(t => h('div', { key: t.id, className: `crew-toast ${t.tone || 'info'}` },
        h('span', { className: 'crew-toast-dot' }), h('span', null, t.message),
      )),
    ),
    resetOpen ? h(Modal, {
      title: '重置演示数据？', subtitle: '会恢复到初始的 4 位员工、2 个群聊和示例任务卡。',
      onClose: () => setResetOpen(false), width: 440,
      footer: h(React.Fragment, null,
        h('button', { type: 'button', className: 'crew-btn', onClick: () => setResetOpen(false) }, '取消'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-danger', onClick: resetDemo }, '确认重置'),
      ),
    }, h('div', { className: 'crew-confirm-text' }, isHost
      ? '你在 Host 持久化模式里做过的修改（新建的员工、群聊、任务卡、消息）都会被清空，并恢复为初始演示数据。只影响这个隔离开发实例的 DSH_HOME/dsh-crew/state.json，不会影响日常 DSH、真实项目目录或任何模型账号。'
      : '你在演示模式里做过的修改（新建的员工、群聊、任务卡、消息）都会被清空，只影响当前浏览器里的演示数据，不会影响 DSH 的任何会话或真实项目。')) : null,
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
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const host = await hostGetState();
      if (cancelled) return;
      if (host) setBoot({ mode: 'host', state: host.state, rev: host.rev || 0 });
      else setBoot({ mode: 'demo', state: loadState(), rev: 0 });
    })();
    return () => { cancelled = true; };
  }, []);
  if (!boot) {
    return h(React.Fragment, null,
      h('style', null, CSS),
      h('div', { className: 'crew-root', 'data-crew-version': APP_VERSION, 'data-crew-mode': 'loading' },
        h('div', { className: 'crew-boot' }, h('span', { className: 'crew-spinner' }), h('span', null, '正在连接 Crew Host 存储…')),
      ),
    );
  }
  return h(CrewErrorBoundary, { key: boot.mode }, h(App, { mode: boot.mode, initialState: boot.state, initialRev: boot.rev }));
}

function CrewPanel() {
  return h(CrewErrorBoundary, null, h(CrewBootstrap));
}

function CrewSidebarIcon({ size = 16 } = {}) {
  return h(Icon, { name: 'crew', size: size || 16, strokeWidth: 1.9 });
}

module.exports = {
  inject: ['slots'],
  apply(ctx) {
    ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'crew' }, CrewPanel));
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: 'crew', order: 15, label: 'Crew' }, CrewSidebarIcon));
  },
};
