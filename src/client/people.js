// ── Employee library view + editor drawer ──────────────────────────────────
const EMP_COLORS = ['#3b82f6', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b', '#06b6d4', '#ef4444'];

function EmployeesView({ state, notify, onSaveEmployee, onDeleteEmployee, onExportEmployee, onExportAll, onImportText, onSaveCustomSkill, onDeleteCustomSkill, liveCatalog = false, hostMode = false, onRefreshModels = null }) {
  const { employees } = state;
  const [editing, setEditing] = useState(null); // { employee: object|null }
  const [creating, setCreating] = useState(false);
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
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: () => setCreating(true) },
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
          type: 'button', onClick: () => setCreating(true),
          style: {
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', minHeight: '150px',
            borderRadius: '15px', border: '1px dashed var(--dsw-alias-border-l2)', background: 'transparent',
            color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', fontSize: '12.5px',
          },
        }, h(Icon, { name: 'plus', size: 15 }), '新建员工'),
      ),
    creating ? h(QuickCreateEmployee, {
      employees, notify, hostMode,
      onClose: () => setCreating(false),
      onSave: (draft, isNew) => onSaveEmployee(draft, isNew),
    }) : null,
    editing ? h(EmployeeEditor, {
      key: editing.employee ? editing.employee.id : 'new-employee',
    employee: editing.employee, employees, notify, hostMode,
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

// Lightweight create flow for new users: only avatar, ID, nickname, duty
// description and skill tags. Templates and tag chips only fill this local
// draft; nothing is saved until the user presses 创建员工.
function QuickCreateEmployee({ employees, notify, onClose, onSave, hostMode = false }) {
  const [draft, setDraft] = useState(() => ({
    templateId: '',
    id: '', name: '', title: '', soul: '', avatar: '',
    color: EMP_COLORS[employees.length % EMP_COLORS.length],
    skillTags: [],
  }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const avatarInputRef = useRef(null);
  const template = templateById(draft.templateId);
  const set = (key, value) => { setDraft(d => ({ ...d, [key]: value })); if (error) setError(''); };
  const chooseTemplate = t => {
    setDraft(d => t ? applyEmployeeTemplate(d, t) : { ...d, templateId: '' });
    if (error) setError('');
  };
  const onAvatarFile = e => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      if (!/^image\//.test(file.type)) notify('请选择图片文件', 'error');
      else if (file.size > 900 * 1024) notify('头像图片请小于 900KB', 'error');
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
    if (saving) return;
    const message = validateQuickEmployeeDraft(draft, employees);
    if (message) { setError(message); return; }
    const clean = buildQuickEmployeeDraft(draft, {
      employees, palette: EMP_COLORS, catalog: MODEL_CATALOG,
      memoryCapacity: DEFAULT_MEMORY_CAPACITY, skillTagMax: SKILL_TAG_MAX,
    });
    setError(''); setSaving(true);
    try {
      const result = await onSave(clean, true);
      if (result && result.ok === true) { onClose(); return; }
      setError('保存失败，填写内容已保留；请查看提示后重试。');
    } catch (e) {
      setError((e && e.message) || '保存失败，填写内容已保留');
    } finally {
      setSaving(false);
    }
  };
  const previewEmp = { name: draft.name || '新', color: draft.color, avatar: draft.avatar };
  const suggestions = quickTagSuggestions(template, draft.skillTags);

  return h(Modal, {
    title: '新建员工', width: 620,
    subtitle: '填好 ID 和昵称就能创建；其余都可以先留空，之后在员工资料里继续完善。',
    onClose: () => { if (!saving) onClose(); },
    footer: h(React.Fragment, null,
      h('span', { className: 'crew-helper', style: { marginRight: 'auto' } }, '只有 ID 和昵称必填'),
      h('button', { type: 'button', className: 'crew-btn', disabled: saving, onClick: () => { if (!saving) onClose(); } }, '取消'),
      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', disabled: saving, onClick: submit },
        h(Icon, { name: 'check', size: 14 }), saving ? '创建中…' : '创建员工'),
    ),
  },
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '从模板开始', h('small', null, '可选 · 只填入草稿，不会自动创建')),
      h('div', { className: 'crew-template-chips', role: 'group', 'aria-label': '员工模板' },
        h('button', {
          type: 'button', className: 'crew-template-chip' + (!draft.templateId ? ' active' : ''),
          'aria-pressed': !draft.templateId, onClick: () => chooseTemplate(null),
        }, '自由填写'),
        EMPLOYEE_TEMPLATES.map(t => h('button', {
          key: t.id, type: 'button', className: 'crew-template-chip' + (draft.templateId === t.id ? ' active' : ''),
          'aria-pressed': draft.templateId === t.id, title: `用「${t.label}」模板预填岗位、职责描述和技能标签`,
          onClick: () => chooseTemplate(t),
        }, t.label)),
      ),
    ),
    h('div', { className: 'crew-avatar-editor' },
      h(Avatar, { emp: previewEmp, size: 60, badge: true }),
      h('div', { className: 'crew-avatar-editor-main' },
        h('div', { className: 'crew-row', style: { gap: '6px', flexWrap: 'wrap' } },
          h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: () => { if (avatarInputRef.current) avatarInputRef.current.click(); } },
            h(Icon, { name: 'upload', size: 12 }), draft.avatar ? '更换头像' : '上传头像'),
          draft.avatar ? h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: () => set('avatar', '') }, '移除头像') : null,
          h('input', { ref: avatarInputRef, type: 'file', accept: 'image/*', style: { display: 'none' }, onChange: onAvatarFile }),
        ),
        h('div', { className: 'crew-helper' }, '可选 · 不上传时使用昵称首字和底色'),
      ),
    ),
    h('div', { className: 'crew-form-grid' },
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '员工 ID', h('small', null, '必填')),
        h('input', {
          className: 'crew-input', value: draft.id, placeholder: '例如：eula01', autoComplete: 'off',
          'aria-label': '员工 ID', 'aria-invalid': error && !draft.id.trim() ? 'true' : undefined,
          onChange: e => { setDraft(d => ({ ...d, id: e.target.value })); if (error) setError(''); },
        }),
        h('div', { className: 'crew-helper' }, '英文字母开头，仅英文或数字；创建后不可修改'),
      ),
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '昵称', h('small', null, '必填')),
        h('input', {
          className: 'crew-input', value: draft.name, placeholder: '例如：小禾',
          'aria-label': '昵称', onChange: e => set('name', e.target.value),
        }),
      ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '职责描述', h('small', null, '可选')),
      h('textarea', {
        className: 'crew-textarea', rows: 3, value: draft.soul, 'aria-label': '职责描述',
        placeholder: '这位员工负责什么、擅长什么、怎么配合你？例如：帮我整理会议纪要并跟进待办。',
        onChange: e => set('soul', e.target.value),
      }),
      h('div', { className: 'crew-helper' }, template
        ? `已套用「${template.label}」模板，可随意改写；模板只影响这份草稿。`
        : '会作为员工的人设与职责说明，后续可在员工资料里继续完善。'),
      h(AiPersonaAssist, {
        hostMode, disabled: saving,
        context: { name: draft.name, title: draft.title, duty: draft.soul, skillTags: draft.skillTags },
        onApply: suggestion => {
          setDraft(d => ({ ...d, soul: suggestion.duty, skillTags: mergePersonaSkillTags(d.skillTags, suggestion.skillTags) }));
          if (error) setError('');
        },
      }),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '技能标签', h('small', null, '可选')),
      h(SkillTagInput, {
        value: draft.skillTags, onChange: tags => set('skillTags', tags), suggestions,
      }),
    ),
    error ? h('div', { className: 'crew-warnbox error', role: 'alert' },
      h(Icon, { name: 'alert', size: 14 }),
      h('div', null, error),
    ) : null,
  );
}

function EmployeeEditor({ employee, employees, notify, onClose, onSave, onDelete, onExport, onRefreshModels = null, onOpenSkills = null, hostMode = false }) {
  // R24 re-review: `persisted` is our local baseline of the last confirmed
  // server version. After creating a new employee while the user keeps typing,
  // later saves update that same id instead of creating duplicates; the dirty
  // check keeps the drawer open so post-submit edits are never lost.
  const [persisted, setPersisted] = useState(() => employee || null);
  const isNew = !persisted;
  const [draft, setDraft] = useState(() => {
    if (employee) {
      const initialGroup = MODEL_CATALOG.find(g => g && g.id === (employee.model && employee.model.provider));
      const initialModel = initialGroup && Array.isArray(initialGroup.models)
        ? initialGroup.models.find(m => m && m.id === (employee.model && employee.model.model)) : null;
      const initialReasoning = String(employee.model && employee.model.reasoningEffort || '');
      const initialReasoningOptions = reasoningOptionsForModel(initialModel);
      return {
        id: employee.id,
        name: employee.name || '',
        title: employee.title || '',
        color: employee.color || EMP_COLORS[0],
        avatar: employee.avatar || '',
        soul: employee.soul || '',
        model: {
          provider: employee.model && employee.model.provider,
          model: employee.model && employee.model.model,
          reasoningEffort: initialReasoningOptions.some(option => option.id === initialReasoning) ? initialReasoning : '',
        },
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
        return { provider: g ? g.id : '', model: m ? m.id : '', reasoningEffort: '' };
      })(),
      skillTags: [], memory: '', memoryCapacity: DEFAULT_MEMORY_CAPACITY,
    };
  });
  const [error, setError] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  // Memory details live in a separate dialog over the drawer. The drawer only
  // shows usage, so its normal submit never has to display the memory body.
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryDraft, setMemoryDraft] = useState({ memory: '', memoryCapacity: DEFAULT_MEMORY_CAPACITY });
  const [memoryError, setMemoryError] = useState('');
  const [memorySaving, setMemorySaving] = useState(false);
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
    setDraft(d => (d.model && d.model.provider) ? d : { ...d, model: { provider: g.id, model: first.id, reasoningEffort: '' } });
  }, [isNew, saving, MODEL_CATALOG.length, draft.model && draft.model.provider]);
  const avatarInputRef = useRef(null);
  const st = modelStatus(draft.model);
  const ok = st.ok;
  const group = MODEL_CATALOG.find(g => g.id === draft.model.provider);
  const groupModels = group && Array.isArray(group.models) ? group.models : [];
  const providerKnown = Boolean(group);
  const modelKnown = Boolean(group && group.models.some(m => m.id === draft.model.model));
  const selectedModelInfo = groupModels.find(m => m.id === draft.model.model) || null;
  const reasoningOptions = reasoningOptionsForModel(selectedModelInfo);
  const modelEfforts = selectedModelInfo && selectedModelInfo.reasoning && Array.isArray(selectedModelInfo.reasoning.efforts)
    ? selectedModelInfo.reasoning.efforts.filter(e => e && typeof e.id === 'string' && e.id.trim()) : [];
  const hasReasoningChoice = modelEfforts.length > 0;
  const storedReasoningEffort = String(draft.model.reasoningEffort || '');
  const reasoningEffortSupported = !storedReasoningEffort || modelEfforts.some(option => option.id === storedReasoningEffort);
  const effectiveReasoningEffort = reasoningEffortSupported ? storedReasoningEffort : '';
  const set = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  const setModelField = (key, value) => setDraft(d => ({ ...d, model: { ...d.model, [key]: value } }));
  const changeProvider = providerId => {
    const g = MODEL_CATALOG.find(x => x.id === providerId);
    const nextModel = g && Array.isArray(g.models) ? g.models[0] : null;
    setDraft(d => ({ ...d, model: {
      ...d.model,
      provider: providerId,
      model: nextModel ? nextModel.id : '',
      reasoningEffort: '',
    } }));
  };
  const changeModel = modelId => {
    const nextModel = groupModels.find(m => m.id === modelId) || null;
    setDraft(d => ({ ...d, model: { ...d.model, model: modelId, reasoningEffort: '' } }));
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
     if (!draft.name.trim()) { setError('请填写昵称'); return; }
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
        model: {
          ...draft.model,
          reasoningEffort: effectiveReasoningEffort,
        },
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
  const openMemory = () => {
    if (!persisted) return;
    setMemoryDraft({ memory: memoryTextOf(persisted), memoryCapacity: memoryCapacityOf(persisted) });
    setMemoryError('');
    setMemoryOpen(true);
  };
  const closeMemory = () => { if (!memorySaving) setMemoryOpen(false); };
  const memoryDraftUsed = memoryCharCount(memoryTextOf({ memory: memoryDraft.memory }));
  const memoryDraftCapacity = Number(memoryDraft.memoryCapacity);
  const memoryDraftOver = Number.isFinite(memoryDraftCapacity) && memoryDraftUsed > memoryDraftCapacity;
  const saveMemory = async () => {
    if (memorySaving || !persisted) return;
    const plan = buildMemorySavePatch(persisted, memoryDraft, { min: MEMORY_MIN_CAPACITY, max: MEMORY_MAX_CAPACITY });
    if (plan.error) { setMemoryError(plan.error); return; }
    if (plan.unchanged) {
      setMemoryDraft({ memory: memoryTextOf(persisted), memoryCapacity: memoryCapacityOf(persisted) });
      setMemoryError('');
      setMemoryOpen(false);
      return;
    }
    setMemoryError(''); setMemorySaving(true);
    try {
      const result = await onSave(plan.patch, false);
      if (!result || result.ok !== true) {
        setMemoryError('保存失败，修改已保留。请查看提示后重试；若记忆刚被其他操作更新，请关闭并重新打开员工资料。');
        return;
      }
      // Keep the drawer baseline in sync without touching unsaved profile fields.
      const next = mergeMemorySave(persisted, plan, result.employee);
      setPersisted(next);
      setDraft(d => ({ ...d, memory: memoryTextOf(next), memoryCapacity: memoryCapacityOf(next) }));
      setMemoryError('');
      setMemoryOpen(false);
    } catch (e) {
      setMemoryError((e && e.message) || '保存失败，修改已保留');
    } finally {
      setMemorySaving(false);
    }
  };
  const previewEmp = { name: draft.name || '新', color: draft.color, avatar: draft.avatar };

  return h(React.Fragment, null,
  h(Modal, {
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
           placeholder: '例如：eula01', 'aria-label': '员工 ID',
           onChange: e => { if (isNew) { set('id', e.target.value); if (error) setError(''); } },
           style: error && isNew ? { borderColor: 'var(--dsw-alias-state-error-primary)' } : undefined,
         }),
       ),
       h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '昵称', h('small', null, '必填')),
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
      h('label', { className: 'crew-field-label' }, '职责描述 · 人设与性格', h('small', null, '进入该员工 Agent 的专属 system prompt')),
      h('textarea', { className: 'crew-textarea', rows: 9, value: draft.soul, 'aria-label': '职责描述与人设', onChange: e => set('soul', e.target.value), placeholder: '他是谁、性格与说话方式、擅长什么、工作原则…' }),
      h('div', { className: 'crew-helper' }, '这份正文只属于该员工；不要把某个项目的业务细节写进人设。'),
      h(AiPersonaAssist, {
        hostMode, disabled: saving || memorySaving,
        context: { name: draft.name, title: draft.title, duty: draft.soul, skillTags: draft.skillTags },
        onApply: suggestion => {
          setDraft(d => ({ ...d, soul: suggestion.duty, skillTags: mergePersonaSkillTags(d.skillTags, suggestion.skillTags) }));
        },
      }),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label', style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } }, '模型绑定', h('small', null, '来源：DSH 实时模型目录（连接 Host 时读取；不可用时置灰）'),
        onRefreshModels ? h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: () => { Promise.resolve(onRefreshModels()).then(ok => notify(ok ? '模型目录已刷新' : '暂时无法读取模型目录，请稍后重试', ok ? 'success' : 'error')); } }, h(Icon, { name: 'rotate', size: 12 }), '刷新模型目录') : null),
      h('div', { className: 'crew-form-grid three' },
        h('select', { className: 'crew-select', value: draft.model.provider || '', onChange: e => changeProvider(e.target.value), 'aria-label': '模型供应商' },
        !providerKnown ? h('option', { value: draft.model.provider || '' }, draft.model.provider ? `${draft.model.provider}（不可用）` : '尚未绑定模型') : null,
          MODEL_CATALOG.map(g => h('option', { key: g.id, value: g.id }, g.name)),
        ),
        h('select', { className: 'crew-select', value: draft.model.model || '', onChange: e => changeModel(e.target.value), 'aria-label': '模型' },
        !modelKnown ? h('option', { value: draft.model.model || '' }, draft.model.model ? `${draft.model.model}（不可用）` : '尚未绑定') : null,
          groupModels.map(m => h('option', { key: m.id, value: m.id }, m.name)),
        ),
        hasReasoningChoice
          ? h('select', {
              className: 'crew-select', value: effectiveReasoningEffort,
          onChange: e => setModelField('reasoningEffort', e.target.value), 'aria-label': '推理强度',
            }, reasoningOptions.map(o => h('option', { key: o.id, value: o.id }, o.name)))
          : h('div', { className: 'crew-reasoning-placeholder', role: 'note', 'aria-label': '推理强度' },
              selectedModelInfo && selectedModelInfo.reasoning
                ? `推理强度：${reasoningOptions[0] ? reasoningOptions[0].name : '跟随模型'}（模型仅提供默认行为）`
                : '推理强度：该模型未提供可选设置'),
      ),
      ok
        ? h('div', { className: 'crew-helper' }, `绑定 ${st.providerName} / ${st.modelName}${hasReasoningChoice ? ` · 推理强度 ${reasoningOptions.find(o => o.id === effectiveReasoningEffort)?.name || '默认'}` : ''}${storedReasoningEffort && !reasoningEffortSupported && selectedModelInfo ? ' · 已保存档位当前不受支持，保存时将使用模型默认值' : ''}。推理选项来自当前模型目录。`)
      : MODEL_CATALOG.length === 0
        ? h('div', { className: 'crew-helper' }, '当前 DSH 模型目录为空：可以保存为未绑定模型的员工（头像置灰，暂不可被 @ 唤起）。请登录 DeepSeek 账号或配置 DSH 的模型供应商；登录后账号默认模型会自动出现在这里，也可点「刷新模型目录」。')
      : h('div', { className: 'crew-warnbox error' },
          h(Icon, { name: 'alert', size: 14 }),
          h('div', null, `模型不可用：${st.reason}。保存后该员工头像会置灰、不能被 @ 唤起；重新选择可用模型即可恢复。`),
        ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '长期记忆', h('small', null, '员工可自己用工具维护')),
      h('div', { className: 'crew-memory-card' },
        h('div', { className: 'crew-memory-card-main' },
          h('div', { className: 'crew-memory-usage' },
            h('strong', null, `已用 ${memoryUsed} 字符`),
            h('span', null, ` / 容量 ${Number.isFinite(memoryCapacity) ? memoryCapacity : '?'} 字符`),
          ),
          h('div', { className: 'crew-memory-bar', 'aria-hidden': 'true' },
            h('div', {
              className: 'crew-memory-bar-fill' + (memoryOver ? ' over' : ''),
              style: { width: `${Number.isFinite(memoryCapacity) && memoryCapacity > 0 ? Math.min(100, Math.round(memoryUsed / memoryCapacity * 100)) : 0}%` },
            }),
          ),
          h('div', { className: 'crew-helper' }, '记忆正文在「记忆详情」中查看和编辑。'),
        ),
        h('button', { type: 'button', className: 'crew-btn', onClick: openMemory, disabled: !persisted },
          h(Icon, { name: 'eye', size: 13 }), '记忆详情'),
      ),
      memoryOver
        ? h('div', { className: 'crew-warnbox' }, h(Icon, { name: 'alert', size: 14 }),
          h('div', null, `记忆内容超出容量${Number.isFinite(memoryCapacity) ? ` ${memoryUsed - memoryCapacity} 字符` : ''}：请打开记忆详情精简内容，或提高容量后再保存。`))
        : null,
    ),
  ),
  memoryOpen && persisted ? h(Modal, {
    title: `记忆详情 · ${persisted.name || draft.name || '员工'}`,
    subtitle: '长期记忆属于员工本人，会跨项目 / 群聊携带；项目正文请留在 .project/。',
    width: 620, onClose: closeMemory,
    footer: h(React.Fragment, null,
      h('span', { className: 'crew-helper', style: { marginRight: 'auto' } }, `${memoryDraftUsed} / ${Number.isFinite(memoryDraftCapacity) ? memoryDraftCapacity : '?'} 字符`),
      h('button', { type: 'button', className: 'crew-btn', disabled: memorySaving, onClick: closeMemory }, '取消'),
      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', disabled: memorySaving || memoryDraftOver, onClick: saveMemory },
        h(Icon, { name: 'check', size: 14 }), memorySaving ? '保存中…' : '保存记忆'),
    ),
  },
    memoryError ? h('div', { className: 'crew-warnbox error', role: 'alert' },
      h(Icon, { name: 'alert', size: 14 }), h('div', null, memoryError)) : null,
    h('div', { className: 'crew-field' },
      h('textarea', {
        className: 'crew-textarea', rows: 15, value: memoryDraft.memory, style: { minHeight: '230px' },
        placeholder: '还没有长期记忆。员工可以自己用工具写入；你也可以在这里补充偏好、长期约定或需要他记住的事实。',
        onChange: e => { setMemoryDraft(m => ({ ...m, memory: e.target.value })); if (memoryError) setMemoryError(''); },
        'aria-label': '员工长期记忆内容',
      }),
      h('div', { className: 'crew-helper' }, '只记长期有效的事实、偏好、教训和导航指针；项目正文留在 .project/。'),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '记忆容量（字符）', h('small', null, `${MEMORY_MIN_CAPACITY}–${MEMORY_MAX_CAPACITY} · 默认 ${DEFAULT_MEMORY_CAPACITY}`)),
      h('input', {
        type: 'number', className: 'crew-input', min: MEMORY_MIN_CAPACITY, max: MEMORY_MAX_CAPACITY, step: 500,
        value: memoryDraft.memoryCapacity,
        onChange: e => { setMemoryDraft(m => ({ ...m, memoryCapacity: e.target.value === '' ? '' : Number(e.target.value) })); if (memoryError) setMemoryError(''); },
        'aria-label': '记忆容量（字符）',
      }),
      h('div', { className: 'crew-helper' }, '写入超出容量会被拒绝，不会静默截断；员工通过 crew_memory_read / crew_memory_write 维护这份记忆。'),
    ),
    memoryDraftOver
      ? h('div', { className: 'crew-warnbox' }, h(Icon, { name: 'alert', size: 14 }),
        h('div', null, `记忆内容超出容量 ${memoryDraftUsed - memoryDraftCapacity} 字符：请精简记忆，或提高记忆容量后再保存。`))
      : null,
  ) : null);
}
