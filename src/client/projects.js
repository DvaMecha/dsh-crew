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
    id: 'proj-neon',
    name: "霓虹快递 · 独立游戏",
    path: "D:\\workspaces\\neon-courier",
    desc: "Godot 4 + GDScript 的 2D 俯视角像素动作游戏。当前迭代：用 Crew 小组推进竖切片玩法、第一关配送路线与 Boss 战原型。",
    stack: ['Godot 4', 'GDScript', 'Aseprite'],
    updatedAt: Date.now() - 12 * 60 * 1000,
    files: {
      "README.md": PROJECT_README,
      "project.yaml": "name: 霓虹快递 · 独立游戏\ndescription: Godot 4 + GDScript 的 2D 俯视角像素动作游戏。当前迭代：用 Crew 小组推进竖切片玩法、第一关配送路线与 Boss 战原型。\nowner: Crew Demo\nknowledgeBasePath: docs\nstack:\n  - Godot 4\n  - GDScript\n  - Aseprite\nmodules:\n  combat:\n    paths: [src/player]\n    owner: 优菈\n    note: 移动、闪避取消与连招手感\n  delivery:\n    paths: [src/delivery]\n    owner: 银狼\n    note: 配送订单、路线与计时\n  boss:\n    paths: [src/boss]\n    owner: 银狼\n    note: 首领战原型与阶段切换\nworkspaces:\n  - name: neon-courier\n    role: 玩法原型\n    path: .\n",
      "features/F-combo-dash.md": "---\nid: F-combo-dash\ntitle: 闪避取消与三段连招手感\nstatus: building\nowner: 银狼\nbusiness_goal: 让玩家在配送与战斗切换中感到跟手：普攻可被闪避取消，闪避结束能顺畅接上连招\nfrontend:\n  - 玩家动作状态机（待机 / 移动 / 三段普攻 / 闪避 / 受击）\n  - 命中停顿与屏幕轻震反馈\nbackend:\n  - 输入缓冲 150ms 与闪避取消窗口 120ms 的可调参数\n  - 伤害判定与连击计数由固定帧模拟驱动\n---\n\n# 闪避取消与三段连招手感\n\n## 玩法口径\n\n- 普攻每段可用闪避取消后摇，但命中与否决定连击计数是否保留。\n- 闪避带 8 帧无敌帧，结束后 120ms 内按普攻可直接接第三段收招。\n- 手感参数放在 `resources/combat.tres`，策划可热调，不改代码。\n\n## 验收\n\n- [ ] 冷却结束前 150ms 内的输入不会丢失\n- [ ] 任意普攻后摇可被闪避打断\n- [ ] 手柄与键盘输入都走同一套缓冲逻辑\n",
      "issues/I-001-input-buffer.md": "---\nid: I-001\ntitle: 闪避冷却结束前连按会吞输入\nstatus: open\nseverity: medium\nmodule: combat\n---\n\n# 闪避冷却结束前连按会吞输入\n\n## 现象\n\n闪避冷却最后 100ms 内再次按下闪避键，角色不会在冷却结束时立刻翻滚；连续测试 10 次约复现 4 次。\n\n## 临时方案\n\n优菈在任务卡里记录了阻塞项；在输入缓冲补齐前，玩家需要等冷却完全结束后再按。\n\n## 修复后\n\n把 `status` 改为 `fixed`，不要删除本文件。\n",
      "plans/P-slice-scope.md": "---\nid: P-slice-scope\ntitle: 竖切片原型范围与里程碑方案\nstatus: active\nmodule: game-design\naffectedBy: [F-combo-dash]\n---\n\n# 竖切片原型范围与里程碑方案\n\n1. **M1 手感原型**：移动、闪避取消与三段连招，目标 8 帧无敌帧与 150ms 输入缓冲。\n2. **M2 第一关**：一张 6 屏大小的俯视角配送街区地图，含一条主路线与两条可选支线。\n3. **M3 Boss 原型**：霓虹守卫三阶段招式，验证闪避与连招在压力下的可玩性。\n4. **边界**：只做 1 名可玩角色、3 个关卡、占位像素美术；正式美术与配音不进本次竖切片。\n",
      "decisions/D-001-topdown-pixel.md": "---\nid: D-001\ntitle: 采用 Godot 4 与 2D 俯视角像素风\nstatus: accepted\ndate: 2026-12-19\n---\n\n# D-001 采用 Godot 4 与 2D 俯视角像素风\n\n## 背景\n\n小团队要在 8 周内做出可玩竖切片，3D 资产与渲染管线成本过高；2D 俯视角更容易在短时间内打磨战斗手感与关卡节奏。\n\n## 决定\n\n1. 引擎使用 Godot 4 + GDScript，目标平台先做 Windows 桌面端。\n2. 美术采用 2D 俯视角像素风，竖切片阶段使用占位素材，分辨率 480×270 放大到 1440×810。\n3. 首期范围锁定 1 名可玩角色、3 个关卡、1 个 Boss 原型。\n\n## 后果\n\n- 战斗数值与输入缓冲放在可调资源文件里，方便策划与程序一起调手感。\n- 美术外包按 2D 像素规格报价，不再评估 3D 资产管线。\n",
      "tasks/task-silver-1.md": "---\nid: task-silver-1\ntitle: 设计闪避与连招判定窗口方案\nroomId: room-neon\nassignee: 银狼\nstatus: doing\npriority: high\ncreatedBy: 你\n---\n\n# 设计闪避与连招判定窗口方案\n\n给出输入缓冲、闪避取消窗口、无敌帧与连击计数的实现方案，并把参数拆成可调项写进 `resources/combat.tres`。\n\n## 验收标准\n\n- [ ] 闪避冷却结束前 150ms 内的输入会被缓冲并在冷却结束时消费\n- [ ] 普攻任意一段的后摇都可被闪避取消\n- [ ] 方案包含参数表、边界情况说明与可复现测试用例\n",
    },
  },
  {
    id: 'proj-crew',
    name: 'dsh-crew · 插件本身',
    path: 'D:\\workspaces\\dsh-crew',
    desc: 'DSH 原生一人公司插件。当前处于 UI 原型阶段：数据保存在浏览器本地，不调用模型、不读写真实项目目录。',
    stack: ['DSH Plugin', 'React', 'Cordis'],
    updatedAt: Date.now() - 3 * 60 * 1000,
    files: {
      'README.md': PROJECT_README,
      'project.yaml': `name: dsh-crew
description: DSH 原生的一人公司插件 —— 员工库、临时群聊小组、项目知识
owner: Crew Demo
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
    name: "云鲸邮局 · 奇幻小说创作项目",
    path: "D:\\workspaces\\cloud-post",
    desc: "奇幻治愈系《云鲸邮局》的创作目录（演示路径，不会读写真实磁盘）。记忆只存进度指针，正文与设定写进项目目录。",
    stack: ['小说创作', '设定集'],
    updatedAt: Date.now() - 4 * 60 * 60 * 1000,
    files: {
      "README.md": "# 《云鲸邮局》项目目录\n\n这是创作项目的真相源目录；在正式版 Crew 中，项目的 `.project/` 保存项目知识，小说正文放在项目自己的资料目录。\n\n## 约定\n\n- 记忆只存进度指针：项目位置 + 当前阶段 + 关键决策。\n- 人物卡、伏笔追踪表、章节细纲写进项目文件。\n- 项目资料不写进写手的通用技能包。\n",
      "project.yaml": "name: 云鲸邮局\ndescription: 奇幻治愈系 · 只在退潮时出现的屋顶邮局，替人投递写给过去与未来的信\nstage: 设定阶段\nmemoryPolicy: 只存导航指针，正文存项目文件\n",
      "设定/01-核心设定.md": "# 核心设定\n\n- 类型：奇幻治愈系\n- 舞台：海边小镇，只在退潮时出现的屋顶邮局\n- 主角：新来的见习邮差，能听见信封里的潮声\n- 主线：找回七封寄丢的信与邮局遗失的灯塔\n- 规划：12 章短篇\n",
      "设定/03-人物卡.md": "# 人物卡（待整理）\n\n> 负责人：薇薇安（当前模型不可用，任务卡阻塞中）\n\n每张角色卡应包含：身份 / 性格标签 / 行为模式（冲突反应、说话方式、小动作）/ 动机 / 成长弧 / 关系网络 / 登场章 / 状态。\n",
      "设定/05-伏笔追踪.md": "# 伏笔追踪表（待整理）\n\n| 编号 | 伏笔 | 埋设章 | 回收计划 | 状态 |\n| --- | --- | --- | --- | --- |\n| 待补充 |  |  |  |  |\n",
      "tasks/task-novel-1.md": "---\nid: task-novel-1\ntitle: 整理《云鲸邮局》角色卡与伏笔追踪表\nroomId: room-novel\nassignee: 薇薇安\nstatus: blocked\npriority: medium\ncreatedBy: 你\n---\n\n# 整理《云鲸邮局》角色卡与伏笔追踪表\n\n把现有设定整理成角色卡与伏笔表，标注已埋未收的伏笔；等资料整理负责人的模型恢复后继续。\n",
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
