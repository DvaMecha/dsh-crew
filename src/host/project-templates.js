// Project knowledge specification templates. The template version is
// independent from the plugin version; PROJECT_TEMPLATE_PLUGIN_VERSION records
// which release introduced the current template. Folder README files are
// system guides: hidden from project item lists/counts, but readable by tools.

export const PROJECT_TEMPLATE_VERSION = 2
export const PROJECT_TEMPLATE_PLUGIN_VERSION = '1.2.0'
export const PROJECT_GUIDE_KINDS = ['features', 'issues', 'plans', 'decisions', 'tasks', 'docs']

export const PROJECT_TEMPLATE_MARKER = `<!-- dsh-crew:project-template version=${PROJECT_TEMPLATE_VERSION} plugin=${PROJECT_TEMPLATE_PLUGIN_VERSION} -->`
export const FOLDER_GUIDE_MARKER = `<!-- dsh-crew:folder-guide version=${PROJECT_TEMPLATE_VERSION} plugin=${PROJECT_TEMPLATE_PLUGIN_VERSION} -->`

export const PROJECT_README_TEMPLATE = [
  '# .project 项目知识规范',
  '',
  PROJECT_TEMPLATE_MARKER,
  '',
  '本目录是项目的唯一知识真相源。当前系统模板版本：**' + PROJECT_TEMPLATE_VERSION + '**（引入版本 ' + PROJECT_TEMPLATE_PLUGIN_VERSION + '）。`project.yaml` 中的 `templateVersion` 必须与当前规范版本一致。',
  '',
  '## 目录与定位',
  '',
  '```text',
  '.project/',
  '├ project.yaml       项目元数据：name（项目名）、description、templateVersion、notes（项目笔记/说明，原话保存）',
  '├ README.md          本文件：目录总览、通用规则与阅读顺序（系统规范模板）',
  '├ SUMMARY.md         工具生成的摘要（包含项目笔记；不要手改）',
  '├ features/          已实现的功能块；格式详见 features/README.md',
  '├ issues/            问题与逐轮修复记录；格式详见 issues/README.md',
  '├ plans/             方案与任务依赖拓扑；格式详见 plans/README.md',
  '├ decisions/         长期规则与决策；格式详见 decisions/README.md',
  '├ tasks/             项目任务看板；格式详见 tasks/README.md',
  '├ summaries/         群聊阶段总结（AI 写、AI 读，用户可不感知；由 Crew 自动维护，不是业务条目）',
  '└ docs/              用户手写的需求、背景与资料；约定见 docs/README.md（只此目录内容显示在「文档」分类）',
  '```',
  '',
  '## 强制阅读规则',
  '',
  '1. **写文档前必须先读对应目录的 README.md**：各目录的 README 是该类文档的完整格式规范（字段、枚举、示例、编辑与归档规则），本文件只提供目录定位和通用规则。',
  '2. 各目录 README.md 是系统规范，不是业务条目：不出现在问题/方案/任务/功能/文档列表与计数中；读取项目知识时可按需读取。',
  '2.1 `summaries/` 保存 Crew 群聊的自动阶段总结，只供 AI 恢复群聊上下文；用户界面默认不展示。文件由 Crew 自动生成，不要当作用户资料或业务条目；需要时可用项目读取工具读取，最新摘要会由群聊运行逻辑提供给员工。',
  '3. 修改任何已有文档前先读该文档本身。旧文档与新模板不一致时 Host 会兼容读取；**编辑该文档时**按对应目录最新 README 升级为最新格式，其余旧文档和归档文档不做批量改写。',
  '4. 不得用普通写文件接口改写各目录 README.md；规范更新由项目界面的「整理文档」完成。',
  '',
  '## 通用规则',
  '',
  '- 项目知识只保存在本项目工作区的 `.project/` 中，不能读取或修改其他项目的知识；项目事实写入 `.project/`，不写进员工个人长期记忆。',
  '- 员工工作前先读取本文件、相关目录 README、生效中的决策以及 `docs/` 中的用户资料；用户需求优先，不确定时询问，不能虚构。',
  '- 文档使用 UTF-8 Markdown；结构化条目使用 `---` frontmatter 加正文，ID 与枚举值按各目录 README。',
  '- `SUMMARY.md` 由工具生成，包含 `project.yaml.notes`；不可手改。项目笔记请在项目界面编辑，保留原话。',
  '- **决策是长期规则**：执行力度分严格执行 / 规范 / 建议，可为全局或针对某个功能。AI 可以新增决策，不能删除；不能主动修改已有决策，只有用户明确要求修改并完成审批时才可修改；删除只能用户在界面手动操作。',
  '- 界面与工具都允许用户手动新增、修改、归档和删除条目；AI 工具按各自规则操作，写入类工具需要 DSH 审批。',
  '',
  '## 一般工作流程',
  '',
  '1. `docs/` 放用户手写的需求、背景和资料；用户对话提出需求后，AI 结合 docs、对话与生效决策形成方案（plans）和任务（tasks）。',
  '2. 任务执行后送审、逐轮记录问题（issues）；任务关联的问题全部关闭后任务完成，方案的全部任务完成后标记方案完成。',
  '3. 已交付能力沉淀为功能块（features），新版本通过 `supersedes` 取代并自动归档旧版本。',
  '4. 具体流程和边界约束属于决策，记录在 `decisions/`；不要写死在本文件。',
  '',
  '## 模板版本与整理',
  '',
  '- 当前 `templateVersion` 与根 README、各目录 README 的系统模板随插件版本发布；根 README 的模板标记记录引入它的插件版本。',
  '- 新模板版本只保证兼容读取旧业务文档，不批量重写旧文档；编辑旧文档时再按最新规范升级该文档。',
  '- 项目页的「整理文档」使用 DSH 默认模型，从旧根 README 中识别用户自己添加的项目级内容（**原话保留**，不改写）并移入 `project.yaml.notes`，随后更新根 README 与各目录 README 到最新模板。',
  '- 整理前旧文件会备份到 `.project/.backup/`；已有同名文件夹 README 若不是系统规范，会重命名为同目录的用户文件保留，不覆盖。',
  '- 如果没有可用的 DSH 默认模型，整理功能不可用。',
].join('\n') + '\n'

export const FOLDER_README_TEMPLATES = {
  features: [
    '# features/ · 功能块',
    '',
    FOLDER_GUIDE_MARKER,
    '',
    '## 目的',
    '',
    '`features/` 存放**已经实现**的功能块（不是需求池）。需求先经方案与任务实现、验证和审核，再沉淀到这里。',
    '',
    '## 文件格式',
    '',
    '文件名使用 `F-xxx-简短标题.md`，每文件一个功能块，含 frontmatter：',
    '- `id`（如 `F-001`）、`title`、`status`：`planned` 规划中 / `building` 实现中 / `done` 已实现 / `dropped` 已放弃。',
    '- `version`（默认 1）、`modules`（模块 tag 数组，可多个，如 `[projects, api]`）、`summary`（摘要简介）、`files`（涉及文件位置数组）。',
    '- 可选 `related`（关联方案/任务/问题/文档 id 等）、`supersedes`（取代的旧版本 id 或文件）。',
    '- 旧版本归档标记：`archived: true`、`archivedAt`、`supersededBy`。',
    '',
    '正文固定分节：`## 功能描述`（具体功能、使用方式、边界）、`## 实现方法`（关键实现、数据结构、交互/接口与文件位置）、`## 关联内容`、`## 处理说明`（处理方式及原因）。',
    '',
    '## 版本与归档',
    '',
    '- 新版本必须在 frontmatter 写 `supersedes: [旧版本 id]`；旧版本标记 `archived: true` 并写入 `supersededBy`。',
    '- 界面新建功能块或 `crew_save_feature` 选择「取代旧版本」会自动归档旧版本；界面「功能」页默认隐藏归档和已放弃条目，可切换显示。',
    '- 界面卡片只显示标题、状态、模块 tag、摘要；点击卡片可编辑完整内容。同一模块 tag 颜色固定。',
    '- 旧格式兼容读取；编辑旧功能块时先核对本 README，并按最新字段/分节格式更新该文件。',
  ].join('\n') + '\n',

  issues: [
    '# issues/ · 问题与修复记录',
    '',
    FOLDER_GUIDE_MARKER,
    '',
    '## 目的',
    '',
    '`issues/` 记录测试、审核或使用中发现的问题、优化与修复过程，支持逐轮修复和子问题状态跟踪。',
    '',
    '## 文件格式',
    '',
    '文件名使用 `I-xxx-简短标题.md`，每文件一个 issue，frontmatter 至少包含：',
    '- `id`、`title`、`status`、`type`、`severity`；可选 `module`、`files`（涉及文件列表）、`tasks`（关联任务 id 列表）。',
    '- `type`：`bug` / `optimization` / `security` / `performance` / `other`。',
    '- `severity`：`low` / `medium` / `high` / `critical`。',
    '- `status` 只用六种（frontmatter 写英文，界面显示中文）：`open` 待修复、`scheduled` 已排期、`on_hold` 挂起、`fixing` 修复中、`testing` 送测、`fixed` 已修复。新建默认 `open`。',
    '',
    '正文写清问题现象、复现与依据；`## 修复记录` 下逐轮追加：',
    '',
    '```markdown',
    '### 第 N 轮 · YYYY-MM-DD',
    '- 摘要：本轮修复了什么',
    '- 涉及文件：路径',
    '- 结果：待验证 / 已通过 / 未通过（可附备注）',
    '```',
    '',
    '不要覆盖上一轮记录；送测时写本轮摘要并设 `status: testing`；送测未通过把 `status` 改回 `open` 并把上一轮结果记为未通过；通过后设 `fixed`。',
    '',
    '## 多问题状态表',
    '',
    '一份 issue 包含多个子问题时，在正文加入 `## 问题状态` 表格；每行一个子问题，状态取值为待修复/已排期/挂起/修复中/送测/已修复（也可英文枚举），严重程度为阻断/严重/中等/一般。界面会按行显示分段进度条：已修复格为绿色，未修复按严重程度着色。复查或测试完成后直接改对应行状态，并把 frontmatter 总 `status` 同步为最新状态。',
    '',
    '## 审核与关闭',
    '',
    '- 代码审核前先看 issue 状态与修复轮次；只审核已经「送测」或「已修复」的本轮修改，尚未开始本轮修改的不要重复审核。',
    '- 测试发现问题时新建 issue，并用 `tasks: [当前任务 id]` 关联任务；任务卡显示关联 issue 状态。',
    '- 任务关联的问题全部关闭后才能完成任务；归档/删除由用户手动操作，已关闭问题保留作审计。旧格式兼容读取；编辑旧 issue 时按本规范升级该文件格式。',
  ].join('\n') + '\n',

  plans: [
    '# plans/ · 方案与拓扑',
    '',
    FOLDER_GUIDE_MARKER,
    '',
    '## 目的',
    '',
    '`plans/` 保存实现方案和任务依赖关系；界面以拓扑图展示方案到任务、方案之间的依赖。',
    '',
    '## 文件格式',
    '',
    '文件名使用 `P-xxx-简短标题.md`；frontmatter：',
    '- `id`（如 `P-001`）、`title`、`status`：`draft` 草案 / `active` 进行中 / `done` 已完成 / `dropped` 已放弃 / `superseded` 已被取代。',
    '- `tasks`：关联任务 id 数组（如 `[T-001, T-002]`）；`dependsOn`：前置方案 id 数组（如 `[P-001]`）。',
    '- 可选 `module`、`description`；任务也可用 `planId` 反向关联方案。',
    '',
    '正文写清目标、范围、约束、验收标准、风险与回滚路径以及任务拆分理由。方案的全部任务完成后将 `status` 标为 `done`；放弃时设 `dropped` 并在正文写明原因。',
    '',
    '方案拓扑按 `tasks` / `dependsOn` / `planId` 生成节点和连线；旧格式兼容读取，编辑旧方案时按本规范升级该文件。',
  ].join('\n') + '\n',

  decisions: [
    '# decisions/ · 规则与决策',
    '',
    FOLDER_GUIDE_MARKER,
    '',
    '## 目的',
    '',
    '`decisions/` 保存项目长期有效的规则和流程约定（例如一般开发工作流、任务边界），可作为全局规则或针对特定功能。',
    '',
    '## 文件格式',
    '',
    '文件名使用 `D-xxx-简短标题.md`；frontmatter：',
    '- `id`（如 `D-001`）、`title`、`status`：`accepted` 已生效 / `proposed` 提议中 / `superseded` 已被取代 / `rejected` 已拒绝。',
    '- `level` 执行力度：`strict` 严格执行（必须遵守，违反要停下说明）/ `standard` 规范（默认遵守，偏离需说明并获用户同意）/ `advisory` 建议（可权衡）。',
    '- `scope`：`global` 全局 / `feature` 特定功能；`scope: feature` 时 `feature` 填功能 id（如 `F-001`）。',
    '- `date`（YYYY-MM-DD）。正文写清规则内容、适用场景与例子；不要只写标题。',
    '',
    '界面按执行力度用马卡龙色系区分：严格执行红色、规范黄色、建议蓝色；列表信息块最高 250px 只显示摘要，点「查看」看完整规则。',
    '',
    '## 修改权限',
    '',
    '- 用户可以手动新增、编辑、调整执行力度、删除决策。',
    '- AI 可以新增决策（`crew_append_decision`）；不能删除决策；不能主动修改已有决策，只有用户明确要求修改并经 DSH 审批授权时才可调用 `crew_update_decision`。',
    '- 决策与流程规则写在本目录，不写死在 README 或员工记忆中。',
    '- 旧格式兼容读取；编辑旧决策时先按本 README 核对字段，并更新该文件到最新格式。',
  ].join('\n') + '\n',

  tasks: [
    '# tasks/ · 项目任务看板',
    '',
    FOLDER_GUIDE_MARKER,
    '',
    '## 目的',
    '',
    '`tasks/` 保存项目任务与 checklist，界面按未开始 / 开发中 / 测试中 / 已完成四列泳道展示；与群聊右侧的任务卡是两套存储。',
    '',
    '## 文件格式',
    '',
    '文件名使用 `T-xxx-简短标题.md`；frontmatter：',
    '- `id`、`title`、`status`：`todo` 未开始 / `doing` 开发中 / `testing` 测试中 / `done` 已完成。',
    '- `priority`：`low` / `medium` / `high`；`assignee`：负责人名称。',
    '- 可选 `planId`（所属方案）、`dependsOn`（前置任务）、`progress`（0–100 完成度）、`completion`。',
    '',
    '正文建议写清任务范围、验收标准和实现说明；正文中的 Markdown 清单 `- [ ]` / `- [x]` 用于计算完成度；没有显式进度时按清单或状态估算。任务阶段发现问题用关联 issue 记录（`tasks: [当前任务 id]`）。',
    '',
    '任务完成后设 `status: done`；任务关联的问题全部关闭后才算完成。界面支持新建/编辑/删除、状态流转、归档任务；旧格式兼容读取，编辑旧任务时按本规范升级该文件。',
  ].join('\n') + '\n',

  docs: [
    '# docs/ · 用户手写资料',
    '',
    FOLDER_GUIDE_MARKER,
    '',
    '## 目的',
    '',
    '`docs/` 存放用户手写的需求、背景、调研、会议记录和项目资料，是需求与背景的来源；不参与结构化状态流转。',
    '',
    '## 约定',
    '',
    '- 支持 `.md` / `.markdown` / `.txt` 等文本资料，可建子目录。',
    '- 文档不设 `id`/`status` 等业务字段；文件名和标题由用户决定。',
    '- **文档分类只显示 `docs/` 文件夹里的内容**；本文件 `docs/README.md` 是目录规范，不是用户文档，不会出现在文档列表、计数和 SUMMARY 文件索引中。',
    '- AI 应在形成方案/任务前先读相关 docs；除用户明确要求外，不主动改写或删除用户资料。',
    '- 旧资料保持原样兼容；如需更新格式，由用户编辑时处理，不做批量迁移。',
  ].join('\n') + '\n',
}

export function folderGuidePath(kind) {
  return `${kind}/README.md`
}

export function normalizeGuideRel(relPath) {
  return String(relPath || '').replace(/\\/g, '/').replace(/^\.\/+/, '').trim()
}

export function isFolderGuidePath(relPath) {
  const rel = normalizeGuideRel(relPath)
  const parts = rel.split('/')
  return parts.length === 2 && PROJECT_GUIDE_KINDS.includes(parts[0]) && parts[1].toLowerCase() === 'readme.md'
}

export function isGeneratedFolderGuide(content) {
  return String(content || '').includes('<!-- dsh-crew:folder-guide ')
}

export function projectGuideContent(kind) {
  return FOLDER_README_TEMPLATES[kind] || ''
}

export function normalizeProjectTemplateVersion(value) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 ? n : 0
}
