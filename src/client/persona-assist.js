// ── AI persona writing assistant (explicit click → preview → apply draft) ────
// It only edits the local form draft through onApply. It never saves, never
// touches memory/model binding, and only sends the persona-related fields that
// are visible on screen.

function personaAssistContext(context) {
  const c = context && typeof context === 'object' ? context : {};
  const cleanText = (value, max) => Array.from(String(value === undefined || value === null ? '' : value).replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()).slice(0, max).join('');
  return {
    name: cleanText(c.name, 80),
    title: cleanText(c.title, 120),
    duty: cleanText(c.duty, 6000),
    skillTags: cleanSkillTagsClient(c.skillTags),
  };
}

// Applying a suggestion replaces the duty draft but only merges suggested tags
// into the user's existing tags, preserving manual choices and the 10-tag cap.
function mergePersonaSkillTags(currentTags, suggestedTags) {
  return cleanSkillTagsClient([...cleanSkillTagsClient(currentTags), ...cleanSkillTagsClient(suggestedTags)]);
}

function AiPersonaAssist({ hostMode = false, context, onApply, disabled = false }) {
  const [status, setStatus] = useState(() => hostMode
    ? { loading: true, available: false, reason: '', model: null }
    : { loading: false, available: false, reason: '连接 Host 后可用（当前为本地演示）', model: null });
  const [phase, setPhase] = useState('idle'); // idle | loading | ready | error
  const [suggestion, setSuggestion] = useState(null);
  const [error, setError] = useState('');
  const [model, setModel] = useState(null);
  const [stale, setStale] = useState(false);
  const [applied, setApplied] = useState(false);
  const contextRef = useRef(context);
  contextRef.current = context;
  const onApplyRef = useRef(onApply);
  onApplyRef.current = onApply;
  const generationRef = useRef(null);

  useEffect(() => {
    if (!hostMode) {
      setStatus({ loading: false, available: false, reason: '连接 Host 后可用（当前为本地演示）', model: null });
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    setStatus({ loading: true, available: false, reason: '', model: null });
    hostGetPersonaAiStatus(controller.signal).then(res => {
      if (cancelled) return;
      setStatus({
        loading: false,
        available: Boolean(res && res.available),
        reason: String(res && res.reason || ''),
        model: (res && res.model) || null,
      });
    }).catch(() => {
      if (!cancelled) setStatus({ loading: false, available: false, reason: '无法连接 AI 服务', model: null });
    });
    return () => { cancelled = true; try { controller.abort() } catch (e) { /* ignore */ } };
  }, [hostMode]);

  useEffect(() => () => {
    const controller = generationRef.current;
    generationRef.current = null;
    if (controller) { try { controller.abort() } catch (e) { /* ignore */ } }
  }, []);

  const run = async () => {
    if (phase === 'loading' || status.loading || !status.available || disabled) return;
    const controller = new AbortController();
    generationRef.current = controller;
    const snapshot = personaAssistContext(contextRef.current);
    const snapshotKey = JSON.stringify(snapshot);
    setPhase('loading'); setError(''); setSuggestion(null); setStale(false); setApplied(false);
    try {
      const res = await hostDraftEmployeePersona(snapshot, controller.signal);
      if (generationRef.current !== controller) return;
      generationRef.current = null;
      const draft = res && res.draft;
      if (!draft || typeof draft.duty !== 'string' || !draft.duty.trim()) {
        const err = new Error('AI 没有返回可用的职责描述，请重试');
        err.code = 'ai_invalid_response';
        throw err;
      }
      setModel((res && res.model) || status.model || null);
      setSuggestion({ duty: String(draft.duty).trim(), skillTags: cleanSkillTagsClient(draft.skillTags) });
      setStale(JSON.stringify(personaAssistContext(contextRef.current)) !== snapshotKey);
      setPhase('ready');
    } catch (e) {
      if (generationRef.current !== controller) return;
      generationRef.current = null;
      if (e && e.code === 'aborted') { setPhase('idle'); return; }
      setError((e && e.message) || 'AI 生成失败，请稍后重试');
      setPhase('error');
    }
  };

  const cancel = () => {
    const controller = generationRef.current;
    generationRef.current = null;
    if (controller) { try { controller.abort() } catch (e) { /* ignore */ } }
    setPhase('idle');
    setError('');
  };

  const apply = () => {
    if (!suggestion || disabled) return;
    if (onApplyRef.current) onApplyRef.current({ duty: suggestion.duty, skillTags: suggestion.skillTags });
    setSuggestion(null); setStale(false); setError(''); setPhase('idle'); setApplied(true);
  };

  const discard = () => { setSuggestion(null); setStale(false); setError(''); setPhase('idle'); setApplied(false); };
  const activeModel = model || status.model;
  const loading = phase === 'loading';
  const buttonDisabled = status.loading || !status.available || loading || disabled;
  const buttonTitle = status.loading ? '正在检查 AI 可用性' : (!status.available ? status.reason || 'AI 完善暂不可用' : '点击后由 AI 生成职责描述与技能标签建议，结果只作为草稿');

  return h('div', { className: 'crew-ai-assist' },
    h('div', { className: 'crew-ai-assist-bar' },
      h('button', {
        type: 'button', className: 'crew-btn crew-btn-sm crew-ai-btn', onClick: run, disabled: buttonDisabled, title: buttonTitle,
      }, h(Icon, { name: 'sparkle', size: 12 }), loading ? 'AI 生成中…' : (applied ? '再完善一次' : 'AI 帮我完善')),
      loading ? h('button', { type: 'button', className: 'crew-btn crew-btn-sm crew-btn-ghost', onClick: cancel }, '取消生成') : null,
    ),
    h('div', { className: 'crew-helper crew-ai-hint' },
      status.loading
        ? '正在检查 AI 可用性…'
        : status.available
          ? `使用 ${activeModel && activeModel.label ? activeModel.label : 'DSH 当前默认模型'} · 只有点击才会调用，可能消耗模型额度；将发送昵称、岗位、职责草稿和技能标签。`
          : `AI 完善暂不可用：${status.reason || '未知原因'}。仍可手动填写或选择模板。`,
    ),
    applied && phase === 'idle' && !suggestion
      ? h('div', { className: 'crew-ai-applied', role: 'status' }, '已应用到草稿（尚未保存）。请检查后点击「创建员工」或「保存」。')
      : null,
    error
      ? h('div', { className: 'crew-warnbox error', role: 'alert' }, h(Icon, { name: 'alert', size: 14 }), h('div', null, error))
      : null,
    phase === 'ready' && suggestion
      ? h('div', { className: 'crew-ai-preview', role: 'region', 'aria-label': 'AI 建议预览' },
          h('div', { className: 'crew-ai-preview-head' },
            h('strong', null, 'AI 建议'),
            h('span', { className: 'crew-helper' }, activeModel && activeModel.label ? `由 ${activeModel.label} 生成` : '仅作为草稿建议'),
          ),
          stale
            ? h('div', { className: 'crew-helper', style: { color: 'var(--dsw-alias-state-warn-primary)' } }, '生成期间你修改了当前草稿：应用会替换当前的职责描述，并合并建议标签。')
            : null,
          h('div', { className: 'crew-field' },
            h('label', { className: 'crew-field-label' }, '职责描述建议'),
            h('div', { className: 'crew-ai-preview-text' }, suggestion.duty),
          ),
          suggestion.skillTags.length
            ? h('div', { className: 'crew-field' },
                h('label', { className: 'crew-field-label' }, '建议新增标签', h('small', null, '合并到现有标签，保留已选，最多 10 个')),
                h('div', { className: 'crew-skill-tags' }, suggestion.skillTags.map(tag => h(Chip, { key: tag, outline: true, title: `建议标签：${tag}` }, tag))),
              )
            : null,
          h('div', { className: 'crew-ai-preview-actions' },
            h('button', { type: 'button', className: 'crew-btn crew-btn-primary crew-btn-sm', onClick: apply, disabled }, h(Icon, { name: 'check', size: 12 }), '应用为草稿'),
            h('button', { type: 'button', className: 'crew-btn crew-btn-sm', onClick: discard }, '丢弃'),
          ),
          h('div', { className: 'crew-helper' }, '应用只修改当前表单草稿；请检查后再点击「创建员工」或「保存」。AI 不会修改记忆、模型绑定或权限。'),
        )
      : null,
  );
}
