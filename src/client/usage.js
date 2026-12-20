// E6: usage statistics view. Reads persisted state.usage recorded by the Host
// orchestrator from real DSH Agent turn usage (tokens + duration).
function fmtUsageCount(n) {
  const value = Number(n) || 0;
  try { return value.toLocaleString('en-US'); } catch (e) { return String(value); }
}

function fmtUsageDuration(ms) {
  const value = Number(ms) || 0;
  return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${value}ms`;
}

function UsageView({ state }) {
  const usage = state.usage || {};
  const totals = usage.totals || {};
  const byEmployee = usage.byEmployee || {};
  const byRoom = usage.byRoom || {};
  const statCard = (label, value, sub) => h('div', { className: 'crew-panel', style: { display: 'flex', flexDirection: 'column', gap: 4 } },
    h('div', { style: { fontSize: '11px', fontWeight: 650, color: 'var(--dsw-alias-label-secondary)', letterSpacing: '.02em' } }, label),
    h('div', { style: { fontSize: '21px', fontWeight: 750, lineHeight: 1.25, color: 'var(--dsw-alias-label-primary)' } }, value),
    h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } }, sub),
  );
  const cellStyle = { textAlign: 'right', padding: '6px 8px', fontSize: '12px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' };
  const headStyle = { ...cellStyle, fontSize: '11px', fontWeight: 650, color: 'var(--dsw-alias-label-secondary)' };
  const table = (rows, nameOf) => h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
    h('thead', null, h('tr', { style: { borderBottom: '1px solid var(--dsw-alias-border-l1)' } },
      h('th', { style: { ...headStyle, textAlign: 'left' } }, '名称'),
      h('th', { style: headStyle }, '运行'),
      h('th', { style: headStyle }, '输入'),
      h('th', { style: headStyle }, '输出'),
      h('th', { style: headStyle }, '缓存读取'),
      h('th', { style: headStyle }, '推理'),
      h('th', { style: headStyle }, '总 Token'),
      h('th', { style: headStyle }, '平均耗时'),
    )),
    h('tbody', null, rows.map(row => h('tr', { key: row.key, style: { borderBottom: '1px solid var(--dsw-alias-border-l1)' } },
      h('td', { style: { ...cellStyle, textAlign: 'left', fontWeight: 600 } }, nameOf(row.key)),
      h('td', { style: cellStyle }, fmtUsageCount(row.bucket.runs)),
      h('td', { style: cellStyle }, fmtUsageCount(row.bucket.inputTokens)),
      h('td', { style: cellStyle }, fmtUsageCount(row.bucket.outputTokens)),
      h('td', { style: cellStyle }, fmtUsageCount(row.bucket.cacheReadTokens)),
      h('td', { style: cellStyle }, fmtUsageCount(row.bucket.reasoningTokens)),
      h('td', { style: { ...cellStyle, fontWeight: 700 } }, fmtUsageCount(row.bucket.totalTokens)),
      h('td', { style: cellStyle }, fmtUsageDuration(Math.round((row.bucket.durationMs || 0) / Math.max(1, row.bucket.runs || 0)))),
    ))),
  );
  const empRows = Object.entries(byEmployee).map(([key, bucket]) => ({ key, bucket })).sort((a, b) => (b.bucket.totalTokens || 0) - (a.bucket.totalTokens || 0));
  const roomRows = Object.entries(byRoom).map(([key, bucket]) => ({ key, bucket })).sort((a, b) => (b.bucket.totalTokens || 0) - (a.bucket.totalTokens || 0));
  const empName = id => { const e = (state.employees || []).find(x => x.id === id); return e ? e.name : id; };
  const roomName = id => { const r = (state.rooms || []).find(x => x.id === id); return r ? r.name : id; };
  const emptyHint = text => h('div', { className: 'crew-helper', style: { padding: '8px 0' } }, text);
  return h('div', { className: 'crew-view' },
    h('div', { className: 'crew-view-head' },
      h('div', null,
        h('div', { className: 'crew-view-title' }, '用量统计'),
        h('div', { className: 'crew-view-sub' }, '真实 DSH 员工会话上报的 token 用量与耗时汇总，随 Host 持久化（重置演示数据会清零）。Token 由模型供应商返回，用于观察成本；这里不展示或保存任何密钥。'),
      ),
    ),
    h('div', { style: { padding: '0 22px 22px', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 12 } },
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 } },
        statCard('总 Token', fmtUsageCount(totals.totalTokens), `输入 ${fmtUsageCount(totals.inputTokens)} · 输出 ${fmtUsageCount(totals.outputTokens)}`),
        statCard('运行次数', fmtUsageCount(totals.runs), `平均 ${totals.runs ? fmtUsageDuration(Math.round((totals.durationMs || 0) / totals.runs)) : '—'}`),
        statCard('缓存读取', fmtUsageCount(totals.cacheReadTokens), `缓存写入 ${fmtUsageCount(totals.cacheWriteTokens)}`),
        statCard('推理 Token', fmtUsageCount(totals.reasoningTokens), `总耗时 ${fmtUsageDuration(totals.durationMs || 0)}`),
      ),
      h('div', { className: 'crew-panel' },
        h('div', { className: 'crew-infosection-title', style: { marginBottom: 6 } }, '按员工'),
        empRows.length ? table(empRows, empName) : emptyHint('还没有用量记录。先在群聊里 @ 一位真实员工，用量会随每次 DSH Agent 运行累计。'),
      ),
      h('div', { className: 'crew-panel' },
        h('div', { className: 'crew-infosection-title', style: { marginBottom: 6 } }, '按群聊'),
        roomRows.length ? table(roomRows, roomName) : emptyHint('还没有群聊用量记录。'),
      ),
    ),
  );
}
