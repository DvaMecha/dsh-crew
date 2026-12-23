// ── Employee library view + editor drawer ──────────────────────────────────
const EMP_COLORS = ['#3b82f6', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b', '#06b6d4', '#ef4444'];

function EmployeesView({ state, notify, onSaveEmployee, onDeleteEmployee, onExportEmployee, onExportAll, onImportText, onSaveCustomSkill, onDeleteCustomSkill, liveCatalog = false, hostMode = false, onRefreshModels = null }) {
  const { employees } = state;
  const [editing, setEditing] = useState(null); // { employee: object|null }
  const [skillsOpen, setSkillsOpen] = useState(false);
  const fileRef = useRef(null);
  const activeRoom = (state.rooms || []).find(r => r.id === state.activeRoomId) || (state.rooms || [])[0] || null;
  const activeCwd = activeRoom ? String(activeRoom.workspacePath || '') : '';
  const available = employees.filter(modelAvailable).length;
  const unavailable = employees.length - available;
  const totalModels = MODEL_CATALOG.reduce((n, g) => n + (Array.isArray(g.models) ? g.models.length : 0), 0);
  const refreshModels = () => {
    if (!onRefreshModels) return;
    Promise.resolve(onRefreshModels()).then(ok => notify(ok ? '模型目录已刷新' : '暂时无法读取 DSH 模型目录，请稍后重试', ok ? 'success' : 'error'));
  };

  const onFile = e => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      // R22: Host mode is bounded by the actual UTF-8 byte length of the
      // /command JSON body (4 MiB), not the local demo FileReader limit.
      const HOST_IMPORT_BODY_MAX = 4 * 1024 * 1024;
      const DEMO_IMPORT_FILE_MAX = 2 * 1024 * 1024;
      if (!hostMode && file.size > DEMO_IMPORT_FILE_MAX) {
        notify('导入文件过大（本地演示上限 2MB；连接 Host 后按 4MB 命令体上限判断）', 'error');
      } else if (hostMode && file.size > 8 * 1024 * 1024) {
        notify('导入文件过大：文件本身已超过 8MB，明显超出 Host 的 4MB 命令体上限，请拆分后导入', 'error');
      } else {
        const reader = new FileReader();
        reader.onload = () => {
          const text = String(reader.result || '');
          if (!hostMode) { onImportText(text); return; }
          let parsed;
          try { parsed = JSON.parse(text); } catch { onImportText(text); return; }
          const commandBody = JSON.stringify({ command: 'library.importPackage', payload: { payload: parsed } });
          const bytes = new TextEncoder().encode(commandBody).length;
          if (bytes > HOST_IMPORT_BODY_MAX) {
            notify(`导入包过大：序列化后的 Host 命令体约 ${(bytes / 1024 / 1024).toFixed(2)}MB，超过 4MB 上限；本次未提交，请拆分后导入`, 'error');
            return;
          }
          onImportText(text);
        };
        reader.onerror = () => notify('读取文件失败', 'error');
        reader.readAsText(file, 'utf-8');
      }
    }
    e.target.value = '';
  };

  return h('div', { className: 'crew-view' },
    h('div', { className: 'crew-view-head' },
      h('div', null,
        h('div', { className: 'crew-view-title' }, '员工库'),
        h('div', { className: 'crew-view-sub' }, '整个员工库就是你的公司；群聊按任务临时拉人。给员工写下岗位和技能标签，他们会自己从 DSH 技能库中寻找并加载合适的技能。'),
      ),
    h('div', { className: 'crew-view-actions' },
      h('input', { ref: fileRef, type: 'file', accept: '.json,application/json', style: { display: 'none' }, onChange: onFile }),
      h('button', { type: 'button', className: 'crew-btn', onClick: () => setSkillsOpen(true), title: '查看 DSH 技能库与 Crew 自定义技能包' },
        h(Icon, { name: 'sparkle', size: 14 }), '技能库'),
      onRefreshModels ? h('button', { type: 'button', className: 'crew-btn', onClick: refreshModels, title: '重新读取 DSH 实时模型目录（登录 DeepSeek 账号后目录也会自动刷新）' },
        h(Icon, { name: 'rotate', size: 14 }), '刷新模型') : null,
        h('button', { type: 'button', className: 'crew-btn', onClick: () => { if (fileRef.current) fileRef.current.click(); }, title: '从员工数据包导入（.json；支持 Crew v1/v2 与 RS 旧员工包）' },
          h(Icon, { name: 'upload', size: 14 }), '导入'),
        h('button', { type: 'button', className: 'crew-btn', onClick: onExportAll, disabled: employees.length === 0, title: '导出全部员工数据包（不含密钥）' },
          h(Icon, { name: 'download', size: 14 }), '导出全部'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: () => setEditing({ employee: null }) },
          h(Icon, { name: 'plus', size: 14 }), '新建员工'),
      ),
    ),
    h('div', { className: 'crew-emp-count' },
      `共 ${employees.length} 位员工 · ${available} 位模型可用 · ${unavailable} 位模型不可用或调用故障（头像已置灰） · 当前模型目录${liveCatalog ? '来自 DSH 实时配置' : '为演示数据'}${liveCatalog && totalModels === 0 ? ' · 暂未发现可用模型：请登录 DeepSeek 账号或配置模型供应商，登录后会自动刷新' : ''}`,
    ),
    employees.length === 0
      ? h(EmptyState, { icon: 'users', title: '员工库还是空的' }, '点击「新建员工」创建第一位数字员工。')
      : h('div', { className: 'crew-emp-grid' },
        employees.map(emp => {
          const st = modelStatus(emp.model);
          const ok = modelAvailable(emp);
          const reason = modelUnavailableReason(emp);
          const soulPreview = String(emp.soul || '').replace(/[#*`>\-]/g, '').replace(/\s+/g, ' ').trim();
          return h('button', {
            key: emp.id, type: 'button', className: 'crew-emp-card' + (ok ? '' : ' off'),
            onClick: () => setEditing({ employee: emp }), title: ok ? `编辑 ${emp.name}` : `${emp.name} · ${reason}`,
          },
            h('div', { className: 'crew-emp-top' },
              h(Avatar, { emp, size: 58, dim: !ok, badge: true }),
              h('div', { className: 'crew-emp-ident' },
                h('div', { className: 'crew-emp-name' }, emp.name),
                h('div', { className: 'crew-emp-title' }, emp.title || '团队成员'),
              ),
              !ok ? h(Chip, { tone: 'danger', title: reason }, '离线') : null,
            ),
            h('div', { className: 'crew-emp-soul' }, soulPreview || '还没有写人设。'),
            h('div', { className: 'crew-emp-skills' },
              cleanSkillTagsClient(emp.skillTags).length === 0
                ? h('span', { className: 'crew-helper' }, '未设置技能标签')
                : cleanSkillTagsClient(emp.skillTags).slice(0, 5).map(tag => h(Chip, { key: tag, outline: true, title: `技能标签：${tag}` }, tag)),
              cleanSkillTagsClient(emp.skillTags).length > 5 ? h(Chip, { outline: true }, `+${cleanSkillTagsClient(emp.skillTags).length - 5}`) : null,
            ),
            h('div', { className: 'crew-emp-foot' },
              h('span', { className: 'crew-model-badge' + (ok ? '' : ' off'), title: ok ? `${st.providerName} / ${st.modelName}` : reason },
                h(Icon, { name: 'sparkle', size: 11 }),
                ok ? `${st.providerName} · ${st.modelName}` : '模型不可用',
              ),
              h('span', { style: { flex: 'none' } }, `记忆 ${memoryCharCount(memoryTextOf(emp))}/${memoryCapacityOf(emp)} 字符`),
            ),
          );
        }),
        h('button', {
          type: 'button', onClick: () => setEditing({ employee: null }),
          style: {
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', minHeight: '150px',
            borderRadius: '15px', border: '1px dashed var(--dsw-alias-border-l2)', background: 'transparent',
            color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', fontSize: '12.5px',
          },
        }, h(Icon, { name: 'plus', size: 15 }), '新建员工'),
      ),
    editing ? h(EmployeeEditor, {
      key: editing.employee ? editing.employee.id : 'new-employee',
    employee: editing.employee, employees, notify,
      onRefreshModels,
      onOpenSkills: () => setSkillsOpen(true),
      onClose: () => setEditing(null),
      onSave: (draft, isNew) => onSaveEmployee(draft, isNew),
      onDelete: id => { onDeleteEmployee(id); setEditing(null); },
      onExport: emp => onExportEmployee(emp),
    }) : null,
    skillsOpen ? h(SkillLibraryModal, {
      state, hostMode, notify: notify || (() => {}),
      onSaveCustomSkill, onDeleteCustomSkill, onClose: () => setSkillsOpen(false), activeCwd,
    }) : null,
  );
}

function EmployeeEditor({ employee, employees, notify, onClose, onSave, onDelete, onExport, onRefreshModels = null, onOpenSkills = null }) {
  // R24 re-review: `persisted` is our local baseline of the last confirmed
  // server version. After creating a new employee while the user keeps typing,
  // later saves update that same id instead of creating duplicates; the dirty
  // check keeps the drawer open so post-submit edits are never lost.
  const [persisted, setPersisted] = useState(() => employee || null);
  const isNew = !persisted;
  const [draft, setDraft] = useState(() => {
    if (employee) {
      return {
        id: employee.id,
        name: employee.name || '',
        title: employee.title || '',
        color: employee.color || EMP_COLORS[0],
        avatar: employee.avatar || '',
        soul: employee.soul || '',
        model: { provider: employee.model && employee.model.provider, model: employee.model && employee.model.model, reasoningEffort: (employee.model && employee.model.reasoningEffort) || '' },
        skillTags: cleanSkillTagsClient(employee.skillTags),
        memory: memoryTextOf(employee),
        memoryCapacity: memoryCapacityOf(employee),
      };
    }
     return {
       id: '', name: '', title: '', color: EMP_COLORS[employees.length % EMP_COLORS.length],
      avatar: '', soul: '',
      model: (() => {
        const g = Array.isArray(MODEL_CATALOG) ? MODEL_CATALOG[0] : null;
        const m = g && Array.isArray(g.models) ? g.models[0] : null;
        return { provider: g ? g.id : '', model: m ? m.id : '', reasoningEffort: 'medium' };
      })(),
      skillTags: [], memory: '', memoryCapacity: DEFAULT_MEMORY_CAPACITY,
    };
  });
  const [error, setError] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // If a new-employee drawer was opened before account login (empty catalog)
  // and the live DSH catalog later arrives, bind the default account model
  // automatically so the options are immediately visible. Existing employees
  // are never silently rebound by a catalog refresh.
  useEffect(() => {
    if (!isNew || saving) return;
    if (draft.model && draft.model.provider) return;
    const g = Array.isArray(MODEL_CATALOG) ? MODEL_CATALOG.find(x => x && Array.isArray(x.models) && x.models.length > 0) : null;
    if (!g || !g.models[0]) return;
    const first = g.models[0];
    setDraft(d => (d.model && d.model.provider) ? d : { ...d, model: { provider: g.id, model: first.id, reasoningEffort: (d.model && d.model.reasoningEffort) || 'medium' } });
  }, [isNew, saving, MODEL_CATALOG.length, draft.model && draft.model.provider]);
  const avatarInputRef = useRef(null);
  const st = modelStatus(draft.model);
  const ok = st.ok;
  const group = MODEL_CATALOG.find(g => g.id === draft.model.provider);
  const groupModels = group && Array.isArray(group.models) ? group.models : [];
  const providerKnown = Boolean(group);
  const modelKnown = Boolean(group && group.models.some(m => m.id === draft.model.model));
  const set = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  const setModelField = (key, value) => setDraft(d => ({ ...d, model: { ...d.model, [key]: value } }));
  const changeProvider = providerId => {
    const g = MODEL_CATALOG.find(x => x.id === providerId);
    setDraft(d => ({ ...d, model: { ...d.model, provider: providerId, model: g && g.models[0] ? g.models[0].id : d.model.model } }));
  };
  const memoryText = String(draft.memory || '');
  const memoryUsed = memoryCharCount(memoryText);
  const memoryCapacity = Number(draft.memoryCapacity);
  const memoryOver = Number.isFinite(memoryCapacity) && memoryUsed > memoryCapacity;
  const onAvatarFile = e => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      if (!/^image\//.test(file.type)) notify('请选择图片文件', 'error');
      else if (file.size > 900 * 1024) notify('演示原型头像请小于 900KB', 'error');
      else {
        const reader = new FileReader();
        reader.onload = () => set('avatar', String(reader.result || ''));
        reader.onerror = () => notify('读取图片失败', 'error');
        reader.readAsDataURL(file);
      }
    }
    e.target.value = '';
  };
   const submit = async () => {
     if (!draft.name.trim()) { setError('请填写员工姓名'); return; }
     if (isNew && !/^[A-Za-z][A-Za-z0-9]*$/.test(String(draft.id || '').trim())) {
       setError('员工 ID 必须以英文字母开头，且只能包含英文字母或数字'); return;
     }
     if (isNew && employees.some(e => e.id === String(draft.id || '').trim())) {
       setError('员工 ID 已存在，请换一个 ID'); return;
     }
    if (saving) return;
    const memory = memoryText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    const capacity = Number(draft.memoryCapacity);
    if (!Number.isInteger(capacity) || capacity < MEMORY_MIN_CAPACITY || capacity > MEMORY_MAX_CAPACITY) {
      setError(`记忆容量需为 ${MEMORY_MIN_CAPACITY}–${MEMORY_MAX_CAPACITY} 之间的整数（字符数）`);
      return;
    }
    const used = memoryCharCount(memory);
    if (used > capacity) {
      setError(`记忆内容超出容量：已用 ${used} 字符 / 容量 ${capacity} 字符，超出 ${used - capacity} 字符。请精简内容或提高容量后再保存。`);
      return;
    }
     const clean = {
       ...draft,
       id: String(draft.id || '').trim(),
      name: draft.name.trim(),
      title: draft.title.trim() || '团队成员',
      soul: draft.soul.trim(),
      skillTags: cleanSkillTagsClient(draft.skillTags),
      memory,
      memoryCapacity: capacity,
    };
    const normalizeForCompare = d => JSON.stringify({
      name: String(d.name || '').trim(), title: String(d.title || '').trim() || '团队成员', color: String(d.color || ''),
      avatar: String(d.avatar || ''), soul: String(d.soul || '').trim(),
      model: { provider: String(d.model && d.model.provider || ''), model: String(d.model && d.model.model || ''), reasoningEffort: String(d.model && d.model.reasoningEffort || '') },
      skillTags: cleanSkillTagsClient(d.skillTags),
      memory: String(d.memory || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim(),
      memoryCapacity: Number(d.memoryCapacity),
    });
    const submittedSnapshot = normalizeForCompare(clean);
    const base = persisted;
    let result
    let savedPatch = null;
    setError(''); setSaveNotice(''); setSaving(true);
    try {
      if (base) {
      // R05: send only changed fields. A profile-only edit must not resubmit a
      // stale memory snapshot; a real memory edit carries the version it was
      // based on so the Host can reject a concurrent append.
      const patch = { id: base.id };
      if (clean.name !== (base.name || '')) patch.name = clean.name;
      if (clean.title !== (base.title || '')) patch.title = clean.title;
      if (clean.color !== (base.color || '')) patch.color = clean.color;
      if (clean.avatar !== (base.avatar || '')) patch.avatar = clean.avatar;
      if (clean.soul !== (base.soul || '')) patch.soul = clean.soul;
      const om = base.model || {};
      if (String(om.provider || '') !== String(clean.model.provider || '') || String(om.model || '') !== String(clean.model.model || '') || String(om.reasoningEffort || '') !== String(clean.model.reasoningEffort || '')) {
        patch.model = clean.model;
      }
      const oldTags = cleanSkillTagsClient(base.skillTags);
      if (oldTags.length !== clean.skillTags.length || oldTags.some((t, i) => t !== clean.skillTags[i])) patch.skillTags = clean.skillTags;
      const oldMemory = memoryTextOf(base);
      const oldCapacity = memoryCapacityOf(base);
      if (clean.memory !== oldMemory) {
        patch.memory = clean.memory;
        patch.expectedMemoryUpdatedAt = base.memoryUpdatedAt;
        patch.expectedMemoryVersion = Number.isInteger(base.memoryVersion) && base.memoryVersion >= 0 ? base.memoryVersion : 0;
      }
      if (capacity !== oldCapacity) patch.memoryCapacity = capacity;
      savedPatch = patch;
      result = await onSave(patch, false);
      } else {
        result = await onSave(clean, true);
      }
      if (result && result.ok === true) {
        if (result.employee) setPersisted(result.employee);
        else if (base) {
          const next = { ...base, ...(savedPatch || {}) };
          if (savedPatch && savedPatch.memory !== undefined) {
            next.memoryUpdatedAt = Math.max(Date.now(), Number(base.memoryUpdatedAt || 0) + 1);
            next.memoryVersion = (Number.isInteger(base.memoryVersion) && base.memoryVersion >= 0 ? base.memoryVersion : 0) + 1;
          }
          setPersisted(next);
        } else if (result.id) {
          setPersisted({ ...clean, id: result.id, memoryUpdatedAt: Date.now(), memoryVersion: 0 });
        }
        if (normalizeForCompare(draftRef.current) === submittedSnapshot) onClose();
        else setSaveNotice(base
          ? '已保存提交时的内容；保存期间的新修改尚未保存，请再次保存。'
          : '已创建并保存提交时的内容；保存期间的新修改尚未保存，请再次保存（将更新同一位员工）。');
      }
    } catch (e) { setError((e && e.message) || '保存失败'); } finally { setSaving(false); }
  };
  const previewEmp = { name: draft.name || '新', color: draft.color, avatar: draft.avatar };

  return h(Modal, {
    title: isNew ? '新建员工' : `编辑员工 · ${(persisted && persisted.name) || employee.name}`,
    subtitle: '人设、记忆和技能标签属于员工本人，会跟着他去任何项目；项目知识留在项目工作区。',
    onClose: () => { if (!saving) onClose(); }, drawer: true,
    footer: h(React.Fragment, null,
    !isNew ? h('button', {
      type: 'button', className: 'crew-btn crew-btn-danger', onClick: () => { if (confirmDel) onDelete(persisted.id); else setConfirmDel(true); },
      }, h(Icon, { name: 'trash', size: 13 }), confirmDel ? '再点一次确认删除' : '删除员工') : null,
      h('span', { className: 'crew-spacer' }),
    !isNew ? h('button', { type: 'button', className: 'crew-btn crew-btn-ghost', onClick: () => onExport(persisted), title: '导出为员工数据包（.json）' }, h(Icon, { name: 'download', size: 13 }), '导出') : null,
      h('button', { type: 'button', className: 'crew-btn', onClick: () => { if (!saving) onClose(); }, disabled: saving }, '取消'),
      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: submit, disabled: saving }, h(Icon, { name: 'check', size: 14 }), saving ? '保存中…' : (isNew ? '创建员工' : '保存')),
    ),
  },
    saveNotice ? h('div', { className: 'crew-warnbox' },
      h(Icon, { name: 'alert', size: 14 }),
      h('div', null, saveNotice),
    ) : null,
    h('div', { className: 'crew-avatar-editor' },
      h(Avatar, { emp: previewEmp, size: 68, dim: !ok, badge: true }),
      h('div', { className: 'crew-avatar-editor-main' },
        h('div', { className: 'crew-avatar-editor-main', style: { gap: '4px' } },
          h('div', { className: 'crew-row', style: { flexWrap: 'wrap' } },
            h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: () => { if (avatarInputRef.current) avatarInputRef.current.click(); } }, h(Icon, { name: 'upload', size: 12 }), '更换头像'),
            draft.avatar ? h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: () => set('avatar', '') }, '移除头像') : null,
            h('input', { ref: avatarInputRef, type: 'file', accept: 'image/*', style: { display: 'none' }, onChange: onAvatarFile }),
          ),
          h('div', { className: 'crew-row', style: { gap: '6px', marginTop: '4px', flexWrap: 'wrap' } },
            h('span', { className: 'crew-helper' }, '头像底色'),
            EMP_COLORS.map(c => h('button', {
              key: c, type: 'button', title: c, onClick: () => set('color', c),
              style: {
                width: '19px', height: '19px', borderRadius: '50%', background: c, cursor: 'pointer', padding: 0,
                border: draft.color === c ? '2px solid var(--dsw-alias-label-primary)' : '2px solid transparent',
                boxShadow: draft.color === c ? '0 0 0 1px var(--dsw-alias-bg-layer-1) inset' : 'none',
              },
            })),
          ),
        ),
        h('div', { className: 'crew-helper' }, ok ? `模型可用 · ${st.providerName} / ${st.modelName}` : `已置灰：${st.reason}`),
      ),
    ),
     h('div', { className: 'crew-form-grid' },
       h('div', { className: 'crew-field' },
         h('label', { className: 'crew-field-label' }, '员工 ID', h('small', null, isNew ? '必填 · 英文字母开头，仅英文或数字' : '创建后不可修改')),
         h('input', {
           className: 'crew-input', value: draft.id || '', readOnly: !isNew,
           placeholder: '例如：eula01',
           onChange: e => { if (isNew) { set('id', e.target.value); if (error) setError(''); } },
           style: error && isNew ? { borderColor: 'var(--dsw-alias-state-error-primary)' } : undefined,
         }),
       ),
       h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '姓名', h('small', null, '必填')),
        h('input', { className: 'crew-input', value: draft.name, placeholder: '例如：优菈', onChange: e => { set('name', e.target.value); if (error) setError(''); }, style: error ? { borderColor: 'var(--dsw-alias-state-error-primary)' } : undefined }),
        error ? h('div', { className: 'crew-helper', style: { color: 'var(--dsw-alias-state-error-primary)' } }, error) : null,
      ),
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '岗位 / 头衔'),
        h('input', { className: 'crew-input', value: draft.title, placeholder: '例如：前端工程师 · 需求分析', onChange: e => set('title', e.target.value) }),
      ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label', style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
        '技能标签',
        h('small', null, `最多 ${SKILL_TAG_MAX} 个 · 员工据此自主选技能`),
        onOpenSkills ? h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: onOpenSkills, title: '查看 DSH 技能库 / 管理自定义技能包（专业用户）' }, h(Icon, { name: 'sparkle', size: 12 }), '技能库 / 自定义技能包') : null,
      ),
      h(SkillTagInput, { value: draft.skillTags, onChange: tags => set('skillTags', tags) }),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '灵魂 · 人设与性格', h('small', null, '进入该员工 Agent 的专属 system prompt')),
      h('textarea', { className: 'crew-textarea', rows: 9, value: draft.soul, onChange: e => set('soul', e.target.value), placeholder: '他是谁、性格与说话方式、擅长什么、工作原则…' }),
      h('div', { className: 'crew-helper' }, '这份正文只属于该员工；不要把某个项目的业务细节写进人设。'),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label', style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } }, '模型绑定', h('small', null, '来源：DSH 实时模型目录（连接 Host 时读取；不可用时置灰）'),
        onRefreshModels ? h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: () => { Promise.resolve(onRefreshModels()).then(ok => notify(ok ? '模型目录已刷新' : '暂时无法读取模型目录，请稍后重试', ok ? 'success' : 'error')); } }, h(Icon, { name: 'rotate', size: 12 }), '刷新模型目录') : null),
      h('div', { className: 'crew-form-grid three' },
        h('select', { className: 'crew-select', value: draft.model.provider || '', onChange: e => changeProvider(e.target.value), 'aria-label': '模型供应商' },
        !providerKnown ? h('option', { value: draft.model.provider || '' }, draft.model.provider ? `${draft.model.provider}（不可用）` : '尚未绑定模型') : null,
          MODEL_CATALOG.map(g => h('option', { key: g.id, value: g.id }, g.name)),
        ),
        h('select', { className: 'crew-select', value: draft.model.model || '', onChange: e => setModelField('model', e.target.value), 'aria-label': '模型' },
        !modelKnown ? h('option', { value: draft.model.model || '' }, draft.model.model ? `${draft.model.model}（不可用）` : '尚未绑定') : null,
          groupModels.map(m => h('option', { key: m.id, value: m.id }, m.name)),
        ),
        h('select', { className: 'crew-select', value: draft.model.reasoningEffort || '', onChange: e => setModelField('reasoningEffort', e.target.value), 'aria-label': '推理强度' },
          REASONING_OPTIONS.map(o => h('option', { key: o.id, value: o.id }, o.name)),
        ),
      ),
      ok
        ? h('div', { className: 'crew-helper' }, `绑定 ${st.providerName} / ${st.modelName}${draft.model.reasoningEffort ? ' · 推理强度 ' + draft.model.reasoningEffort : ''}。正式版会校验它是否仍在 DSH 当前模型目录中。`)
      : MODEL_CATALOG.length === 0
        ? h('div', { className: 'crew-helper' }, '当前 DSH 模型目录为空：可以保存为未绑定模型的员工（头像置灰，暂不可被 @ 唤起）。请登录 DeepSeek 账号或配置 DSH 的模型供应商；登录后账号默认模型会自动出现在这里，也可点「刷新模型目录」。')
      : h('div', { className: 'crew-warnbox error' },
          h(Icon, { name: 'alert', size: 14 }),
          h('div', null, `模型不可用：${st.reason}。保存后该员工头像会置灰、不能被 @ 唤起；重新选择可用模型即可恢复。`),
        ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '长期记忆文件', h('small', null, `${memoryUsed} / ${Number.isFinite(memoryCapacity) ? memoryCapacity : '?'} 字符 · 员工可自己用工具维护`)),
      h('div', { className: 'crew-form-grid' },
        h('div', { className: 'crew-field', style: { marginTop: 0 } },
          h('label', { className: 'crew-field-label' }, '记忆容量（字符）'),
          h('input', {
            type: 'number', className: 'crew-input', min: MEMORY_MIN_CAPACITY, max: MEMORY_MAX_CAPACITY, step: 500,
            value: draft.memoryCapacity,
            onChange: e => set('memoryCapacity', e.target.value === '' ? '' : Number(e.target.value)),
            'aria-label': '记忆容量（字符）',
          }),
        ),
        h('div', { className: 'crew-helper', style: { alignSelf: 'end', paddingBottom: 8 } }, `默认 ${DEFAULT_MEMORY_CAPACITY} 字符，可按员工调高或调低；写入超出容量会被拒绝，不会静默截断。`),
      ),
      h('textarea', {
        className: 'crew-textarea', rows: 10, value: draft.memory, style: { marginTop: 10 },
        placeholder: '这是员工自己的长期记忆文件，会跨项目 / 群聊携带。\n\n只记长期有效的事实、偏好、教训和导航指针；项目正文留在 .project/。',
        onChange: e => set('memory', e.target.value), 'aria-label': '员工长期记忆文件',
      }),
      memoryOver
        ? h('div', { className: 'crew-warnbox' }, h(Icon, { name: 'alert', size: 14 }),
          h('div', null, `记忆内容超出容量${Number.isFinite(memoryCapacity) ? ` ${memoryUsed - memoryCapacity} 字符` : ''}：请精简记忆，或提高记忆容量后再保存。`))
        : null,
      h('div', { className: 'crew-helper' }, '员工通过 crew_memory_read / crew_memory_write 读取、重写（整理压缩）或追加自己的记忆文件；Host 模式中每位员工对应 $DSH_HOME/dsh-crew/memories/<员工id>.md，这里是同一个人工查看/编辑入口。'),
    ),
  );
}
