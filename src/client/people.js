// ── Employee library view + editor drawer ──────────────────────────────────
const EMP_COLORS = ['#3b82f6', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b', '#06b6d4', '#ef4444'];

function EmployeesView({ state, notify, onSaveEmployee, onDeleteEmployee, onExportEmployee, onExportAll, onImportText }) {
  const { employees } = state;
  const [editing, setEditing] = useState(null); // { employee: object|null }
  const fileRef = useRef(null);
  const available = employees.filter(modelAvailable).length;
  const unavailable = employees.length - available;

  const onFile = e => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      if (file.size > 2 * 1024 * 1024) notify('导入文件过大（演示上限 2MB）', 'error');
      else {
        const reader = new FileReader();
        reader.onload = () => onImportText(String(reader.result || ''));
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
        h('div', { className: 'crew-view-sub' }, '整个员工库就是你的公司；群聊按任务临时拉人。员工自带人设、记忆、技能包和模型绑定——换项目时只带这些，不带项目知识。'),
      ),
      h('div', { className: 'crew-view-actions' },
        h('input', { ref: fileRef, type: 'file', accept: '.json,application/json', style: { display: 'none' }, onChange: onFile }),
        h('button', { type: 'button', className: 'crew-btn', onClick: () => { if (fileRef.current) fileRef.current.click(); }, title: '从员工数据包导入（原型支持 .json）' },
          h(Icon, { name: 'upload', size: 14 }), '导入'),
        h('button', { type: 'button', className: 'crew-btn', onClick: onExportAll, disabled: employees.length === 0, title: '导出全部员工数据包（不含密钥）' },
          h(Icon, { name: 'download', size: 14 }), '导出全部'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: () => setEditing({ employee: null }) },
          h(Icon, { name: 'plus', size: 14 }), '新建员工'),
      ),
    ),
    h('div', { className: 'crew-emp-count' },
      `共 ${employees.length} 位员工 · ${available} 位模型可用 · ${unavailable} 位模型不可用（头像已置灰） · 当前模型目录为演示数据`,
    ),
    employees.length === 0
      ? h(EmptyState, { icon: 'users', title: '员工库还是空的' }, '点击「新建员工」创建第一位数字员工。')
      : h('div', { className: 'crew-emp-grid' },
        employees.map(emp => {
          const st = modelStatus(emp.model);
          const ok = st.ok;
          const soulPreview = String(emp.soul || '').replace(/[#*`>\-]/g, '').replace(/\s+/g, ' ').trim();
          return h('button', {
            key: emp.id, type: 'button', className: 'crew-emp-card' + (ok ? '' : ' off'),
            onClick: () => setEditing({ employee: emp }), title: ok ? `编辑 ${emp.name}` : `${emp.name} · ${st.reason}`,
          },
            h('div', { className: 'crew-emp-top' },
              h(Avatar, { emp, size: 58, dim: !ok, badge: true }),
              h('div', { className: 'crew-emp-ident' },
                h('div', { className: 'crew-emp-name' }, emp.name),
                h('div', { className: 'crew-emp-title' }, emp.title || '团队成员'),
              ),
              !ok ? h(Chip, { tone: 'danger', title: st.reason }, '离线') : null,
            ),
            h('div', { className: 'crew-emp-soul' }, soulPreview || '还没有写人设。'),
            h('div', { className: 'crew-emp-skills' },
              (emp.skills || []).length === 0
                ? h('span', { className: 'crew-helper' }, '未分配技能包')
                : (emp.skills || []).slice(0, 4).map(id => {
                  const sk = SKILL_CATALOG.find(s => s.id === id);
                  return h(Chip, { key: id, outline: true, title: (sk && sk.desc) || id }, (sk && sk.name) || id);
                }),
              (emp.skills || []).length > 4 ? h(Chip, { outline: true }, `+${emp.skills.length - 4}`) : null,
            ),
            h('div', { className: 'crew-emp-foot' },
              h('span', { className: 'crew-model-badge' + (ok ? '' : ' off'), title: ok ? `${st.providerName} / ${st.modelName}` : st.reason },
                h(Icon, { name: 'sparkle', size: 11 }),
                ok ? `${st.providerName} · ${st.modelName}` : '模型不可用',
              ),
              h('span', { style: { flex: 'none' } }, `${(emp.memory || []).length} 条记忆`),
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
      onClose: () => setEditing(null),
      onSave: (draft, isNew) => { onSaveEmployee(draft, isNew); setEditing(null); },
      onDelete: id => { onDeleteEmployee(id); setEditing(null); },
      onExport: emp => onExportEmployee(emp),
    }) : null,
  );
}

function EmployeeEditor({ employee, employees, notify, onClose, onSave, onDelete, onExport }) {
  const isNew = !employee;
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
        skills: (employee.skills || []).slice(),
        memory: (employee.memory || []).map(m => ({ ...m })),
      };
    }
    return {
      id: null, name: '', title: '', color: EMP_COLORS[employees.length % EMP_COLORS.length],
      avatar: '', soul: '',
      model: { provider: MODEL_CATALOG[0].id, model: MODEL_CATALOG[0].models[0].id, reasoningEffort: 'medium' },
      skills: [], memory: [],
    };
  });
  const [error, setError] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const avatarInputRef = useRef(null);
  const st = modelStatus(draft.model);
  const ok = st.ok;
  const group = MODEL_CATALOG.find(g => g.id === draft.model.provider);
  const groupModels = group ? group.models : [];
  const providerKnown = Boolean(group);
  const modelKnown = Boolean(group && group.models.some(m => m.id === draft.model.model));
  const set = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  const setModelField = (key, value) => setDraft(d => ({ ...d, model: { ...d.model, [key]: value } }));
  const changeProvider = providerId => {
    const g = MODEL_CATALOG.find(x => x.id === providerId);
    setDraft(d => ({ ...d, model: { ...d.model, provider: providerId, model: g && g.models[0] ? g.models[0].id : d.model.model } }));
  };
  const toggleSkill = id => setDraft(d => ({ ...d, skills: d.skills.includes(id) ? d.skills.filter(s => s !== id) : [...d.skills, id] }));
  const addMemory = () => setDraft(d => ({ ...d, memory: [...d.memory, { id: uid('mem'), text: '', updatedAt: Date.now() }] }));
  const setMemory = (id, text) => setDraft(d => ({ ...d, memory: d.memory.map(m => m.id === id ? { ...m, text, updatedAt: Date.now() } : m) }));
  const removeMemory = id => setDraft(d => ({ ...d, memory: d.memory.filter(m => m.id !== id) }));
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
  const submit = () => {
    if (!draft.name.trim()) { setError('请填写员工姓名'); return; }
    const memory = draft.memory.map(m => ({ ...m, text: String(m.text || '').trim() })).filter(m => m.text);
    const clean = {
      ...draft,
      name: draft.name.trim(),
      title: draft.title.trim() || '团队成员',
      soul: draft.soul.trim(),
      skills: draft.skills.slice(),
      memory,
    };
    onSave(clean, isNew);
  };
  const previewEmp = { name: draft.name || '新', color: draft.color, avatar: draft.avatar };

  return h(Modal, {
    title: isNew ? '新建员工' : `编辑员工 · ${employee.name}`,
    subtitle: '人设、记忆和技能包属于员工本人，会跟着他去任何项目；项目知识留在项目工作区。',
    onClose, drawer: true,
    footer: h(React.Fragment, null,
      !isNew ? h('button', {
        type: 'button', className: 'crew-btn crew-btn-danger', onClick: () => { if (confirmDel) onDelete(employee.id); else setConfirmDel(true); },
      }, h(Icon, { name: 'trash', size: 13 }), confirmDel ? '再点一次确认删除' : '删除员工') : null,
      h('span', { className: 'crew-spacer' }),
      !isNew ? h('button', { type: 'button', className: 'crew-btn crew-btn-ghost', onClick: () => onExport(employee), title: '导出为员工数据包（.json）' }, h(Icon, { name: 'download', size: 13 }), '导出') : null,
      h('button', { type: 'button', className: 'crew-btn', onClick: onClose }, '取消'),
      h('button', { type: 'button', className: 'crew-btn crew-btn-primary', onClick: submit }, h(Icon, { name: 'check', size: 14 }), isNew ? '创建员工' : '保存'),
    ),
  },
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
      h('label', { className: 'crew-field-label' }, '灵魂 · 人设与性格', h('small', null, '进入该员工 Agent 的专属 system prompt')),
      h('textarea', { className: 'crew-textarea', rows: 9, value: draft.soul, onChange: e => set('soul', e.target.value), placeholder: '他是谁、性格与说话方式、擅长什么、工作原则…' }),
      h('div', { className: 'crew-helper' }, '这份正文只属于该员工；不要把某个项目的业务细节写进人设。'),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '模型绑定', h('small', null, '来源：DSH 模型目录（演示）')),
      h('div', { className: 'crew-form-grid three' },
        h('select', { className: 'crew-select', value: draft.model.provider || '', onChange: e => changeProvider(e.target.value), 'aria-label': '模型供应商' },
          !providerKnown ? h('option', { value: draft.model.provider || '' }, `${draft.model.provider}（不可用）`) : null,
          MODEL_CATALOG.map(g => h('option', { key: g.id, value: g.id }, g.name)),
        ),
        h('select', { className: 'crew-select', value: draft.model.model || '', onChange: e => setModelField('model', e.target.value), 'aria-label': '模型' },
          !modelKnown ? h('option', { value: draft.model.model || '' }, `${draft.model.model}（不可用）`) : null,
          groupModels.map(m => h('option', { key: m.id, value: m.id }, m.name)),
        ),
        h('select', { className: 'crew-select', value: draft.model.reasoningEffort || '', onChange: e => setModelField('reasoningEffort', e.target.value), 'aria-label': '推理强度' },
          REASONING_OPTIONS.map(o => h('option', { key: o.id, value: o.id }, o.name)),
        ),
      ),
      ok
        ? h('div', { className: 'crew-helper' }, `绑定 ${st.providerName} / ${st.modelName}${draft.model.reasoningEffort ? ' · 推理强度 ' + draft.model.reasoningEffort : ''}。正式版会校验它是否仍在 DSH 当前模型目录中。`)
        : h('div', { className: 'crew-warnbox error' },
          h(Icon, { name: 'alert', size: 14 }),
          h('div', null, `模型不可用：${st.reason}。保存后该员工头像会置灰、不能被 @ 唤起；重新选择可用模型即可恢复。`),
        ),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '技能包', h('small', null, `${draft.skills.length} 个已分配 · 只对这位员工生效`)),
      h('div', { className: 'crew-skill-grid' },
        SKILL_CATALOG.map(sk => {
          const on = draft.skills.includes(sk.id);
          return h('button', {
            key: sk.id, type: 'button', className: 'crew-chip-toggle' + (on ? ' on' : ''), title: sk.desc,
            onClick: () => toggleSkill(sk.id),
          }, on ? h(Icon, { name: 'check', size: 11, strokeWidth: 2.4 }) : null, sk.name);
        }),
      ),
      h('div', { className: 'crew-helper' }, '技能包独立维护，可按员工分配或导入 SKILL.md；其他员工看不到未分配给他们的技能。'),
    ),
    h('div', { className: 'crew-field' },
      h('label', { className: 'crew-field-label' }, '记忆', h('small', null, `${draft.memory.length} 条 · 显式沉淀，用户确认后写入`)),
      draft.memory.length === 0
        ? h('div', { className: 'crew-helper' }, '还没有记忆。用户说「记住」或员工提议并确认后，才会写入这里。')
        : h('div', { className: 'crew-memory-list' },
          draft.memory.map((m, idx) => h('div', { key: m.id, className: 'crew-memory-row' },
            h('textarea', { className: 'crew-textarea', rows: 2, value: m.text, placeholder: '一条员工长期记忆…', onChange: e => setMemory(m.id, e.target.value), 'aria-label': `记忆 ${idx + 1}` }),
            h('button', { type: 'button', className: 'crew-iconbtn danger', title: '删除这条记忆', onClick: () => removeMemory(m.id) }, h(Icon, { name: 'trash', size: 14 })),
          )),
        ),
      h('button', { type: 'button', className: 'crew-btn crew-btn-sm', style: { alignSelf: 'flex-start' }, onClick: addMemory }, h(Icon, { name: 'plus', size: 12 }), '添加一条记忆'),
      h('div', { className: 'crew-helper' }, '项目事实默认只留在 .project/，不会自动写进这里；这条边界以后可以配置，但需要有显式闸门。'),
    ),
  );
}
