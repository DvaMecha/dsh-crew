// ── DSH left sidebar integration: 团队项目 (project folders + group chats) ──
// DSH has no public slot for arbitrary rows inside the workspace browser
// (`sidebar.workspaces` is a single occupied slot). We attach a small section
// to the stable `[data-slot="sidebar.workspaces"]` / `[data-sidebar-list-area]`
// mount points, without modifying DSH's own workspace/session DOM. Styling and
// iconography mirror the native workspace tree: project rows use the native
// folder-open/folder-close icon (blue), group chat rows are indented by the
// native 12px tree indent and use the native users icon in a distinct green.
const CREW_SIDEBAR_STYLE_ID = 'dsh-crew-sidebar-style';
const CREW_SIDEBAR_COLLAPSED_KEY = 'dsh-crew-sidebar-collapsed-projects';
let crewPendingRoomOpen = null;
let crewPendingProjectOpen = null;
let crewPendingNewRoom = null;
let crewUiContext = null;

function setCrewUiContext(ctx) { crewUiContext = ctx; }

function crewUiWorkspace() {
  try {
    if (crewUiContext && crewUiContext.uiWorkspace) return crewUiContext.uiWorkspace;
    if (crewUiContext && typeof crewUiContext.get === 'function') return crewUiContext.get('uiWorkspace') || null;
  } catch (e) { /* ignore */ }
  return null;
}

function getDshAccountSnapshot() {
  try {
    const ui = crewUiContext && (crewUiContext.accountUi || (typeof crewUiContext.get === 'function' ? crewUiContext.get('accountUi') : null));
    return ui && typeof ui.getSnapshot === 'function' ? ui.getSnapshot() : null;
  } catch (e) { return null; }
}

// Shared by the sidebar "new team project" title button and the Projects page
// "添加工作区" button: asks DSH's official uiWorkspace directory picker (native
// OS chooser in the desktop app, in-app directory browser on remote/headless
// hosts) and returns the picked absolute path, or null when cancelled.
async function pickCrewProjectDirectory() {
  // Test-only seam for headless browser regression (Host still validates the
  // returned directory; production never sets this global).
  if (typeof window !== 'undefined' && typeof window.__crewPickDirectoryForTest === 'function') {
    const overridden = await window.__crewPickDirectoryForTest();
    return typeof overridden === 'string' && overridden.trim() ? overridden : null;
  }
  const ui = crewUiWorkspace();
  if (!ui || typeof ui.pickDirectory !== 'function') throw new Error('当前 DSH 环境不支持目录选择器');
  const picked = await ui.pickDirectory();
  return typeof picked === 'string' && picked.trim() ? picked : null;
}

function requestCrewOpenRoom(roomId) {
  crewPendingRoomOpen = String(roomId || '');
  try { window.dispatchEvent(new CustomEvent('crew-open-room', { detail: { roomId: crewPendingRoomOpen } })); } catch (e) { /* ignore */ }
}
function requestCrewOpenProject(workspacePath) {
  crewPendingProjectOpen = String(workspacePath || '');
  try { window.dispatchEvent(new CustomEvent('crew-open-project', { detail: { workspacePath: crewPendingProjectOpen } })); } catch (e) { /* ignore */ }
}
function requestCrewNewRoom(workspacePath) {
  crewPendingNewRoom = String(workspacePath || '');
  try { window.dispatchEvent(new CustomEvent('crew-new-room', { detail: { workspacePath: crewPendingNewRoom } })); } catch (e) { /* ignore */ }
}
function requestCrewNotify(message, tone = 'info') {
  try { window.dispatchEvent(new CustomEvent('crew-notify', { detail: { message, tone } })); } catch (e) { /* ignore */ }
}

function crewSidebarStyle() {
  return `
.crew-ws-section { margin: 0; padding: 0 0 4px; color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 400; }
.crew-ws-section-title { display: flex; align-items: center; gap: 4px; height: 36px; padding: 0 8px 0 12px; color: var(--dsw-alias-label-secondary); font-size: 14px; font-weight: 400; line-height: 20px; }
.crew-ws-section-label { flex: 1; min-width: 0; }
.crew-ws-title-action { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; flex: none; }
.crew-ws-title-action:hover { color: var(--dsw-alias-label-primary); }
.crew-ws-title-action:disabled { opacity: .5; cursor: default; }
.crew-ws-project { margin: 0; }
.crew-ws-project-row { position: relative; display: flex; align-items: center; gap: 0; height: 32px; padding: 0 8px 0 9px; border-radius: 12px; color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 400; line-height: 20px; cursor: pointer; outline: none; }
.crew-ws-project-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
.crew-ws-project-row:focus-visible { box-shadow: inset 0 0 0 1px var(--dsw-alias-brand-primary); }
.crew-ws-folder { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; flex: none; color: var(--dsw-alias-state-business-primary); }
.crew-ws-chevron { display: none; align-items: center; justify-content: center; width: 20px; height: 20px; flex: none; color: var(--dsw-alias-label-caption); }
.crew-ws-chevron svg { transition: transform .12s ease; }
.crew-ws-chevron.open svg { transform: rotate(90deg); }
.crew-ws-project-row:hover .crew-ws-folder, .crew-ws-project-row:focus-within .crew-ws-folder { display: none; }
.crew-ws-project-row:hover .crew-ws-chevron, .crew-ws-project-row:focus-within .crew-ws-chevron { display: inline-flex; }
.crew-ws-project-text { flex: 1; min-width: 0; display: flex; align-items: center; gap: 5px; height: 20px; margin-left: 5px; }
.crew-ws-project-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-ws-project-actions { display: none; align-items: center; gap: 2px; flex: none; margin-left: 4px; }
.crew-ws-project-row:hover .crew-ws-project-actions, .crew-ws-project-row:focus-within .crew-ws-project-actions, .crew-ws-project-row.menu-open .crew-ws-project-actions { display: inline-flex; }
.crew-ws-action-btn { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.crew-ws-action-btn:hover, .crew-ws-action-btn.menu-active { color: var(--dsw-alias-label-primary); }
.crew-ws-rename-input { flex: 1; min-width: 0; height: 24px; padding: 0 6px; border: 1px solid var(--dsw-alias-brand-primary); border-radius: 6px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; outline: none; }
.crew-ws-rename-error { padding: 0 9px 4px 42px; color: var(--dsw-alias-state-error-primary); font-size: 11px; line-height: 1.4; }
.crew-ws-menu { position: absolute; top: 31px; right: 8px; z-index: 60; min-width: 158px; padding: 4px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); box-shadow: 0 8px 24px rgba(0, 0, 0, .14); }
.crew-ws-menu-item { display: flex; align-items: center; gap: 8px; width: 100%; height: 30px; padding: 0 9px; border: 0; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; font-weight: 400; line-height: 20px; text-align: left; white-space: nowrap; cursor: pointer; }
.crew-ws-menu-item:hover, .crew-ws-menu-item:focus-visible { background: var(--dsw-alias-bg-layer-2); outline: none; }
.crew-ws-menu-item.danger { color: var(--dsw-alias-state-error-primary); }
.crew-ws-menu-item.danger:hover, .crew-ws-menu-item.danger:focus-visible { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.crew-ws-room { display: flex; align-items: center; gap: 0; width: 100%; height: 32px; padding: 0 8px 0 21px; margin: 0; border: 0; border-radius: 12px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; font-weight: 400; line-height: 20px; text-align: left; cursor: pointer; }
.crew-ws-room:hover { background: var(--dsw-alias-interactive-bg-hover); }
.crew-ws-room.active { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); font-weight: 400; }
.crew-ws-room-icon { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 20px; margin-right: 1px; flex: none; color: var(--dsw-alias-state-success-primary); }
.crew-ws-room-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-ws-room-loading { width: 14px; height: 14px; margin-left: 6px; flex: none; box-sizing: border-box; border-radius: 50%; border: 1.6px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, transparent); border-top-color: var(--dsw-alias-brand-primary); animation: crew-ws-spin .8s linear infinite; }
@keyframes crew-ws-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .crew-ws-room-loading { animation-duration: 1.8s; } }
`;
}

function ensureCrewSidebarStyle() {
  if (document.getElementById(CREW_SIDEBAR_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = CREW_SIDEBAR_STYLE_ID;
  style.textContent = crewSidebarStyle();
  document.head.appendChild(style);
}

function crewSidebarNativeIcon(iconId, size = 16) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('data-icon', iconId);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `#${iconId}`);
  svg.appendChild(use);
  return svg;
}

function crewSidebarProjectLabel(project) {
  const raw = String(project && (project.name || project.path || project.workspacePath) || '').trim();
  if (project && project.name) return raw || '未命名项目';
  const tail = raw.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  return tail || '未命名项目';
}

function buildCrewSidebarGroups(rooms, projects) {
  const stateRooms = Array.isArray(rooms) ? rooms.filter(r => r && r.id) : [];
  const projectList = Array.isArray(projects) ? projects : [];
  const used = new Set();
  const groups = [];
  for (const p of projectList) {
    if (!p) continue;
    const listedIds = new Set(Array.isArray(p.rooms) ? p.rooms.map(r => r && r.id).filter(Boolean) : []);
    const matched = stateRooms.filter(room => listedIds.has(room.id)
      || (p.id && room.projectId === p.id)
      || (p.workspacePath && room.workspacePath === p.workspacePath)
      || (p.path && room.workspacePath === p.path));
    const unique = [];
    for (const room of matched) { if (!unique.some(r => r.id === room.id)) unique.push(room); }
    for (const room of unique) used.add(room.id);
    const path = p.workspacePath || p.path || '';
    groups.push({ id: p.id || path || 'project', key: path || p.id || 'project', name: crewSidebarProjectLabel(p), path, rooms: unique });
  }
  // Rooms whose project is no longer in the authoritative /projects list (or
  // legacy rooms) are still reachable: group them by projectId/workspacePath.
  const leftovers = stateRooms.filter(r => !used.has(r.id));
  const byKey = new Map();
  for (const room of leftovers) {
    const key = room.projectId || room.workspacePath || '__ungrouped';
    if (!byKey.has(key)) byKey.set(key, { id: key, key: room.workspacePath || key, name: crewSidebarProjectLabel({ path: room.workspacePath }) || '未归组项目', path: room.workspacePath || '', rooms: [] });
    byKey.get(key).rooms.push(room);
  }
  for (const g of byKey.values()) groups.push(g);
  return groups;
}

function crewSidebarBusyRoomIds(activeTurns) {
  const ids = new Set();
  for (const turn of Array.isArray(activeTurns) ? activeTurns : []) {
    const id = turn && turn.roomId != null ? String(turn.roomId) : '';
    if (id) ids.add(id);
  }
  return ids;
}

function renderCrewSidebarPanel(panelEl, groups, opts) {
  const { activePanelId, activeRoomId, collapsed, menuKey, renamingKey, renameDraft, renameError, onAddProject, addBusy, busyRoomIds } = opts;
  while (panelEl.firstChild) panelEl.removeChild(panelEl.firstChild);
  const title = document.createElement('div');
  title.className = 'crew-ws-section-title';
  const titleLabel = document.createElement('span');
  titleLabel.className = 'crew-ws-section-label';
  titleLabel.textContent = '团队项目';
  title.appendChild(titleLabel);
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'crew-ws-title-action';
  addBtn.setAttribute('data-crew-add-project', '');
  addBtn.setAttribute('aria-label', '新建团队项目（选择工作区目录）');
  addBtn.title = '新建团队项目（选择工作区目录）';
  addBtn.disabled = Boolean(addBusy);
  addBtn.appendChild(crewSidebarNativeIcon('dsw-icon-project-add-outline-regular', 16));
  addBtn.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); if (!addBtn.disabled) onAddProject(); });
  title.appendChild(addBtn);
  panelEl.appendChild(title);
  for (const group of groups) {
    const key = group.key;
    const expanded = !collapsed.has(key);
    const hasActiveRoom = activePanelId === 'crew' && group.rooms.some(r => r.id === activeRoomId);
    const projectEl = document.createElement('div');
    projectEl.className = 'crew-ws-project';
    projectEl.setAttribute('data-project-key', key);
    const row = document.createElement('div');
    row.className = 'crew-ws-project-row' + (menuKey === key ? ' menu-open' : '') + (hasActiveRoom ? ' has-current' : '');
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    row.setAttribute('tabindex', '0');
    row.setAttribute('data-project-row', key);
    row.addEventListener('click', event => {
      const target = event.target;
      if (target && target.closest && target.closest('button, input, .crew-ws-menu')) return;
      opts.onToggle(key);
    });
    row.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        if (event.target !== row) return;
        event.preventDefault();
        opts.onToggle(key);
      }
    });
    const folder = document.createElement('span');
    folder.className = 'crew-ws-folder';
    folder.appendChild(crewSidebarNativeIcon(expanded ? 'dsw-icon-folder-open-regular' : 'dsw-icon-folder-close-regular', 16));
    row.appendChild(folder);
    const chevron = document.createElement('span');
    chevron.className = 'crew-ws-chevron' + (expanded ? ' open' : '');
    chevron.appendChild(crewSidebarNativeIcon('dsw-icon-triangle-right-fill-regular', 14));
    row.appendChild(chevron);
    const text = document.createElement('span');
    text.className = 'crew-ws-project-text';
    if (renamingKey === key) {
      const input = document.createElement('input');
      input.className = 'crew-ws-rename-input';
      input.setAttribute('data-rename-input', key);
      input.setAttribute('aria-label', '项目名称');
      input.value = renameDraft;
      input.addEventListener('input', () => { opts.onRenameDraft(input.value); });
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); opts.onRenameSave(group, input.value); }
        else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); opts.onRenameCancel(); }
      });
      input.addEventListener('click', event => event.stopPropagation());
      text.appendChild(input);
    } else {
      const name = document.createElement('span');
      name.className = 'crew-ws-project-name';
      name.textContent = group.name;
      text.appendChild(name);
    }
    row.appendChild(text);
    const actions = document.createElement('span');
    actions.className = 'crew-ws-project-actions';
    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'crew-ws-action-btn' + (menuKey === key ? ' menu-active' : '');
    menuBtn.setAttribute('data-crew-menu-btn', key);
    menuBtn.setAttribute('aria-label', `团队项目“${group.name}”的操作`);
    menuBtn.setAttribute('aria-haspopup', 'menu');
    menuBtn.setAttribute('aria-expanded', menuKey === key ? 'true' : 'false');
    menuBtn.appendChild(crewSidebarNativeIcon('dsw-icon-ellipsis-outline-regular', 16));
    menuBtn.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); opts.onToggleMenu(group); });
    actions.appendChild(menuBtn);
    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'crew-ws-action-btn';
    newBtn.setAttribute('data-crew-new-room', key);
    newBtn.setAttribute('aria-label', `在“${group.name}”中新建群聊`);
    newBtn.appendChild(crewSidebarNativeIcon('dsw-icon-new-chat-outline-regular', 14));
    newBtn.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); opts.onNewRoom(group); });
    actions.appendChild(newBtn);
    row.appendChild(actions);
    if (menuKey === key) {
      const menu = document.createElement('div');
      menu.className = 'crew-ws-menu';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', `团队项目“${group.name}”菜单`);
      menu.addEventListener('click', event => event.stopPropagation());
      const menuItems = [
        { id: 'rename', label: '重命名' },
        { id: 'reveal', label: '在文件夹显示' },
        { id: 'library', label: '项目资料库' },
      ];
      if (group.path) menuItems.push({ id: 'delete', label: '删除项目工作区', danger: true });
      for (const item of menuItems) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'crew-ws-menu-item' + (item.danger ? ' danger' : '');
        b.setAttribute('role', 'menuitem');
        b.setAttribute('data-crew-menu-item', item.id);
        b.textContent = item.label;
        b.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); opts.onMenuAction(item.id, group); });
        menu.appendChild(b);
      }
      row.appendChild(menu);
    }
    projectEl.appendChild(row);
    if (renamingKey === key && renameError) {
      const err = document.createElement('div');
      err.className = 'crew-ws-rename-error';
      err.setAttribute('role', 'alert');
      err.textContent = renameError;
      projectEl.appendChild(err);
    }
    if (expanded) {
      for (const room of group.rooms) {
        const active = activePanelId === 'crew' && activeRoomId === room.id;
        const busy = Boolean(busyRoomIds && busyRoomIds.has(String(room.id)));
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'crew-ws-room' + (active ? ' active' : '') + (busy ? ' busy' : '');
        btn.setAttribute('data-room-id', room.id);
        if (busy) btn.setAttribute('data-crew-room-busy', 'true');
        btn.setAttribute('aria-label', `打开群聊：${room.name || '未命名群聊'}${busy ? '（成员正在思考和执行）' : ''}`);
        btn.setAttribute('aria-current', active ? 'page' : 'false');
        btn.title = `${group.name} · ${room.name || '未命名群聊'}`;
        btn.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); opts.onOpenRoom(room.id); });
        const icon = document.createElement('span');
        icon.className = 'crew-ws-room-icon';
        icon.appendChild(crewSidebarNativeIcon('dsw-icon-users-outline-regular', 16));
        btn.appendChild(icon);
        const roomName = document.createElement('span');
        roomName.className = 'crew-ws-room-name';
        roomName.textContent = room.name || '未命名群聊';
        btn.appendChild(roomName);
        if (busy) {
          const loading = document.createElement('span');
          loading.className = 'crew-ws-room-loading';
          loading.setAttribute('data-crew-room-loading', String(room.id));
          loading.setAttribute('role', 'status');
          loading.setAttribute('aria-label', '成员正在思考和执行');
          loading.title = '成员正在思考和执行';
          btn.appendChild(loading);
        }
        projectEl.appendChild(btn);
      }
    }
    panelEl.appendChild(projectEl);
  }
}

function crewSidebarLayout(ctx) {
  try {
    if (ctx && ctx.layout) return ctx.layout;
    if (ctx && typeof ctx.get === 'function') return ctx.get('layout') || null;
  } catch (e) { /* ignore */ }
  return null;
}

function crewSidebarActivePanel(ctx) {
  try {
    const layout = crewSidebarLayout(ctx);
    const info = layout && layout.panelInfo && typeof layout.panelInfo.getSnapshot === 'function' ? layout.panelInfo.getSnapshot() : null;
    if (info && typeof info.activePanelId === 'string') return info.activePanelId;
    if (info && info.activePanelId === null) return null;
  } catch (e) { /* ignore */ }
  return document.querySelector('.crew-root[data-crew-mode]') ? 'crew' : null;
}

function selectCrewPanelFromSidebar(ctx) {
  const layout = crewSidebarLayout(ctx);
  if (layout && typeof layout.selectPanel === 'function') {
    try { layout.selectPanel('crew'); return; } catch (e) { /* fall back to native panel button */ }
  }
  const buttons = [...document.querySelectorAll('button')];
  const match = buttons.find(b => b.getAttribute('aria-label') === 'Crew' || /^Crew$/i.test(String(b.textContent || '').trim()));
  if (match) { try { match.click(); } catch (e) { /* ignore */ } }
}

function initCrewSidebar(ctx) {
  ensureCrewSidebarStyle();
  let disposed = false;
  let loadBusy = false;
  let panelEl = null;
  let rootEl = null;
  let observed = null;
  let resizeObserver = null;
  let layoutUnsubscribe = null;
  let refreshTimer = null;
  let syncTimer = null;
  let data = { rooms: [], projects: [], activeRoomId: '', activeTurns: [] };
  let hasData = false;
  let lastSig = '';
  let pendingRefresh = false;
  let menuProjectKey = null;
  let renamingKey = null;
  let renameDraft = '';
  let renameError = '';
  let renameSaving = false;
  let addBusy = false;
  const collapsed = new Set();
  try {
    const raw = window.localStorage.getItem(CREW_SIDEBAR_COLLAPSED_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    for (const k of Array.isArray(arr) ? arr : []) if (typeof k === 'string' && k) collapsed.add(k);
  } catch (e) { /* storage unavailable */ }
  const saveCollapsed = () => {
    try { window.localStorage.setItem(CREW_SIDEBAR_COLLAPSED_KEY, JSON.stringify([...collapsed])); } catch (e) { /* ignore */ }
  };

  const closeMenus = () => { menuProjectKey = null; };
  const cancelRename = () => { renamingKey = null; renameDraft = ''; renameError = ''; renameSaving = false; };

  const render = (force = false) => {
    if (disposed || !panelEl) return;
    const host = document.querySelector('[data-slot="sidebar.workspaces"]');
    const root = host && host.firstElementChild;
    if (!host || !root) return;
    const searchInput = root.querySelector('[data-sidebar-workspace-header] input');
    const searching = Boolean(searchInput && String(searchInput.value || '').trim());
    const container = host.parentElement || host;
    const wide = container ? container.clientWidth >= 180 : true;
    const groups = hasData ? buildCrewSidebarGroups(data.rooms, data.projects) : [];
    const visible = hasData && groups.length > 0 && wide && !searching;
    panelEl.style.display = visible ? '' : 'none';
    if (!visible) {
      lastSig = '';
      if (panelEl.firstChild) while (panelEl.firstChild) panelEl.removeChild(panelEl.firstChild);
      return;
    }
    if (renamingKey && !force && !renameSaving) return; // never rebuild while typing a project name
    const activePanelId = crewSidebarActivePanel(ctx);
    const busyRoomIds = crewSidebarBusyRoomIds(data.activeTurns);
    const sig = JSON.stringify({
      groups: groups.map(g => ({ k: g.key, n: g.name, r: g.rooms.map(x => [x.id, x.name]) })),
      a: activePanelId, ar: data.activeRoomId, c: [...collapsed].sort(), m: menuProjectKey, rk: renamingKey, re: renameError, b: addBusy,
      busy: [...busyRoomIds].sort(),
    });
    if (!force && sig === lastSig) return;
    lastSig = sig;
    renderCrewSidebarPanel(panelEl, groups, {
      activePanelId, activeRoomId: data.activeRoomId, collapsed, menuKey: menuProjectKey, renamingKey, renameDraft, renameError, addBusy, busyRoomIds,
      onAddProject: async () => {
        if (addBusy) return;
        addBusy = true;
        render(true);
        try {
          const picked = await pickCrewProjectDirectory();
          if (!picked) return;
          const folderName = String(picked).replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || '团队项目';
          let projectName = folderName;
          // The full Projects page uses its own modal; the native sidebar is
          // plain DOM, so use a one-line prompt there. Blank falls back to the
          // folder name; cancel after picking aborts the add.
          if (typeof window.prompt === 'function') {
            const entered = window.prompt('给这个项目起个名字（只改显示名称，不重命名磁盘目录；可与其他项目重名）', folderName);
            if (entered === null) return;
            projectName = String(entered || '').trim().slice(0, 120) || folderName;
          }
          const res = await hostCommand('project.register', { path: picked, name: projectName });
          const project = res && res.result && res.result.project;
          const created = res && res.result && res.result.created === true;
          const label = project && project.name || String(picked).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '团队项目';
          requestCrewNotify(created ? `已新建团队项目「${label}」` : `已打开已有团队项目「${label}」`, 'success');
          try { window.dispatchEvent(new CustomEvent('crew-projects-changed')); } catch (e) { /* ignore */ }
          await refresh();
          if (project && project.workspacePath) {
            selectCrewPanelFromSidebar(ctx);
            requestCrewOpenProject(project.workspacePath);
          }
        } catch (e) {
          requestCrewNotify((e && e.message) || '选择目录或新建团队项目失败', 'error');
        } finally {
          addBusy = false;
          render(true);
        }
      },
      onToggle: key => { if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key); saveCollapsed(); render(true); },
      onToggleMenu: group => {
        menuProjectKey = menuProjectKey === group.key ? null : group.key;
        if (menuProjectKey) cancelRename();
        render(true);
      },
      onOpenRoom: roomId => { selectCrewPanelFromSidebar(ctx); requestCrewOpenRoom(roomId); window.setTimeout(() => { if (!disposed) refresh(); }, 300); window.setTimeout(() => { if (!disposed) render(true); }, 550); },
      onNewRoom: group => { menuProjectKey = null; selectCrewPanelFromSidebar(ctx); requestCrewNewRoom(group.path); },
      onRenameDraft: value => { renameDraft = value; },
      onRenameCancel: () => { cancelRename(); render(true); },
      onRenameSave: async (group, value) => {
        if (renameSaving) return;
        const nextName = String(value || '').trim();
        if (!nextName) { renameError = '项目名称不能为空'; render(true); return; }
        if (nextName.length > 120) { renameError = '项目名称过长（最多 120 字）'; render(true); return; }
        renameSaving = true; renameError = '';
        try {
          await hostCommand('project.rename', { path: group.path, name: nextName });
          renameSaving = false;
          cancelRename();
          requestCrewNotify(`已重命名为「${nextName}」`, 'success');
          try { window.dispatchEvent(new CustomEvent('crew-projects-changed')); } catch (e) { /* ignore */ }
          await refresh();
          render(true);
        } catch (e) {
          renameSaving = false;
          renameError = (e && e.message) || '重命名失败';
          render(true);
        }
      },
      onMenuAction: async (action, group) => {
        menuProjectKey = null;
        if (action === 'rename') {
          cancelRename();
          renamingKey = group.key; renameDraft = group.name; renameError = '';
          render(true);
          window.requestAnimationFrame(() => {
            try { const input = panelEl && panelEl.querySelector('[data-rename-input]'); if (input) { input.focus(); input.select(); } } catch (e) { /* ignore */ }
          });
        } else if (action === 'reveal') {
          render(true);
          try { await hostCommand('project.reveal', { path: group.path }); requestCrewNotify('已在文件夹中显示', 'success'); }
          catch (e) { requestCrewNotify((e && e.message) || '无法在文件夹中显示', 'error'); }
        } else if (action === 'library') {
          render(true);
          selectCrewPanelFromSidebar(ctx);
          requestCrewOpenProject(group.path);
        } else if (action === 'delete') {
          render(true);
          if (!group.path) return;
          const bound = Array.isArray(group.rooms) ? group.rooms.length : 0;
          if (bound > 0) {
            requestCrewNotify(`「${group.name}」仍被 ${bound} 个群聊绑定，请先在群聊设置中改绑其他工作区，再删除项目工作区`, 'error');
            return;
          }
          if (typeof window.confirm === 'function' && !window.confirm(`确定从 Crew 项目列表删除工作区「${group.name}」？\n只会移除登记，不会删除磁盘上的文件或 .project 数据。`)) return;
          try {
            await hostCommand('project.remove', { path: group.path });
            requestCrewNotify(`已删除项目工作区「${group.name}」（磁盘文件保留）`, 'success');
            try { window.dispatchEvent(new CustomEvent('crew-projects-changed')); } catch (e) { /* ignore */ }
            await refresh();
            render(true);
          } catch (e) {
            requestCrewNotify((e && e.message) || '删除项目工作区失败', 'error');
          }
        }
      },
    });
  };

  const onSearchInput = () => render();
  const onFocus = () => { if (!disposed) refresh(); };
  const onDocClick = event => {
    if (disposed || !panelEl) return;
    const target = event.target;
    const insidePanel = target && panelEl.contains(target);
    if (!insidePanel) {
      if (menuProjectKey || renamingKey) { menuProjectKey = null; cancelRename(); render(true); }
      return;
    }
    if (menuProjectKey && target && target.closest) {
      const insideMenu = target.closest('.crew-ws-menu');
      const trigger = target.closest('[data-crew-menu-btn]');
      if (!insideMenu && !trigger) { menuProjectKey = null; render(true); }
    }
  };

  const ensureObserved = host => {
    const target = host.parentElement || host;
    if (observed === target) return;
    if (resizeObserver) { try { resizeObserver.disconnect(); } catch (e) { /* ignore */ } resizeObserver = null; }
    observed = target;
    if (typeof ResizeObserver !== 'undefined') {
      try {
        resizeObserver = new ResizeObserver(() => { if (!disposed) { syncMount(); render(); } });
        resizeObserver.observe(target);
      } catch (e) { resizeObserver = null; }
    }
  };

  const syncMount = () => {
    if (disposed) return;
    const host = document.querySelector('[data-slot="sidebar.workspaces"]');
    const root = host && host.firstElementChild;
    const listArea = host && host.querySelector('[data-sidebar-list-area]');
    if (!host || !root || !listArea) {
      if (panelEl && panelEl.parentNode) { try { panelEl.parentNode.removeChild(panelEl); } catch (e) { /* ignore */ } }
      rootEl = null;
      return;
    }
    if (rootEl !== root) {
      if (rootEl) { try { rootEl.removeEventListener('input', onSearchInput, true); } catch (e) { /* ignore */ } }
      rootEl = root;
      rootEl.addEventListener('input', onSearchInput, true);
      ensureObserved(host);
    }
    if (!panelEl) {
      panelEl = document.createElement('div');
      panelEl.className = 'crew-ws-section';
      panelEl.setAttribute('data-crew-sidebar', 'rooms');
      panelEl.setAttribute('data-crew-sidebar-scope', 'team-projects');
    }
    if (panelEl.parentNode !== listArea) {
      try { listArea.insertBefore(panelEl, listArea.firstChild); } catch (e) { /* ignore */ }
    }
    render();
  };

  const refresh = async () => {
    if (disposed) return;
    if (loadBusy) { pendingRefresh = true; return; }
    if (document.visibilityState === 'hidden') return;
    loadBusy = true;
    try {
      const [stateResult, projects] = await Promise.all([hostGetStateDetailed(), hostGetProjects()]);
      if (disposed) return;
      if (stateResult && stateResult.ok === true && stateResult.data && stateResult.data.state) {
        const state = stateResult.data.state;
        data = {
          rooms: Array.isArray(state.rooms) ? state.rooms : [],
          projects: Array.isArray(projects) ? projects : [],
          activeRoomId: String(state.activeRoomId || (stateResult.data && stateResult.data.activeRoomId) || ''),
          activeTurns: Array.isArray(stateResult.data && stateResult.data.activeTurns) ? stateResult.data.activeTurns : [],
        };
        hasData = true;
      }
    } catch (e) { /* keep previous render; next refresh retries */ } finally {
      loadBusy = false;
      if (pendingRefresh && !disposed) {
        pendingRefresh = false;
        Promise.resolve().then(() => { if (!disposed) refresh(); });
      }
    }
    syncMount();
  };

  const layout = crewSidebarLayout(ctx);
  try {
    if (layout && layout.panelInfo && typeof layout.panelInfo.subscribe === 'function') {
      layoutUnsubscribe = layout.panelInfo.subscribe(() => { if (!disposed) render(); });
    }
  } catch (e) { layoutUnsubscribe = null; }
  window.addEventListener('focus', onFocus);
  const onProjectsChanged = () => { if (!disposed) refresh(); };
  window.addEventListener('crew-projects-changed', onProjectsChanged);
  const onCrewStateChanged = () => { if (!disposed) refresh(); };
  window.addEventListener('crew-state-changed', onCrewStateChanged);
  document.addEventListener('click', onDocClick);
  try { syncMount(); } catch (e) { /* sidebar may not be mounted yet */ }
  refresh();
  refreshTimer = window.setInterval(() => { refresh(); }, 2500);
  syncTimer = window.setInterval(() => { if (!disposed) syncMount(); }, 700);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (refreshTimer) { try { window.clearInterval(refreshTimer); } catch (e) { /* ignore */ } refreshTimer = null; }
    if (syncTimer) { try { window.clearInterval(syncTimer); } catch (e) { /* ignore */ } syncTimer = null; }
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('crew-projects-changed', onProjectsChanged);
    window.removeEventListener('crew-state-changed', onCrewStateChanged);
    document.removeEventListener('click', onDocClick);
    if (resizeObserver) { try { resizeObserver.disconnect(); } catch (e) { /* ignore */ } resizeObserver = null; }
    if (typeof layoutUnsubscribe === 'function') { try { layoutUnsubscribe(); } catch (e) { /* ignore */ } layoutUnsubscribe = null; }
    if (rootEl) { try { rootEl.removeEventListener('input', onSearchInput, true); } catch (e) { /* ignore */ } rootEl = null; }
    if (panelEl) {
      if (panelEl.parentNode) { try { panelEl.parentNode.removeChild(panelEl); } catch (e) { /* ignore */ } }
      panelEl = null;
    }
    const style = document.getElementById(CREW_SIDEBAR_STYLE_ID);
    if (style && style.parentNode) { try { style.parentNode.removeChild(style); } catch (e) { /* ignore */ } }
  };
  return dispose;
}
