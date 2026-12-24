// ── Skill tags, DSH skill library viewer and custom skill-pack manager ──────
const CUSTOM_SKILL_NAME_CLIENT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalizeCustomSkillClient(draft, { isNew = false, existing = [] } = {}) {
  const d = draft && typeof draft === 'object' ? draft : {};
  const name = String(d.name || '').trim().toLowerCase();
  if (!CUSTOM_SKILL_NAME_CLIENT_RE.test(name) || name.length > 64) return { ok: false, error: '技能包名称必须由小写英文字母、数字或连字符组成（例如 vue-review）' };
  if (SKILL_CATALOG.some(s => s.id === name || s.name === name)) return { ok: false, error: `「${name}」是 Crew 内置技能包名称，请换一个名称` };
  const description = String(d.description || '').trim().slice(0, 500);
  if (!description) return { ok: false, error: '请填写技能包简介' };
  const body = String(d.body ?? d.content ?? '').trim().slice(0, 200000);
  if (!body) return { ok: false, error: '请填写技能包正文' };
  const list = Array.isArray(existing) ? existing : [];
  const index = list.findIndex(s => s && s.name === name);
  if (isNew && index >= 0) return { ok: false, error: `自定义技能包「${name}」已存在` };
  if (!isNew && index < 0) return { ok: false, error: `找不到自定义技能包：${name}` };
  const now = Date.now();
  return {
    ok: true,
    skill: {
      name,
      description,
      whenToUse: String(d.whenToUse || '').trim().slice(0, 1000),
      tags: cleanSkillTagsClient(d.tags),
      version: String(d.version || '1.0.0').trim().slice(0, 20) || '1.0.0',
      body,
      createdAt: index >= 0 && list[index].createdAt ? list[index].createdAt : now,
      updatedAt: now,
    },
  };
}

function SkillTagInput({ value, onChange, suggestions = [] }) {
  const [input, setInput] = React.useState('');
  const [hint, setHint] = React.useState('');
  const tags = cleanSkillTagsClient(value);
  const full = tags.length >= SKILL_TAG_MAX;
  const add = raw => {
    const source = raw === undefined ? input : raw;
    const parts = String(source || '').split(/[,，、;；\n]+/);
    const merged = cleanSkillTagsClient([...tags, ...parts]);
    if (merged.length > tags.length) onChange(merged);
    if (parts.some(p => p.trim()) && tags.length < SKILL_TAG_MAX && merged.length === tags.length) setHint('标签已存在，或超过 10 个上限');
    else setHint('');
    setInput('');
  };
  const addSuggested = raw => {
    if (full) return;
    const merged = cleanSkillTagsClient([...tags, raw]);
    if (merged.length > tags.length) onChange(merged);
    setHint('');
  };
  // Suggestions already selected (case-insensitive) are hidden so each chip
  // is a one-click add and the row stays short.
  const chosen = new Set(tags.map(t => t.toLowerCase()));
  const suggested = (Array.isArray(suggestions) ? suggestions : [])
    .filter(t => typeof t === 'string' && t.trim() && !chosen.has(t.trim().toLowerCase()))
    .slice(0, 8);
  const onKeyDown = e => {
    // Enter / comma during IME composition confirms the candidate; it must
    // not add a tag or submit a surrounding form.
    if (e.isComposing || e.keyCode === 229 || (e.nativeEvent && (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229))) return;
    if (e.key === 'Enter' || e.key === ',' || e.key === '，' || e.key === '、') {
      e.preventDefault();
      if (!full) add();
    } else if (e.key === 'Backspace' && !input && tags.length) {
      onChange(tags.slice(0, -1));
    }
  };
  return h('div', { className: 'crew-skill-tag-editor' },
    h('div', { className: 'crew-skill-tags' },
      tags.map((tag, index) => h('span', { key: tag, className: 'crew-skill-tag' },
        tag,
        h('button', {
          type: 'button', title: `移除标签 ${tag}`, 'aria-label': `移除标签 ${tag}`,
          onClick: () => onChange(tags.filter((_, i) => i !== index)),
        }, '×'),
      )),
      tags.length === 0 ? h('span', { className: 'crew-helper' }, '还没有标签，先输入 2–5 个能代表这位员工能力和工作范围的词。') : null,
    ),
    h('div', { className: 'crew-row', style: { gap: '8px', marginTop: '7px', alignItems: 'center' } },
      h('input', {
        className: 'crew-input', value: input, disabled: full,
        placeholder: full ? '最多 10 个技能标签' : '输入标签后回车或点添加，如 Vue、前端、项目管理',
        'aria-label': '员工技能标签',
        onChange: e => { setInput(e.target.value); if (hint) setHint(''); },
        onKeyDown,
      }),
      h('button', { type: 'button', className: 'crew-btn', disabled: full || !input.trim(), onClick: () => add() }, '添加标签'),
    ),
    suggested.length
      ? h('div', { className: 'crew-tag-suggestions', role: 'group', 'aria-label': '标签建议' },
          h('span', { className: 'crew-helper' }, '点选添加：'),
          suggested.map(tag => h('button', {
            key: tag, type: 'button', className: 'crew-tag-suggestion', disabled: full,
            title: `添加标签「${tag}」`, onClick: () => addSuggested(tag),
          }, `+ ${tag}`)),
        )
      : null,
    h('div', { className: 'crew-helper', style: hint ? { color: 'var(--dsw-alias-state-warn-primary)' } : undefined },
      hint || `${tags.length}/${SKILL_TAG_MAX} 个标签 · 员工会用岗位和标签从 DSH 技能库中自行寻找并加载合适的技能，无需手动分配技能包。`),
  );
}

function skillSourceLabelClient(source) {
  if (source === 'builtin') return 'Crew 内置';
  if (source === 'custom') return '自定义';
  if (source === 'project-dsh' || source === 'project-agents') return '项目';
  if (source === 'user-dsh' || source === 'user-agents') return '用户';
  if (source === 'bundled') return 'DSH 内置';
  if (source === 'runtime') return '运行时';
  return source || 'DSH';
}

function skillMatchesQuery(skill, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const hay = [skill.name, skill.description, skill.whenToUse, ...(Array.isArray(skill.tags) ? skill.tags : []), skill.source, skill.provider]
    .filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).filter(Boolean).every(token => hay.includes(token));
}

function SkillLibraryModal({ state, hostMode, notify, onSaveCustomSkill, onDeleteCustomSkill, onClose, activeCwd = '' }) {
  const [tab, setTab] = React.useState('dsh');
  const [query, setQuery] = React.useState('');
  const [dsh, setDsh] = React.useState({ loading: false, loaded: false, available: false, complete: true, skills: [], builtin: [], error: '' });
  const [selected, setSelected] = React.useState(null);
  const [editing, setEditing] = React.useState(null);
  const [saving, setSaving] = React.useState(false);
  const customSkills = Array.isArray(state.customSkills) ? state.customSkills : [];
  const builtin = Array.isArray(dsh.builtin) && dsh.builtin.length
    ? dsh.builtin
    : SKILL_CATALOG.map(s => ({ name: s.id, description: s.desc, version: s.version || '1.0.0', source: 'builtin', provider: 'dsh-crew', tags: [], whenToUse: '' }));

  const loadDsh = React.useCallback(() => {
    if (!hostMode) {
      setDsh({ loading: false, loaded: true, available: false, complete: false, skills: [], builtin: [], error: '当前为 UI 演示模式；连接 DSH Host 后即可查看 DSH 实时技能库。' });
      return;
    }
    setDsh(prev => ({ ...prev, loading: true, error: '' }));
    Promise.resolve(hostGetSkills(activeCwd)).then(res => {
      if (res && res.ok) {
        setDsh({ loading: false, loaded: true, available: Boolean(res.available), complete: res.complete !== false, skills: Array.isArray(res.skills) ? res.skills : [], builtin: Array.isArray(res.builtin) ? res.builtin : [], error: String(res.error || '') });
      } else {
        setDsh({ loading: false, loaded: true, available: false, complete: false, skills: [], builtin: [], error: String(res && res.error && res.error.message || res && res.error || '无法读取 DSH 技能库') });
      }
    });
  }, [hostMode, activeCwd]);

  React.useEffect(() => { loadDsh(); }, [loadDsh]);

  const openSkill = (skill, source) => {
    if (!skill) return;
    const key = `${source}:${skill.name}`;
    if (selected && selected.key === key && selected.loading) return;
    if (source === 'builtin' || source === 'custom') {
      if (source === 'custom' && skill.body) {
        setSelected({ key, name: skill.name, description: skill.description || '', whenToUse: skill.whenToUse || '', source, content: skill.body, loading: false, error: '' });
        return;
      }
      if (!hostMode) {
        const found = builtin.find(s => s.name === skill.name);
        setSelected({ key, name: skill.name, description: found ? found.description : '', whenToUse: '', source, content: '当前为演示模式，连接 Host 后可预览内置技能包全文。', loading: false, error: '' });
        return;
      }
    }
    setSelected({ key, name: skill.name, description: skill.description || '', whenToUse: skill.whenToUse || '', source, content: '', loading: true, error: '' });
    const sourceCode = source === 'builtin' || source === 'custom' ? 'crew' : 'dsh';
    Promise.resolve(hostGetSkillDetail(skill.name, activeCwd, sourceCode)).then(res => {
      setSelected(prev => {
        if (!prev || prev.key !== key) return prev;
        if (res && !res.error && typeof res.content === 'string') return { ...prev, loading: false, content: res.content, description: res.description || prev.description, whenToUse: res.whenToUse || prev.whenToUse, source: res.source || prev.source, error: '' };
        return { ...prev, loading: false, content: '', error: String(res && res.error || '无法读取技能内容') };
      });
    });
  };

  const startNew = () => {
    setSelected(null);
    setEditing({ isNew: true, name: '', description: '', whenToUse: '', tags: [], version: '1.0.0', body: '' });
  };
  const startEdit = skill => {
    setSelected(null);
    setEditing({ isNew: false, name: skill.name, description: skill.description || '', whenToUse: skill.whenToUse || '', tags: Array.isArray(skill.tags) ? skill.tags.slice() : [], version: skill.version || '1.0.0', body: skill.body || '' });
  };
  const setField = (key, value) => setEditing(prev => prev ? { ...prev, [key]: value } : prev);
  const submitSkill = async () => {
    if (!editing || saving) return;
    const checked = normalizeCustomSkillClient(editing, { isNew: editing.isNew, existing: customSkills });
    if (!checked.ok) { notify(checked.error, 'error'); return; }
    setSaving(true);
    try {
      const ok = await onSaveCustomSkill(checked.skill, editing.isNew);
      if (ok) { setEditing(null); setSelected({ key: `custom:${checked.skill.name}`, name: checked.skill.name, description: checked.skill.description, whenToUse: checked.skill.whenToUse, source: 'custom', content: checked.skill.body, loading: false, error: '' }); }
    } finally { setSaving(false); }
  };
  const removeSkill = async skill => {
    if (!window.confirm(`确定删除自定义技能包「${skill.name}」？该操作不可撤销。`)) return;
    const ok = await onDeleteCustomSkill(skill.name);
    if (ok && selected && selected.source === 'custom' && selected.name === skill.name) setSelected(null);
  };

  const dshFiltered = dsh.skills.filter(s => skillMatchesQuery(s, query));
  const builtinFiltered = builtin.filter(s => skillMatchesQuery(s, query));
  const customFiltered = customSkills.filter(s => skillMatchesQuery(s, query));
  const detail = selected ? h('div', { className: 'crew-skill-detail' },
    h('div', { className: 'crew-skill-detail-head' },
      h('div', null,
        h('div', { className: 'crew-skill-detail-name' }, selected.name),
        h('div', { className: 'crew-helper' }, `${skillSourceLabelClient(selected.source)}${selected.whenToUse ? ' · ' + selected.whenToUse : ''}`),
      ),
      h('button', { type: 'button', className: 'crew-iconbtn', onClick: () => setSelected(null), title: '关闭预览' }, '×'),
    ),
    selected.description ? h('div', { className: 'crew-helper', style: { marginBottom: '8px' } }, selected.description) : null,
    selected.loading
      ? h('div', { className: 'crew-skill-empty' }, '正在读取技能全文…')
      : selected.error
        ? h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, selected.error))
        : h('pre', { className: 'crew-skill-content' }, selected.content || '（该技能没有正文内容）'),
  ) : h('div', { className: 'crew-skill-detail crew-skill-empty' },
    h(Icon, { name: 'sparkle', size: 22 }),
    h('div', null, '选择左侧任意技能，在这里查看它的完整说明。'),
    h('div', { className: 'crew-helper' }, '员工在工作时也会自己搜索并加载适合当前任务的技能。'),
  );

  const row = (skill, source, actions) => h('div', { key: `${source}:${skill.name}`, className: 'crew-skill-row' + (selected && selected.key === `${source}:${skill.name}` ? ' active' : '') },
    h('button', { type: 'button', className: 'crew-skill-row-main', onClick: () => openSkill(skill, source), title: skill.description || skill.name },
      h('div', { className: 'crew-skill-row-top' },
        h('span', { className: 'crew-skill-row-name' }, skill.name),
        h(Chip, { outline: true }, skillSourceLabelClient(source)),
        skill.version ? h('span', { className: 'crew-helper' }, `v${skill.version}`) : null,
      ),
      h('div', { className: 'crew-skill-row-desc' }, skill.description || (skill.tags && skill.tags.length ? skill.tags.join('、') : '暂无描述')),
    ),
    actions ? h('div', { className: 'crew-skill-row-actions' }, actions) : null,
  );

  const customPane = editing
    ? h('div', { className: 'crew-skill-form' },
      h('div', { className: 'crew-row-between' },
        h('div', { className: 'crew-panel-title' }, editing.isNew ? '新建自定义技能包' : `编辑自定义技能包 · ${editing.name}`),
        h('span', { className: 'crew-helper' }, '仅对 Crew 员工可见，适合专业用户沉淀自己的方法'),
      ),
      h('div', { className: 'crew-form-grid', style: { marginTop: '10px' } },
        h('div', { className: 'crew-field' },
          h('label', { className: 'crew-field-label' }, '技能名称', h('small', null, editing.isNew ? '小写英文 / 数字 / 连字符，创建后不可修改' : '创建后不可修改')),
          h('input', { className: 'crew-input', value: editing.name, readOnly: !editing.isNew, placeholder: '例如 vue-review', onChange: e => setField('name', e.target.value) }),
        ),
        h('div', { className: 'crew-field' },
          h('label', { className: 'crew-field-label' }, '版本号'),
          h('input', { className: 'crew-input', value: editing.version, placeholder: '1.0.0', onChange: e => setField('version', e.target.value) }),
        ),
      ),
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '简介', h('small', null, '必填 · 会展示在员工搜索结果中')),
        h('input', { className: 'crew-input', value: editing.description, placeholder: '例如：Code Review 检查清单与常见问题定位方法', onChange: e => setField('description', e.target.value) }),
      ),
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '适用场景'),
        h('input', { className: 'crew-input', value: editing.whenToUse, placeholder: '例如：评审 PR、排查线上缺陷或做重构前', onChange: e => setField('whenToUse', e.target.value) }),
      ),
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '检索标签', h('small', null, '帮助员工按岗位和标签找到它')),
        h(SkillTagInput, { value: editing.tags, onChange: tags => setField('tags', tags) }),
      ),
      h('div', { className: 'crew-field' },
        h('label', { className: 'crew-field-label' }, '技能正文', h('small', null, '员工加载时看到的完整说明（Markdown）')),
        h('textarea', { className: 'crew-textarea', rows: 9, value: editing.body, placeholder: '# 技能标题\n\n1. 先做什么…\n2. 再做什么…', onChange: e => setField('body', e.target.value), 'aria-label': '自定义技能包正文' }),
      ),
      h('div', { className: 'crew-row', style: { justifyContent: 'flex-end', gap: '8px', marginTop: '4px' } },
        h('button', { type: 'button', className: 'crew-btn', disabled: saving, onClick: () => setEditing(null) }, '取消'),
        h('button', { type: 'button', className: 'crew-btn crew-btn-primary', disabled: saving, onClick: submitSkill }, h(Icon, { name: 'check', size: 13 }), saving ? '保存中…' : '保存技能包'),
      ),
    )
    : h('div', { className: 'crew-skill-layout' },
      h('div', { className: 'crew-skill-list' },
        h('div', { className: 'crew-skill-section-head' },
          h('div', { className: 'crew-skill-section-title' }, `自定义技能包 · ${customSkills.length}`),
          h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-primary', onClick: startNew }, h(Icon, { name: 'plus', size: 12 }), '新建技能包'),
        ),
        customFiltered.length === 0
          ? h('div', { className: 'crew-skill-empty' }, customSkills.length ? '没有匹配当前搜索的自定义技能包。' : '还没有自定义技能包。专业用户可以在这里编写自己的方法；普通用户只需给员工设置技能标签，让员工自己从 DSH 技能库获取技能。')
          : customFiltered.map(skill => row(skill, 'custom', h(React.Fragment, null,
            h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: () => startEdit(skill) }, '编辑'),
            h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: () => removeSkill(skill), style: { color: 'var(--dsw-alias-state-error-primary)' } }, '删除'),
          ))),
        h('div', { className: 'crew-skill-section-head', style: { marginTop: '14px' } },
          h('div', { className: 'crew-skill-section-title' }, `Crew 内置技能包 · ${builtin.length}`),
          h('span', { className: 'crew-helper' }, '只读 · 随插件提供'),
        ),
        builtinFiltered.map(skill => row(skill, 'builtin', null)),
      ),
      detail,
    );

  const dshPane = h('div', { className: 'crew-skill-layout' },
    h('div', { className: 'crew-skill-list' },
      h('div', { className: 'crew-skill-section-head' },
        h('div', { className: 'crew-skill-section-title' }, `DSH 技能库 · ${dshFiltered.length}/${dsh.skills.length}`),
        h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: loadDsh, disabled: dsh.loading, title: '重新读取 DSH 当前技能库' }, h(Icon, { name: 'rotate', size: 12 }), dsh.loading ? '读取中…' : '刷新'),
      ),
      !dsh.loading && !dsh.error && dsh.available && dsh.complete === false
        ? h('div', { className: 'crew-warnbox', style: { marginBottom: '8px' } }, h(Icon, { name: 'alert', size: 14 }), h('div', null, '本次技能目录发现不完整，可能缺少部分来源；稍后可点刷新重试。'))
        : null,
      dsh.loading && !dsh.skills.length
        ? h('div', { className: 'crew-skill-empty' }, '正在读取当前 DSH 技能库…')
        : dsh.error && !dsh.available
          ? h('div', { className: 'crew-warnbox error' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, dsh.error))
          : dsh.skills.length === 0
            ? h('div', { className: 'crew-skill-empty' }, '当前 DSH 技能库里还没有可展示的技能。可以在 DSH 的用户/项目技能目录中添加 SKILL.md，或者到这里手动创建 Crew 自定义技能包。')
            : dshFiltered.length === 0
              ? h('div', { className: 'crew-skill-empty' }, 'DSH 技能库里没有匹配当前搜索的技能。')
              : dshFiltered.map(skill => row(skill, 'dsh', null)),
    ),
    detail,
  );

  return h(Modal, {
    title: '技能库与自定义技能包',
    subtitle: '员工会根据岗位和技能标签，自主从 DSH 技能库与 Crew 技能包中寻找并加载技能。',
    onClose, width: 920,
    footer: h(React.Fragment, null,
      h('span', { className: 'crew-helper' }, `${hostMode ? 'DSH 技能库实时读取' : 'UI 演示模式'} · Crew 内置 ${builtin.length} 个 · 自定义 ${customSkills.length} 个`),
      h('span', { className: 'crew-spacer' }),
      h('button', { type: 'button', className: 'crew-btn', onClick: onClose }, '关闭'),
    ),
  },
    h('div', { className: 'crew-skill-toolbar' },
      h('div', { className: 'crew-skill-tabs', role: 'tablist' },
        h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'dsh', className: 'crew-skill-tab' + (tab === 'dsh' ? ' active' : ''), onClick: () => { setTab('dsh'); setEditing(null); } }, h(Icon, { name: 'sparkle', size: 14 }), 'DSH 技能库'),
        h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'custom', className: 'crew-skill-tab' + (tab === 'custom' ? ' active' : ''), onClick: () => { setTab('custom'); setEditing(null); } }, h(Icon, { name: 'tool', size: 14 }), '自定义技能包管理'),
      ),
      h('input', { className: 'crew-input crew-skill-search', value: query, placeholder: '搜索技能名称、简介、标签或来源…', onChange: e => setQuery(e.target.value), 'aria-label': '搜索技能库' }),
    ),
    tab === 'dsh' ? dshPane : customPane,
  );
}
