// ── Projects view: read-only preview of a workspace's .project/ knowledge ──
const PROJECT_README = `# .project

由 DSH Crew 管理的项目知识目录。**这是真相源，不是缓存** —— 直接编辑这些文件是安全的。

## 目录

\`\`\`
.project/
├ project.yaml      项目骨架：名称、模块、负责人、工作区
├ features/         业务功能（跨前后端，两端影响面各写一段）
├ issues/           已知问题（发现了、还没处理）+ 临时方案
├ plans/            方案（研究阶段，会被其他进行中的功能影响）
├ decisions/        决策（定了的事，只追加不改写）
└ tasks/            任务卡（与群聊任务板对应的小任务）
\`\`\`

## 给员工和人的编辑规则

1. **谁能改**：员工和人读写同一份目录；人主要写任务，员工负责维护功能、问题、方案与决策记录。
2. **修复一个 issue**：把 \`status\` 改成 \`fixed\`，不要删文件。
3. **发现新问题**：先建 issue（哪怕只有一行），再决定要不要修。
4. **方案失效**：把 \`status\` 改为 \`dropped\`，并在正文写清原因。
5. **决策只追加**：一旦 \`accepted\` 不要改正文；要推翻就新建一条并把旧的标为 \`superseded\`。
6. **摘要块不手改**：\`RS:PROJECT\` / \`CREW:SUMMARY\` 标记之间的内容由工具生成，下次同步会覆盖。
7. **不越界**：只操作当前项目根目录内的 \`.project/\`；相对路径不允许跳出项目根。
8. **项目知识不带走**：不把这里的业务事实写进员工个人记忆或通用技能包。

## 给 Agent 的约定

- 做业务功能前先读 \`.project/features\` 与相关 \`decisions\`，不要只凭仓库代码反推业务规则。
- 修改前说明要改哪个文件、为什么；修改后把结论同步回群聊。
- 员工跨项目时，只带自己的人设、记忆与技能包；进入新项目后从该项目自己的 \`.project/\` 重新读起。
`;

const DEMO_PROJECTS = [
  {
    id: 'proj-bizfin',
    name: 'bizfin-view · 业财管理系统',
    path: 'D:\\workspaces\\bizfin-view',
    desc: 'Vue 3 + Element Plus 业财管理系统。当前试点：用 Crew 小组推进项目知识梳理，确定项目知识索引与契约对齐的范围。',
    stack: ['Vue 3', 'Element Plus', 'Vite'],
    updatedAt: Date.now() - 12 * 60 * 1000,
    files: {
      'README.md': PROJECT_README,
      'project.yaml': `name: bizfin-view
description: 业财管理系统（项目 / 经营 / 合同 / 资产）
owner: Rolland
knowledgeBasePath: docs
stack:
  - Vue 3
  - Element Plus
  - Vite
modules:
  project:
    paths: [src/views/project]
    owner: 优菈
    note: 项目档案、盘点与详情页签
  contract:
    paths: [src/views/contract]
    owner: 优菈
    note: 合同与收付款
workspaces:
  - name: bizfin-view
    role: 前端
    path: .
`,
      'features/F-knowledge-index.md': `---
id: F-knowledge-index
title: 项目知识索引与按需读取
status: building
owner: 银狼
business_goal: 员工加入项目后能快速定位业务口径、契约与已知问题，而不把整本资料塞进上下文
frontend:
  - 项目概览中展示 .project 的索引与最近变更（后续）
backend:
  - 生成带版本号的索引与摘要块，正文仍留在 .project/
  - 员工按需读取，索引只提供指针
---

# 项目知识索引与按需读取

## 业务口径

- 项目知识只认 \`.project/\`，索引与摘要块都是派生产物，不另存一份业务正文。
- 每次唤起员工时只注入项目摘要（名称、模块、在飞功能、未处理问题、最近决策）与索引指针。
- 员工需要细节时再读具体文件；读到的内容仍会发送至配置的模型供应商。

## 验收

- [ ] 索引能定位 features / issues / plans / decisions / tasks
- [ ] 摘要块带版本号，由工具生成，不手改
- [ ] 员工换项目后看不到上一个项目的知识
`,
      'issues/I-001-edit-rules.md': `---
id: I-001
title: .project/README.md 的编辑规则还没补齐
status: open
severity: medium
module: project-knowledge
---

# 编辑规则缺失

## 现象

员工知道要读 \`.project/\`，但不确定哪些文件可以改、决策是否能改正文、摘要块谁维护。

## 临时方案

优菈在任务卡里记录了阻塞项；在 README 编辑规则补齐前，只做只读梳理。

## 修复后

把 \`status\` 改为 \`fixed\`，不要删除本文件。
`,
      'plans/P-knowledge-brief.md': `---
id: P-knowledge-brief
title: 项目知识索引与摘要注入方案
status: active
module: crew
affectedBy: [F-knowledge-index]
---

# 方案草案

1. **真相源**：\`.project/\` 保存项目正文；插件不复制业务描述。
2. **摘要块**：工具按需生成带版本号的摘要与索引，员工不手改摘要块。
3. **按需读取**：员工只知道索引指针，需要时再读具体文件。
4. **隔离**：项目事实不写入员工全局记忆或技能包。
`,
      'decisions/D-001-project-truth.md': `---
id: D-001
title: 项目知识以 .project/ 为唯一真相源
status: accepted
date: 2026-12-19
---

# D-001 项目知识以 .project/ 为唯一真相源

## 背景

员工在不同项目之间流动。如果项目事实进入员工全局记忆或技能包，会造成项目之间的知识混乱。

## 决定

1. 项目知识保存在项目工作区的 \`.project/\` 目录下，人和员工直接编辑这些文件。
2. 员工只带自己的人设、记忆、技能包和模型绑定进入项目；项目知识按当前群聊绑定的工作区读取。
3. 决策只追加；摘要块由工具生成，不手改。

## 后果

- 同一份事实只存一处，摘要与索引都是派生产物。
- 跨项目隔离需要在注入作用域、技能分配和记忆写入闸门上做结构性保证。
`,
      'tasks/task-silver-1.md': `---
id: task-silver-1
title: 设计项目知识索引与摘要注入方案
roomId: room-bizfin
assignee: 银狼
status: doing
priority: high
createdBy: 你
---

# 设计项目知识索引与摘要注入方案

以 \`.project/\` 为唯一真相源，给出索引、摘要块与按需读取方案；项目事实不复制进员工记忆。

## 验收标准

- [ ] 索引覆盖 features / issues / plans / decisions
- [ ] 摘要块由工具生成，带版本号，不手改
- [ ] 员工按需读取，不把整本资料塞进上下文
`,
    },
  },
  {
    id: 'proj-crew',
    name: 'dsh-crew · 插件本身',
    path: 'E:\\agentool\\dsh-crew',
    desc: 'DSH 原生一人公司插件。当前处于 UI 原型阶段：数据保存在浏览器本地，不调用模型、不读写真实项目目录。',
    stack: ['DSH Plugin', 'React', 'Cordis'],
    updatedAt: Date.now() - 3 * 60 * 1000,
    files: {
      'README.md': PROJECT_README,
      'project.yaml': `name: dsh-crew
description: DSH 原生的一人公司插件 —— 员工库、临时群聊小组、项目知识
owner: Rolland
stack:
  - DSH Plugin
  - React
  - Cordis
modules:
  crew-client:
    paths: [src/client]
    note: 员工库 / 群聊 / 任务卡 / 项目视图（UI 原型）
  crew-host:
    paths: [lib/index.js]
    note: 目前保持最小；真人执行与持久化在下一阶段
`,
      'decisions/D-001-no-team-object.md': `---
id: D-001
title: 不设独立「团队」对象；员工库就是公司，群聊是临时小组
status: accepted
date: 2026-12-19
---

# D-001 不设独立团队对象

## 决定

- 员工库 = 整个公司，是唯一的员工集合。
- 群聊是按任务临时拉起的小组：主题、群规、工作区、成员及群内责任定位。
- 项目是大任务集合，群聊是小任务集合。
- 群聊成员共享房间上下文；第一版由人点名唤起，第二版加入 AI 员工互相 @ 自动接棒与深度上限。
`,
      'features/F-employee-library.md': `---
id: F-employee-library
title: 员工库与独立员工数据包
status: building
owner: 优菈
---

# 员工库

每位员工拥有独立的：名字、头像、人设/性格（灵魂）、记忆、技能包、模型绑定。

模型不可用或调用故障时头像置灰并提示原因，不静默换模型。

员工数据可导出为数据包（配置 + 人设 + 记忆 + 技能包 + 头像），不包含 API 密钥、会话日志与项目知识。
`,
      'tasks/PLAN.md': `# UI 原型任务

- [x] 隔离开发实例与插件骨架
- [x] 员工库界面（卡片、编辑抽屉、置灰态、导入导出）
- [x] 群聊界面（房间列表、新建向导、聊天区、状态/工具/审批展示）
- [x] 任务卡（创建、分配、状态流转、系统事件）
- [x] 群聊设置（主题、群规、显示档位、成员职责）
- [x] 项目知识只读预览
- [ ] 用户 UI 走查与问题修正
- [ ] 下一阶段：Host 持久化与真实员工执行
`,
    },
  },
  {
    id: 'proj-novel',
    name: '铃兰 · 网文创作项目',
    path: 'E:\\agentool\\dsh-crew\\.dev\\demo-project',
    desc: '都市现实打脸爽文《铃兰》的创作目录（演示路径，不会读写真实磁盘）。记忆只存进度指针，正文与设定写进项目目录。',
    stack: ['小说创作', '设定集'],
    updatedAt: Date.now() - 4 * 60 * 60 * 1000,
    files: {
      'README.md': `# 《铃兰》项目目录

这是创作项目的真相源目录；在正式版 Crew 中，项目的 \`.project/\` 保存项目知识，小说正文放在项目自己的资料目录。

## 约定

- 记忆只存进度指针：项目位置 + 当前阶段 + 关键决策。
- 人物卡、伏笔追踪表、章节细纲写进项目文件。
- 项目资料不写进写手的通用技能包 \`g113593\`。
`,
      'project.yaml': `name: 铃兰
description: 都市现实打脸爽文 · 重生修真者「以战养战」
stage: 设定阶段
memoryPolicy: 只存导航指针，正文存项目文件
`,
      '设定/01-核心设定.md': `# 核心设定

- 品类：都市现实打脸爽文
- 主角：重生修真者，走「以战养战」路线
- 金手指边界：待锁定（防止后期战力失控）
- 规划：50 章
`,
      '设定/03-人物卡.md': `# 人物卡（待整理）

> 负责人：薇薇安（当前模型不可用，任务卡阻塞中）

每张角色卡应包含：身份 / 性格标签 / 行为模式（冲突反应、说话方式、小动作）/ 动机 / 成长弧 / 关系网络 / 登场章 / 状态。
`,
      '设定/05-伏笔追踪.md': `# 伏笔追踪表（待整理）

| 编号 | 伏笔 | 埋设章 | 回收计划 | 状态 |
| --- | --- | --- | --- | --- |
| 待补充 |  |  |  |  |
`,
      'tasks/task-novel-1.md': `---
id: task-novel-1
title: 整理《铃兰》角色卡与伏笔追踪表
roomId: room-novel
assignee: 薇薇安
status: blocked
priority: medium
---

# 整理《铃兰》角色卡与伏笔追踪表

把现有设定整理成角色卡与伏笔表，标注已埋未收的伏笔；等资料整理负责人的模型恢复后继续。
`,
    },
  },
];

function ProjectsView({ state }) {
  const [selectedId, setSelectedId] = useState(DEMO_PROJECTS[0].id);
  const [selectedFile, setSelectedFile] = useState('README.md');
  const project = DEMO_PROJECTS.find(p => p.id === selectedId) || DEMO_PROJECTS[0];
  const fileKeys = Object.keys(project.files || {});
  const activeFile = fileKeys.includes(selectedFile) ? selectedFile : (fileKeys[0] || '');
  const relatedRooms = state.rooms.filter(r => r.projectId === project.id || r.workspacePath === project.path);
  const selectProject = id => {
    setSelectedId(id);
    setSelectedFile('README.md');
  };

  return h('div', { className: 'crew-view' },
    h('div', { className: 'crew-view-head' },
      h('div', null,
        h('div', { className: 'crew-view-title' }, '项目'),
        h('div', { className: 'crew-view-sub' }, '项目知识是项目自己的，只留在工作区的 .project/ 目录里；员工换到别的项目时，不会带着这些知识走。本页为只读演示预览，不读写真实磁盘。'),
      ),
    ),
    h('div', { className: 'crew-projects' },
      h('aside', { className: 'crew-project-list' },
        h('div', { className: 'crew-pane-head', style: { padding: '8px 6px 6px' } },
          h('div', { className: 'crew-pane-title' }, `项目工作区 · ${DEMO_PROJECTS.length}`),
        ),
        DEMO_PROJECTS.map(p => h('button', {
          key: p.id, type: 'button', className: 'crew-project-item' + (p.id === project.id ? ' active' : ''),
          onClick: () => selectProject(p.id),
        },
          h('div', { className: 'crew-project-item-name' }, p.name),
          h('div', { className: 'crew-project-item-path', title: p.path }, p.path),
          h('div', { className: 'crew-row', style: { gap: '4px', flexWrap: 'wrap', marginTop: '2px' } },
            h(Chip, { tone: 'brand', outline: true }, '.project/'),
            state.rooms.some(r => r.projectId === p.id || r.workspacePath === p.path)
              ? h(Chip, { outline: true }, `${state.rooms.filter(r => r.projectId === p.id || r.workspacePath === p.path).length} 个群聊`)
              : null,
          ),
        )),
        h('div', { className: 'crew-side-note', style: { margin: '10px 4px 0' } },
          '正式版里，项目目录由你和员工共同维护；员工通过读取与结构化工具按需访问。'),
      ),
      h('div', { className: 'crew-project-detail' },
        h('div', { className: 'crew-panel' },
          h('div', { className: 'crew-row-between' },
            h('div', { className: 'crew-panel-title', style: { margin: 0 } }, h(Icon, { name: 'folder', size: 15 }), project.name),
            h('div', { className: 'crew-row', style: { gap: '5px', flexWrap: 'wrap' } },
              (project.stack || []).map((s, i) => h(Chip, { key: i, outline: true }, s)),
            ),
          ),
          h('div', { className: 'crew-project-pathline', style: { marginTop: '10px' } }, h(Icon, { name: 'folder', size: 12 }), project.path),
          h('div', { className: 'crew-project-desc' }, project.desc),
          h('div', { className: 'crew-row', style: { gap: '6px', flexWrap: 'wrap', marginTop: '10px' } },
            h(Chip, { tone: 'success' }, '项目知识不外带'),
            h(Chip, { tone: 'brand' }, '一个群聊绑定一个项目目录'),
            h(Chip, null, '多仓库支持以后再说'),
          ),
        ),
        h('div', { className: 'crew-panel' },
          h('div', { className: 'crew-panel-title' }, h(Icon, { name: 'chat', size: 15 }), `绑定这个项目的群聊（${relatedRooms.length}）`),
          relatedRooms.length === 0
            ? h('div', { className: 'crew-helper' }, '还没有群聊绑定到这个项目。')
            : relatedRooms.map(r => h('div', { key: r.id, className: 'crew-room-ref' },
              h(Icon, { name: 'chat', size: 13 }),
              h('span', { style: { fontWeight: 600 } }, r.name),
              h('span', { className: 'crew-helper', style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, r.topic),
              h(Chip, { tone: 'brand' }, `${MODE_NAME[displayModeOf(r)]}模式`),
            )),
        ),
        h('div', { className: 'crew-panel' },
          h('div', { className: 'crew-row-between', style: { marginBottom: '9px', gap: '10px', flexWrap: 'wrap' } },
            h('div', { className: 'crew-panel-title', style: { margin: 0 } }, h(Icon, { name: 'file', size: 15 }), '.project/ 项目知识'),
            h('span', { className: 'crew-helper' }, '只读预览 · 内容为演示数据'),
          ),
          h('div', { className: 'crew-file-layout' },
            h('div', { className: 'crew-file-tree' },
              fileKeys.map(key => {
                return h('button', {
                  key, type: 'button', className: 'crew-file-item' + (key === activeFile ? ' active' : ''),
                  onClick: () => setSelectedFile(key), title: key,
                },
                  h(Icon, { name: 'file', size: 12 }),
                  h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, key),
                );
              }),
            ),
            h('div', { className: 'crew-file-content' },
              h('div', { className: 'crew-file-content-head' }, h(Icon, { name: 'file', size: 12 }), `.project/${activeFile}`),
              h('pre', { className: 'crew-file-pre' }, (project.files && project.files[activeFile]) || ''),
            ),
          ),
          activeFile === 'README.md' ? h('div', { className: 'crew-warnbox', style: { marginTop: '10px' } },
            h(Icon, { name: 'shield', size: 14 }),
            h('div', null, '这就是 .project/README.md 的编辑规则：员工可以维护 .project 文件，人主要写任务；决策只追加，摘要块由工具生成、不手改。正式版会把这段规则与默认模板写入新项目的 .project/。'),
          ) : null,
        ),
      ),
    ),
  );
}
