# dsh-crew 规划（讨论稿）

> 状态：第一阶段 U0–U6 已完成；**E1 Host 持久化、E2 项目知识协议、E3 单员工真实执行、E4 群聊编排、E5 员工长期记忆文件、E6 第二版自动接棒/上下文压缩/用量统计、E6.5 人工询问与权限请求、E7 导入导出与 RS 旧员工适配均已完成并在隔离实例验证**（最新 E7 实例：12748 / `.dev/e7-home` / profile `crew-e7`；旧预览 12744–12747 保留未动）。旧实例 12741/12742/12743/12744/12745/12746/12747 未被重启或改动。开发与代码审查文档见 `docs/DEVELOPMENT.md`、`docs/E7-IMPORT-EXPORT.md`。本文记录已确认的口径与待确认项。

## 1. 一句话定位

DSH 原生的「一人公司」插件：全局员工库 + 临时群聊小组 + 项目工作区（`.project/`）。

## 2. 已确认的业务口径

1. **没有独立的团队对象。** 员工库就是整个公司；群聊是为某个任务临时拉起的小组，有主题、群规、工作区和成员在群里的责任定位。项目是大任务集合，群聊是小任务集合。
2. **群聊成员必须知道其他成员干了什么。** 房间的公共上下文对所有成员可见；第一版由人点名驱动，第二版实现 AI 员工互相 @ 自动接棒，必须有轮数/深度上限。
3. **一个群聊绑定一个项目目录。** `.project/` 沿用 Ravendell Studio 的 `project.yaml / features / issues / plans / decisions` 约定；多仓库以后再说。
4. **`.project/` 由员工维护，人也读写。** 人主要写任务；编辑规则写在 `.project/README.md` 里；决策只追加；摘要类内容由工具生成。常用操作提供结构化工具，但不禁止员工直接编辑文件。
5. **员工有独立的人设、记忆、技能包、模型绑定。**
   - 技能包独立，可引用/安装 DSH 技能，但只分配给指定员工。
   - 记忆以显式沉淀为主（用户说「记住」或员工提议 → 用户确认后写入）。
   - 项目事实默认只留在项目里，不自动进入员工全局记忆或技能。
   - 知识量与效率的平衡仍在探索，实现上要可观察、可配置、可迭代。
6. **模型按员工绑定** `{provider, model, reasoningEffort?}`，来源是 DSH 当前模型目录；第一版不做房间级覆盖。模型不可用或调用故障时，该员工头像置灰并提示原因，不静默换模型。
7. **第一版所有员工共用同一套 DSH 工作区权限与审批机制**；按岗位限制工具是后续增强。
8. **群聊展示程度可在群聊设置里调整**；任务卡功能要实现。
9. **不迁移 Hermes 运行时。** 先复制几个 RS 员工数据作参考和测试夹具；导入/导出员工数据本身是一个功能，开发稳定后再正式导入旧员工。

## 3. 待确认的细节

1. **任务卡形态（原型已按默认实现，待真持久化时定存储）**：房间内轻量任务板，字段：标题、说明与验收标准、负责人、状态 todo/doing/blocked/done、优先级、创建人、创建/更新时间、关联消息。人可创建/分配；正式版员工可通过工具创建/认领/更新；状态变更作为房间系统事件进入上下文。原型把任务卡与系统事件存在浏览器本地；正式版存储位置（`.project/tasks/` 还是插件库）待真持久化阶段定。
2. **群聊显示档位（已按默认实现）**：`简洁`（最终回复 + 输入中提示）/ `标准`（+状态与任务卡变更）/ `详细`（+工具调用摘要与等待审批提示）；完整工具轨迹看对应 DSH Session；不展示模型完整思维链。
3. **员工导入导出包范围（原型已按 .json 实现）**：员工配置 + 人设 + 记忆 + 技能包 + 头像；不含 API 密钥、会话日志、项目知识；模型绑定导入后重新校验。另提供整库批量导出，导入同时支持单员工包与整库包。
4. **「知悉」语义**：成员在下一次被唤起时收到房间里其他成员新产生的工作成果/公共消息；别人说话不会自动唤醒它（自动唤醒属于第二版 @ 接棒）。

## 4. 技术边界（DSH 0.3.0-rc.4）

- 形态：一个原生 bundle，Host 插件（领域数据、存储、编排、工具）+ Client 插件（侧边栏入口 + `main` 主面板）。
- 员工运行时：每个「员工 × 房间」一个独立 DSH Agent/Session，`cwd` = 房间工作区，模型来自员工绑定（`agents.create/resume` 的 `agentOptions`），人设通过该 Agent 作用域的 system prompt 注入，技能按员工作用域提供。
- 数据：员工/房间/消息/任务等运行数据放 `DSH_HOME` 下的插件存储；项目知识只在工作区 `.project/`。
- 隔离风险：DSH 的 workspace-write 文件沙箱主要限制写，普通文件读可越过工作区；全局技能默认所有 Agent 可见。跨项目知识不泄漏必须靠作用域注入 + 员工技能/记忆隔离 + 晋升闸门，不能只靠提示词。

## 5. 任务列表（UI 与交互优先）

### 第一阶段：安全开发环境 + UI 原型（不调用真实模型）

- [x] **U0 隔离开发壳**：`scripts/dev-instance.ps1` 启动独立 DSH Web 实例（独立 `DSH_HOME`、专用 profile、独立端口如 12741、`--no-open`）；不触碰日常 `desktop` profile 与 12740 实例。
- [x] **U1 插件骨架**：可安装 bundle（包清单、cordis patch、locale、图标、详情文档）；Client 注册侧边栏「Crew」入口和主面板；Host 半边保持最小（`apply(){}`）。
- [x] **U2 演示数据与数据形状**：Employee / Room / RoomMember / Message / TaskCard 的 JS 数据形状；从 RS 复制整理 4 位员工（头像 + 精简人设/记忆）作为 seed fixtures。
- [x] **U3 员工库界面**：员工卡片（头像、名字、岗位、模型徽标、不可用置灰态）；新建/编辑抽屉（基本资料、人设/性格、模型选择、技能包、记忆、头像上传）；导入/导出已真实可用（.json）。
- [x] **U4 群聊界面**：房间列表与新建向导（主题、群规、绑定工作区、拉员工并填群内责任定位、显示档位）；聊天区（发送者头像、@ 提及、消息、思考/调用工具/等审批状态、最终回复）；成员/群设置侧栏。
- [x] **U5 任务卡界面**：房间内任务板/侧栏；卡片创建、分配、状态流转、优先级、关联消息；任务卡变更以系统事件写入消息流。
- [x] **U6 群聊设置**：展示档位三档切换；群规、主题、成员职责编辑；模型不可用员工置灰与提示；保存后生效。
- [ ] **U7 UI 评审与交互走查**：自动化 Edge headless 走查已通过（0 console errors；覆盖建员工/导出导入/置灰恢复、建群、点名回复、三档显示、任务卡、项目预览、重置）。**等待你在开发实例里人工点验并反馈体验问题。**

> 原型已知边界：所有数据仅存在当前浏览器 `localStorage`；演示回复为脚本化固定文案；员工技能/记忆不参与真实推理；项目页只读且为演示数据；头像上传上限 900KB（演示设计，正式版会做压缩/存储）。开发实例地址由 `npm run dev` 打印（带 token）。

### 第二阶段：真数据与真执行（仍在隔离实例验证）

- [x] **E1 Host 领域服务与持久化**：员工/房间/成员/消息/任务卡 CRUD；存储 schema、迁移、重启恢复；UI 切换到真实 Host API。
  - 实现：`src/host/domain.js`（纯领域命令）、`store.js`（`$DSH_HOME/dsh-crew/state.json` 原子写入 + Promise 队列串行提交 + 损坏备份重播种）、`seed.js`（4 员工/2 群聊/5 任务卡种子，头像读 `fixtures/avatars`）、`catalog.js`、`index.js`（可选注入 `webServer`，注册 `GET /dsh-crew/api/state` 与 `POST /dsh-crew/api/command`，同源校验、JSON Content-Type、4MB 上限、CrewError 映射 HTTP 状态、Host 永不因存储失败阻断启动）。
  - Client：`src/client/api.js` 调用 Host；`CrewBootstrap` 启动时探测 Host API，可用则 `mode=host`，旧 Host 无 API 时自动回退 `mode=demo`（localStorage），避免打断正在查看的旧实例；顶栏徽标显示 `Host 持久化 · 本地` / `UI 演示 · 本地数据`；所有增删改与演示回复状态都经 Host 命令落盘；临时 status 消息只在内存中，不写盘，刷新不会卡在“思考中”。
  - 验证：`node --test tests/*.test.mjs` 19/19 通过；独立测试实例（12742，独立 `DSH_HOME=.dev/e1-home`、profile `crew-e1`、staged 包 `.dev/e1-app`）上 Edge headless 全量 UI 回归通过、0 console errors；创建员工/任务 → 刷新页面 → Host 重新水合通过；`state.json` 落盘、重置回种子通过；12741 旧实例上的新客户端自动回退 demo 模式验证通过。
  - 说明：E1 的任务卡与消息目前存于 Host JSON（演示回复仍为客户端脚本调用 Host 命令落盘）；`.project/tasks/` 真文件存储与模型/Agent 真实执行在后续阶段。
- [x] **E2 项目知识协议**：`.project/` 读取、索引/摘要、结构化操作（状态、issue、决策、任务）；`.project/README.md` 默认编辑规则；真实 Host 读写并在 Projects 视图可用。
  - 实现：`src/host/project-format.js`（无依赖 YAML 子集/frontmatter 解析、默认 README 编辑规则、确定性 SUMMARY 渲染）；`src/host/project.js`（`ProjectKnowledge`：overview/ensureInit/readFile/writeFile/updateStatus/createIssue/appendDecision/upsertTask/syncSummary，路径/扩展名/大小/符号链接防护）；`src/host/workspaces.js` + `demo-workspaces.js`（演示工作区固定在 `$DSH_HOME/crew-workspaces/`，首次复制 `fixtures/demo-projects`，不覆盖已有文件）；`src/host/index.js` 注册 `GET /dsh-crew/api/projects`、`/project`、`/project/file` 与 `POST /api/command` 的 `project.*` 命令（仅允许被群聊绑定的工作区）。
  - 存储迁移：`state.json` schema 升到 v2；E1 种子里指向 `D:\workspaces\neon-courier` / `D:\workspaces\cloud-post` 的旧演示路径在加载时迁移到隔离演示工作区；其他自定义路径不动。
  - 编辑规则：已有决策正文不可修改（`decision_append_only` 409），新增决策可取代旧决策并把旧条目状态改为 `superseded`；`SUMMARY.md` 为工具生成保留文件（直接写返回 `reserved_file` 403）；默认 README 写明目录、编辑规则与 Agent 约定；已有 README/project.yaml 不被初始化覆盖。
  - Client：`src/client/projects-host.js` 在 E2 Host 上显示真实项目列表/文件，支持编辑保存、初始化、新建 Issue、追加决策（可取代）、新建任务文件、同步摘要；`SUMMARY.md` 只读；Host 暂无项目 API（旧 E1 进程）时自动回退静态 `ProjectsView`。新建群聊/群设置的项目下拉改为读取 E2 Host 项目列表（含回退）。
  - 验证：`npm test` 27/27 通过（新增 8 项 E2 测试）；12743 独立实例上 Node fetch API 走查通过（projects/overview/README/createIssue/status/appendDecision+supersedes/upsertTask/全部拒绝码）；Edge headless 全量 E1+E2 UI 回归 0 console errors；E2 Projects 面板真实编辑 README、创建 `I-002`、追加 `D-002` 并取代 `D-001`、写入 `T-001`、切换《云鲸邮局》无串数据全部通过并落盘验证；12741/12742 旧实例刷新回退验证无页面异常。
  - 说明：结构化操作已作为 Host 领域 API/界面就绪；E3/E4 已把它们注册为员工可调用工具（见下）。
- [x] **E3 单员工真实执行**：Agent 创建/恢复、模型绑定、人设注入、技能作用域；模型目录变化与故障的置灰/恢复；取消与错误提示。
  - 实现：`src/host/crew-agents.js`（`CrewOrchestrator`）通过 DSH 公共 `ctx.agents.create/resume` 为每个「群聊 × 员工」创建独立 DSH Agent 与持久 Session（`$DSH_HOME/dsh-crew/agent-bindings.json` 保存绑定；重启后 `agents.resume` 恢复同一会话）。`setup(agentCtx, agent)` 注入员工人设 system prompt 段（`dsh-crew:identity`）、专属技能包说明（`dsh-crew:skills`），`agentCtx.tools.restrict({deny:['skill']})` 关闭全局内置 skill，只注册该员工专属的 `crew_skill` 加载器与 Crew 工具；模型选项由员工 `model` 绑定给出，并在 resume 时通过 `agent.model.select` 覆盖回员工当前绑定。
  - 实时模型目录：`GET /dsh-crew/api/models` 从 DSH `modelController.catalog()` 读取 true 供应商/模型列表与 per-employee availability；Client 启动时用实时目录替换 `MODEL_CATALOG`，员工编辑器下拉即 DSH 当前模型目录；绑定不在目录中的员工（种子薇薇安）头像置灰、离线、不能被唤起；运行时调用故障写入 `state.runtimeFaults`，同样置灰并显示原因（`modelUnavailableReason`），编辑保存员工或再次 @ 重试成功后恢复。
  - 取消与错误：`POST /api/command` 的 `agent.cancel` 取消当前房间/员工运行中与排队任务；真实 Agent 取消后写房间系统事件「已停止 X 的本轮工作」，不记为故障；模型调用错误写「⚠ X 调用失败：…」系统事件并设置 runtime fault（重试/保存后恢复）。
  - 验证：`tests/agents.test.mjs` 6 项（live catalog、availability、故障置灰+重试恢复、persona/skill/tool scope、取消/排队、会话持久化重启 resume、trace、上下文增量）与 E3 真实模型联调：12744 上 优菈 用 `deepseek-account/deepseek-flash`、银狼 用 `yitian/gpt-6.1-sol`、派蒙 用 `yitian/deepseek-v4.1-flash` 均真实回复；真实重启后优菈仍是同一 DSH Session `cc28b69c-…` 并记得自己创建的任务卡；`creative` 技能未分配给优菈，调用 `crew_skill` 被拒（「未分配给你」）；取消真实长回复后房间收到「已停止 银狼 的本轮工作」且下一轮仍可用。
- [x] **E4 群聊编排**：@ 路由（按成员 id，忽略引用块）、@all、房间消息有序日志、每成员上下文增量注入、重启恢复、并发串行化；工具轨迹链接到 DSH Session；任务卡工具。
  - 实现：`domain.js messageSend` 忽略引用块（`> …` 行），支持 `@成员id` 与姓名，按成员 id 去重路由；Host API `message.send` 用实时目录 availability 覆盖静态目录计算 targets/skipped，随后 `orchestrator.handleUserMessage` 入队。每员工队列串行、不同员工并发执行；同一员工重复 @ 时第二轮排队。
  - 上下文增量：每个绑定保存 `cursorMessageId`；每轮把自上次同步以来的公共消息（用户、其他员工的真实回复、系统事件/任务卡变更）组成【Crew 群聊上下文同步】用户消息注入，同时附带项目 `.project` 摘要（细节按需调用工具读取）和群规/成员/岗位；员工自己的历史 assistant 回复不重复注入，已在它自己的 DSH Session 历史上。
  - Crew 工具：`crew_skill`、`crew_list_project`、`crew_read_project`、`crew_init_project`、`crew_update_project_status`、`crew_create_issue`、`crew_append_decision`、`crew_upsert_project_task`、`crew_task_list`、`crew_task_create`、`crew_task_update`；project 工具复用 E2 `ProjectKnowledge` 的规则/安全边界；任务卡工具走 Host `task.save` 并记录「操作人：员工名」。模型工具调用与最终文本自动落入房间消息（`demo:false`、`sessionId`、`trace`）。
  - 真实轨迹入口：员工真实回复上的「DSH 会话」链接打开「DSH 会话轨迹」弹窗（`GET /dsh-crew/api/session-trace?sessionId=…`，`CrewOrchestrator.getSessionTrace` 从真实 DSH Session 日志读取 user/assistant/tool_call/tool_result 事件，不是 Crew 自存副本）；会话同时通过 `workspaceRegistry.create(workspacePath, …)` + `workspace.attachSession(sessionId)` 挂进 DSH 工作区侧栏。
  - 验证：真实 @all 同时唤起 优菈/银狼/派蒙，三人并发跑、各自回复均能说出优菈刚创建的任务卡和 Issue I-002（来自房间增量，不是模型预设）；真实任务卡更新 `crew_task_list`+`crew_task_update` 把卡从优菈/待办改为派蒙/进行中并落盘系统事件；优菈调用 `crew_create_issue` 创建 I-002 并读 SUMMARY 证实刷新、`crew_list_project` 出现在工具轨迹；真实连发两轮到优菈得到 `running,queued → running → none`，最终两句回复同 Session；`tests/agents.test.mjs` 含引用块/id 路由测试。
  - 说明：第一版仍只由人的消息唤起员工，员工文本里的 @同事不会自动接棒（E6）；`.project/tasks/` 项目任务文件与群聊任务板任务卡仍是两套存储，工具已分别可用但未做自动双向同步；模型目录在页面刷新时重新读取。
- [x] **E5 员工长期记忆文件与技能包版本**（按用户 2026-12-19 澄清调整口径：记忆从「一条一条」改为**给员工设置容量（如 4000 字符或更多），员工自己写入维护一份记忆文件**；人工可查看/编辑）：
  - 实现：`src/host/memory.js`（`MemoryStore` + 字符计数/规范化/容量常量）；员工记录 `memory` 为单份文本、`memoryCapacity` 默认 4000（可调 100–200000）、`memoryUpdatedAt`；真实文件 `$DSH_HOME/dsh-crew/memories/<employeeId>.md` 在 Host 启动以及 `employee.save`/`employee.delete`/`library.import`/`state.reset`/员工工具写入后原子同步与清理；旧版条目数组与旧导出包在 store 加载/导入时自动合并为多行文本（容量默认 4000）。
  - 员工工具：`crew_memory_read` 返回记忆全文与 `used/capacity`；`crew_memory_write` 支持 `mode=replace`（全量重写/整理压缩）与 `mode=append`（追加）；超出容量直接拒绝并返回超出字符数，不截断、不改文件/状态（domain 与工具双层校验）。按 Unicode 字符计数（中文/emoji 各 1）。
  - 注入与隔离：`dsh-crew:memory` 专属 system prompt 段注入该员工记忆全文、容量与使用说明；记忆/容量变化进入 Agent fingerprint，下一轮自动 resume 同一 DSH Session 并刷新作用域；记忆只属于该员工，不注入其他员工，也不进入 `.project/`。技能包内置版本 v1.0.0（技能说明与 `crew_skill` 返回带版本），分配/作用域沿用 E3。
  - Client：员工编辑抽屉改为容量输入 + 单份记忆文件 textarea + 实时 `已用 / 容量` 计数 + 超限警告/保存拦截；员工卡片显示 `记忆 used/capacity 字符`；导出/导入仍携带记忆文本与容量；旧 demo localStorage 状态在加载时迁移。
  - 验证：`tests/memory.test.mjs` 4 项（Unicode 计数/条目数组规范化、domain 超限与非法容量拒绝且不截断、旧数据迁移、MemoryStore 文件镜像/删除清理/非法 id 拒绝）＋ `tests/agents.test.mjs` 新增 E5 场景（员工工具读写记忆、append、超容量拒绝不改文件、恰好容量成功、记忆变化下次唤起刷新 prompt、其他员工不可见/不可读、自己的文件互不影响）；`npm test` **38/38 通过**。12745 真实模型联调：优菈真实调用 `crew_memory_read` → `crew_memory_write(append)` → `crew_memory_read`，文件从 70 字符追加到 98/4000，银狼记忆文件不含该内容；人工在 UI 将容量改为 4200 并追加内容保存，文件与状态同步为 122/4200；下一轮优菈在同一 DSH Session 中真实回答「容量 4200、已用 122、最后一条是人工编辑验证…」；Edge headless UI 验证容量编辑/重开持久化、超容量警告与保存拒绝（状态/文件均不变），0 console errors。
  - 说明：按用户新口径，不再做旧的「记忆条目 + 逐条确认晋升」交互；人工在编辑抽屉直接查看/编辑记忆文件与容量，员工用自己的工具自主维护。外部 SKILL.md 安装/升级与技能包导入暂不在本阶段（内置技能包版本 v1.0.0 与按员工分配已就绪）。

### 第三阶段：团队协作增强与正式落地

- [x] **E6 第二版自动接棒**：AI 员工互相 @ 触发下一员工，轮数/深度上限、停止与防循环；房间摘要与上下文压缩；用量统计。
  - 实现：`src/host/handoff.js`（`MAX_HANDOFF_DEPTH=4`、`DEFAULT_HANDOFF_LIMIT=6`、1–12 校验、忽略引用块与 `@all` 的 AI 回复 @提及解析）；`src/host/context.js`（确定性房间增量格式化与压缩：超 24 条/12000 字符时自动把较早消息压缩为摘要，最近消息完整保留，最新消息永远保留，不额外调用模型）；`src/host/crew-agents.js`（`#scheduleHandoff`：每个用户消息链路限额（含最初点名）、深度上限、同员工同一链路只自动接棒一次防循环、跳过不可用员工并写系统事件；助手提示动态告知自动接棒开关/上限与规则；`#runTurn` 从真实 `assistant/message.usage` 汇总 token 并写 `usage.record`，含失败/取消分支；trace 携带 usage）。
  - 状态/API：`room.autoHandoff`（默认开）、`room.handoffLimit`（默认 6，1–12）随 room.create/update 持久化，修改写系统事件；`state.usage` 持久化 totals/byEmployee/byRoom（runs、input/output/total/cache read/write/reasoning tokens、durationMs），旧状态加载自动补默认值；`view.set` 支持 `usage`。
  - Client：群设置新增「AI 自动接棒」勾选与「自动接棒上限（轮）」输入；聊天头部标签显示 `自动接棒 · N 轮`；新增「用量」视图（`src/client/usage.js`：总 Token/运行次数/平均耗时/缓存/推理 + 按员工/按群聊明细）；系统事件展示自动接棒、防循环、上限等记录。
  - 验证：`tests/e6.test.mjs` 4 项（提及解析忽略引用/@all/姓名与 id、上下文压缩边界与预算、room 设置校验/事件/旧状态默认、usage 累计与旧状态迁移）＋ `tests/agents.test.mjs` 新增 2 项 E6 链路测试（自动接棒/防循环/usage 汇总；开关关闭、轮数上限、深度上限、引用与 @all 不触发）；`npm test` **44/44 通过**。12746 真实模型联调：人类只 @优菈，优菈回复中 @银狼 → 系统事件「自动接棒：优菈 → 银狼（第 2/6 轮，深度 1）」→ 银狼真实回复；两条回复来自不同 DSH Session；真实 loop 测试银狼回复 @优菈 被「防循环」拦截，不重复唤起；真实 usage 汇总 runs=4、totalTokens=38943、按员工/群聊落盘。Edge headless UI 验证 chat 头 chip、群设置开关/上限保存与系统事件、用量视图（总 38,943 / 按员工优菈 20,059、银狼 18,884）全部通过，0 console errors。
  - 说明：自动接棒是「人类消息驱动的链路」内的多棒接力，仍受每个用户消息的轮数/深度/防循环限制；不响应 AI 的 @all；重启时未完成的自动接棒队列不恢复（已完成的消息/Session/绑定/用量均持久化）。上下文压缩是确定性提取式摘要（非模型改写）。
- [x] **E6.5 人工询问与权限请求**（E7 前用户补充要求：询问等待时长可设置、超时如何处理、权限与 DSH 权限设置方式一致）：
  - 等待时长与超时：`room.hitlTimeoutSec`（默认 120 秒，可设 0–1800；0=一直等待），群设置「人工响应等待」；AI 询问与权限请求共用。**AI 询问超时** → answerer 以明确错误拒绝（“等待回答超时…不要假设用户已回答或同意”），卡片移除并写系统事件；**权限请求超时** → 返回 DSH approval outcome `rejected`（fail-closed，不默认授权），卡片移除、写系统事件、写入工具不执行。
  - 权限与 DSH 一致：不另建权限体系。`/dsh-crew/api/models` 返回 DSH `permissionPresets.catalog()` 的实时目录（本机：`read-only / workspace-write / danger-full-access`，默认 `workspace-write`）；群设置新增「权限预设（DSH 原生）」，选中后 `CrewOrchestrator.#ensureAgent` 通过 `permissionPresets.set(agent.session, preset)` 应用到本群员工 DSH Session（空值=不覆盖各会话自己的 DSH 预设）。DSH 内置工具继续使用原生沙箱 + approval 策略。
  - Crew 写入类工具（memory_write / init_project / update_project_status / create_issue / append_decision / upsert_project_task / task_create / task_update）在 `execute` 内调用 DSH `ctx.approval.request({agent, toolName, callId, reason})`，由 DSH 审批策略决定：`ask` → 进入 Crew HITL 卡片（允许一次 / 拒绝，仅本次、无 always allow）；`never` → DSH 直接拒绝、不弹卡片；结果 `allowed-once` 才执行写入，其余抛出权限未通过错误并原样告知模型。审计 `approval/asked` + `approval/decided` 由 DSH 追加到员工 Session 日志。只读工具不请求审批。
  - AI 询问：新增 `crew_ask_user` 工具（Crew 员工原本没有内置 `ask_user_question`），内部调用 DSH `ctx.userQuestions.ask` 原生通道；Host 根 ctx 注册 `approval/request` 与 `user-questions/request` 两个 waterfall answerer（`CrewOrchestrator.approvalAnswerer/questionAnswerer`），只接管 Crew 拥有的 Session，非 Crew 请求 `next()` 交还原生 answerer。群聊卡片 `HitlCard` 支持权限允许一次/拒绝、问题单选/多选/补充文字/跳过全部、倒计时；`hitl.answer` API 返回/清理挂起项。请求是进程内挂起项（不持久化，重启丢失且不会自动授权，与 DSH pending 语义一致）；停止房间/插件卸载会取消挂起项。
  - 状态/API：`room.hitlTimeoutSec`、`room.permissionPreset` 随 room.create/update 校验并写系统事件，旧状态补默认值；`GET /state` 返回 `pendingRequests`；`POST /command` 处理 `hitl.answer`；`/models` 返回 `permissions` 目录。
  - 验证：`tests/hitl.test.mjs` 3 项（超时助手/回答规范化、room 设置校验/事件/旧状态默认）+ `tests/agents.test.mjs` 新增 3 项（写入工具拒绝时不改任务/记忆且只读不请求审批、`crew_ask_user` 走 userQuestions、allow/reject/skip/选项过滤/超时/取消/非 Crew 委托、room permissionPreset 调 permissionPresets.set 同一 Session 切换）；`npm test` **50/50 通过**。
  - 12747 真实模型联调：优菈调用 `crew_task_create` 触发 DSH approval → `pendingRequests` 出现 approval（timeoutSec 120）→ 允许一次后任务卡创建成功、系统事件「✅ 已允许一次」；拒绝时任务未创建、模型回复不绕过；`hitlTimeoutSec=1` 真实超时 → 系统事件「权限请求等待超时（1 秒），按拒绝处理」、任务未创建；房间预设切到 `danger-full-access`（DSH approval=never）后，同一写入不弹卡片直接 `rejected`、模型如实说明，恢复 `workspace-write`；`crew_ask_user` 真实提问 → pending question → 回答 A → 模型最终回复「你选择了 A」。
  - Edge headless UI：群设置显示人工响应超时 120 与 DSH 三个权限预设；真实 approval 卡片（剩余 120 秒 / 请求权限 / crew_task_create / 允许一次 / 拒绝）点击允许后任务创建、系统事件落盘；真实 question 卡片（剩余 120 秒、选项 A/B、跳过全部、提交回答）选择 A 提交后卡片消失、模型回复「你选择了 A」；0 console errors。
  - 说明：群里的权限预设是房间级便捷项，实际写入仍由 DSH 对每个员工 Session 的权限预设/审批策略决定；Crew 自带写入工具全部参与 DSH approval，因此比部分 DSH 内置工具更保守（在 `ask` 下每次都需一次人工允许，不会记住 always allow）。
- [x] **E7 导入导出与旧数据接入**：员工包/员工库 v2 导出、v1 兼容导入、Host 导入规范化与预览、RS 旧员工白名单适配 CLI；已用 `.dev/seed` 的 RS 复制数据与合成夹具在隔离 12748 验证；正式导入真实旧数据仍需用户确认（未做）。
  - 格式与实现：`src/host/employee-format.js`（纯函数）定义 `dsh-crew.employee/2`、`dsh-crew.library/2`、`ravendell-studio.employees/1`；`buildEmployeePackage/buildLibraryPackage` 白名单导出（不含 id/密钥/会话/项目知识）；`normalizeImportPayload` 统一处理 v1/v2/数组/单员工/RS bundle，逐项 `items/warnings/skipped`。`domain.js libraryImport` 保留 v1 兼容并新增 `importedFrom` 溯源与严格头像白名单（png/jpeg/jpg/webp/gif base64 ≤2MB 字符）；Host 新增 `library.preview`（无副作用）与 `library.importPackage`（规范化→`store.command('library.import')`→`MemoryStore.syncFromState` 物化记忆文件）。
  - 记忆/头像规则：导入记忆超声明容量时自动把容量提高到实际字符数并 warning（≤200000，不截断；>200000 跳过该条）；头像非法/超限忽略并 warning；人设 >100000 截断并 warning；同名入库由 domain 重命名 `（导入）`，不覆盖。客户端导出 v2 由 `core.js buildEmployeePackageClient/buildLibraryPackageClient` 构造；Host 模式导入走服务端规范化，demo 回退用 `normalizeClientImportPayload` 轻量镜像。
  - RS 适配：`scripts/import-rs.mjs` 支持 `--input`（快照根/RS data home/单 profile）、`--dry-run`、`--out`、`--api+--token`、`--include-system`、`--no-avatars`；只读取 `SOUL.md`、`MEMORY.md`/`memories/MEMORY.md`、一张 `avatar.(bin|jpg|jpeg|png|webp)`、`digital-employees.json` 展示元数据；不读 `config.yaml/auth.json/.env/USER.md/skills/sessions`；CLI 与适配器双层跳过 RS 系统员工 `default/qingque`；`SOUL→soul`、`MEMORY→memory`、头像→data URL、`displayName→name`、`title→title`（缺省用 `styleSummary` 或「旧员工（RS）」）、`accent→color`；模型强制留空（不迁移 RS 凭据；导入后头像置灰，需在员工库重选 DSH 模型）；`handle=profile slug`、`importedFrom={kind:'ravendell-studio',profile,importedAt}`；容量 `max(4000,实际,声明)`。
  - 测试：新增 `tests/e7.test.mjs` 5 项（v2 导出白名单/回环、v1 兼容与容量不截断、RS 适配/系统员工/空模型、CLI 白名单安全（合成 RS 目录含 `SECRET_*` 的 config/auth/.env/USER.md/skills/default，产出 bundle 与 stdout 均不含这些内容）、Host 导入+记忆文件物化+重复导入改名）；新增合成夹具 `fixtures/rs-legacy-sample`（无真实数据）；`npm test` **55/55 通过**。
  - 12748 实测：CLI 导入合成夹具 1 人（旧同事·样本 60/4000、无头像、模型空）；CLI 导入 `.dev/seed/employees` RS 拷贝 4 人（eula 2103/4000、paimon 763/4000、silverwolf 1639/4000、vivian 0/4000，均有头像、记忆文件均物化），共 9 员工；Edge UI 验证员工库显示 9 人/6 离线、RS eula 卡片 `2103/4000 字符`；「导出全部」得 `dsh-crew.library/2`（9 人、约 1.95MB、无 id/session/secret 字段，含记忆/头像/容量/importedFrom）；将导出包经 UI 导入后重命名新增 9 人→18 人、18 个记忆文件；0 console errors。
  - 说明/边界：`.dev/seed/employees` 拷贝当前不含 `digital-employees.json`，故显示名/岗位回退为 slug/「旧员工（RS）」；真实 RS home 有该文件时会自动映射。真实旧数据的正式导入、头像压缩、RS 技能/USER.md 迁移未做（需单独确认/后续）；不把真实数据或凭据写入仓库 tracked 文件/日常 12740。
  - 开发文档：`docs/DEVELOPMENT.md`（架构/数据/API/DSH 集成/测试地图/已知限制/审查清单/里程碑索引）与 `docs/E7-IMPORT-EXPORT.md`（v2 格式、字段规则、RS 映射、CLI、安全不变量、实测证据）。
- [x] **E8 真项目试用与加固（2026-12-20 开发阶段完成；正式安装待验收后单独授权）**：新增 `scripts/data-backup.mjs`（备份/校验/恢复/状态，SHA-256 清单；restore --yes 保留旧数据）、`scripts/reset-dev-data.mjs`（仅 .dev，保留 profiles/凭据/备份，拒绝 junction/外部路径）；新增 `project.register` + `state.projects` + 项目页「添加工作区」（真实目录校验、重复合并、旧状态补 []、未登记路径仍 403）；左栏「项目群聊」样式对齐原生工作区（14px/32px/12px、仅 folder/chat 图标区分）。`npm test` **94/94**。隔离 dogfood（`.dev/e8-app`/`.dev/e8-home`/`crew-e8`/12750）用真实项目副本 `crew-dogfood`：UI 添加→初始化 `.project`→建群 `E8 真项目小组`→真实 DSH Agent 单轮回复确认项目名/联调连通（非 demo，约 3s）；发现并修复 Windows 反斜杠导致 project.id 截断的缺陷（`proj-crew-dogfood`）；备份校验 6 文件/63,532 字节。详见 `docs/E8-RUNBOOK.md`。未安装进日常 desktop profile；真实模型完整工具/HITL/停止/重置冒烟等保留在下方待办。
- [x] **E7 代码审查修复（2026-12-20）**：按独立审查报告 `E:\agentool\dsh-crew-E7-Code-Review.md` 分 5 批修复全部 **27/27** 项（R01–R27）；随后按复核报告 `E:\agentool\dsh-crew-E7-Fix-Verification.md` 补修全部 9 项边界（R11 stage-app v2 外部注册表+精确清单+物理 .dev 校验、R02 显式 ID 规范化+跨进程文件锁+创建回滚、R03 协调器缺失 fail-closed、R04 A→B→A 保存代次 token、R05 memoryVersion+逻辑单调时间戳冻结时钟、R08 旧无 workspaceKey 绑定保守新建+可见迁移说明、R09 未知 Host 活动轮询+状态提示、R18 旧低 rev idle 不停止轮询、R24 保存期间新修改保留+任务/员工超时对账）。`npm test` **90/90 通过**；隔离 Edge 浏览器复核脚本 `review-recheck-r04/r09/r18/r24.mjs` 全过；完整记录 `E:\agentool\dsh-crew-E7-Fix-Report.md` 与 `docs/DEVELOPMENT.md §10.1`；新验收预览 `.dev/review2-app` / `.dev/review2-home` / `crew-review2`（12749）。尚未做真实付费模型冒烟与人工验收签字。

## 6. 测试与安全策略

1. **开发期绝不先装日常 profile。** 用独立 `DSH_HOME` + 专用 profile + 独立端口启动第二个 DSH Web 实例；浏览器打开开发实例地址测试。日常 DSH 不受影响。
2. **不读写真实用户项目目录。** E2/E3/E4 的演示项目始终复制在隔离 `$DSH_HOME/crew-workspaces/` 下；真实项目目录仅在未来显式配置后才访问。
3. **真实执行联调仍在隔离实例。** E3/E4 的真实模型测试在独立 `DSH_HOME`/profile/端口中进行（`crew-e3`，12744）；开发实例使用本机已配置的模型路由（凭据只在被 `.gitignore` 忽略的 `.dev/e3-home/` 中，不进仓库）；不对日常 12740 实例的会话、插件、配置做修改。
4. **自动化 + 人工验收**：领域逻辑单测；组内路由/提示装配/存储恢复测试；必要时用真实浏览器走 UI；每个里程碑给你一份可点的开发实例地址和验收清单。
5. **正式安装是单独的一步。** 先备份 `C:\Users\Rolland\.dsh\profiles\desktop`；安装后通过插件管理禁用/卸载回滚；Host 插件初始化全部放在 Cordis 生命周期与错误兜底里，存储/RPC 异常不阻断 DSH 启动；提供一键重置开发数据脚本。

- [x] **左侧工作区「团队项目」入口与群聊 UI（2026-12-20 迭代完成）**：`src/client/sidebar.js` 独立分区「团队项目」使用 DSH 原生 folder-open/close（蓝）与 users（绿）图标、12px 树缩进、悬停箭头+菜单/新建按钮、折叠、重命名/在文件夹显示/项目资料库、目录选择器新建项目；群聊 UI 参考 Ravendell Studio（成员栏、马卡龙图标色、DSH 登录头像、添加/移出成员）。现行契约见 `docs/DEVELOPMENT.md §11.1/§11.2/§13`（§11 第一版仅为演进历史）。
- **发布前收口状态（2026-12-20 更新；证据见 `docs/DEVELOPMENT.md §13`）**：
  - [x] 真实模型完整链路（原待办 1）：**用户已验证群聊真实调用 Godot 并生成了可用 demo**（用户通知；非自动化测试范围）。
  - [ ] 独立代码复核（原待办 2）：**用户将稍后复核代码**；尚未由独立复核者重跑 `.dev/test-tools` 中的 Edge 浏览器辅助脚本。
  - [x] 两个独立 Host 并发写同一 `state.json`（原待办 3）：已补跨进程状态锁 + 锁内重读最新状态 + snapshot 刷新；`tests/concurrency.test.mjs` 4 项（两个独立进程、双 HTTP Host、15.8s 慢写入不抢占、token 释放不删新锁）与 `tests/e8.test.mjs` 7 项（含并发备份、失败清理、outDir 源内/junction 拒绝）通过；`npm test` **101/101**。
  - [x] 发布前文档统一（原待办 4）：`docs/DEVELOPMENT.md` 现行口径/历史基线标注/§3.2 并发契约/§7 模型刷新/§11 历史声明/§13 收口；`docs/E7-IMPORT-EXPORT.md` 单员工示例与字段表补 `memoryVersion` 语义和示例。
  - [ ] 正式安装到日常 `desktop` profile 并验证备份/禁用/卸载回滚（原待办 5）：按用户安排在其复核代码后执行；当前未做、未动日常 12740。
