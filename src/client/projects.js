// ── Projects fallback view: no bundled demo projects ────────────────────────
// Real project knowledge lives in each workspace's .project/ and is accessed
// through HostProjectsView when the Crew Host is available. The old static
// demo projects were removed; this fallback only shows an empty state.
const DEMO_PROJECTS = [];

function ProjectsView() {
  return h('div', { className: 'crew-view' },
    h('div', { className: 'crew-view-head' },
      h('div', null,
        h('div', { className: 'crew-view-title' }, '项目'),
        h('div', { className: 'crew-view-sub' }, '项目知识保存在项目工作区的 .project/ 目录里；每个项目由你通过目录选择器显式添加，员工换到别的项目时不会带着其他项目的知识走。'),
      ),
    ),
    h('div', { className: 'crew-project-detail', style: { flex: 1 } },
      h(EmptyState, { icon: 'folder', title: '还没有项目工作区' }, '连接 Crew Host 后，点击「添加工作区」选择一个本机项目目录即可初始化并管理 .project/ 知识。'),
    ),
  );
}
