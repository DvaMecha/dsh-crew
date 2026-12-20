# DSH Crew 开发与代码审查手册

> 面向后续维护者 / 代码审查 AI。产品口径与里程碑状态见 [PLAN.md](PLAN.md)，用户向说明见 [README.md](../README.md)，E7 导入导出格式规范见 [E7-IMPORT-EXPORT.md](E7-IMPORT-EXPORT.md)。
> 本文件以当前仓库源码为准（E1–E7），不是未来规划。2026-12-20 代码审查修复后的契约变更集中在 §10；若前文与 §10 冲突，以 §10 与源码为准；完整验收记录见 `E:\agentool\dsh-crew-E7-Fix-Report.md`。

## 1. 审查者 5 分钟上手

```powershell
cd E:\agentool\dsh-crew
npm test                 # 单元/结构测试（Node 内置 test runner，约数秒）
npm run build            # 同步 Host 模块 + 生成 lib/client.js
# 隔离真实模型实例（不碰日常 12740 / 旧预览）：
node scripts/stage-app.mjs --out-dir .dev/e7-app
pwsh -NoProfile -ExecutionPolicy Bypass -File .dev/start-e7.ps1
```

隔离预览约定：每个里程碑使用独立 `.dev/<name>-home`（独立 `DSH_HOME`）、独立 profile（`crew-<name>`）、独立端口（12741…12748）。`.dev/` 被 `.gitignore` 忽略，内含测试凭据/真实 RS 测试拷贝，**不要把 `.dev/` 内容提交或贴进 issue**。当前最新 E7 预览在 12748（`.dev/e7-home` / `crew-e7`）。

关键文件阅读顺序：

1. `src/host/index.js` — 插件入口、HTTP 路由、Cordis 事件注册。
2. `src/host/domain.js` — 状态机/命令与校验（纯函数，输入 payload → 新 state + result）。
3. `src/host/store.js` — JSON 持久化、原子写、串行队列、迁移、损坏恢复。
4. `src/host/crew-agents.js` — E3–E6.5 编排核心（真实 DSH Agent/Session、工具作用域、队列/自动接棒、HITL、用量）。
5. `src/host/employee-format.js` — E7 导出/导入与 RS 适配（纯函数；Host 与 CLI 共用）。
6. `src/client/index.js` + `rooms.js` + `people.js` — 客户端状态、真实模式轮询、群聊/HITL、员工库。
7. `tests/*.test.mjs` — 每个里程碑的可执行约束，改代码前先看对应测试断言。

## 2. 仓库结构

```text
src/host/                 Host 侧 ESM 源码（由 scripts/build.mjs 原样复制到 lib/）
  index.js                插件 apply(ctx)、路由、/state /models /projects /session-trace /command
  domain.js               applyCommand(state, command, payload) 纯状态转换 + CrewError
  store.js                CrewStore：state.json、rev、串行 Promise 队列、schema 迁移
  seed.js                 种子数据（4 员工/2 群聊/5 任务卡/种子消息/空 usage）
  catalog.js              静态模型目录回退（E1/E2 兼容）
  project-format.js       YAML 子集/frontmatter/SUMMARY 确定性生成
  project.js              ProjectKnowledge：.project 安全读写、编辑规则、结构化操作
  workspaces.js           隔离工作区根路径解析
  demo-workspaces.js      复制 fixtures/demo-projects 到 DSH_HOME/crew-workspaces
  memory.js               MemoryStore：记忆文件原子写/镜像/清理、字符计数与容量常量
  handoff.js              E6 自动接棒常量/限制/AI @提及解析
  context.js              E6 房间增量格式化、确定性压缩预算
  hitl.js                 E6.5 等待/超时助手、问题规范化
  employee-format.js      E7 v2 包构建/兼容解析/RS 适配/预览（纯函数）
  skills.js               内置技能包 v1.0.0 正文
  crew-agents.js          CrewOrchestrator（DSH Agent 生命周期、工具、队列、HITL、用量、轨迹）
src/client/               客户端单作用域脚本（无 JSX、无打包依赖，按序拼接）
  api.js                  Host API fetch 封装
  core.js                 常量、纯助手、种子回退、图标、Modal、E7 客户端格式助手
  rooms.js                群聊视图/右侧面板/设置/HitlCard/TraceModal
  people.js               员工库/编辑抽屉（人设、模型、技能、记忆容量与文本）
  projects.js / projects-host.js   项目静态回退 / E2 真实 .project 视图
  usage.js                E6 用量视图
  styles.js               仅使用白名单 --dsw-alias-* 主题 token 的 CSS
  index.js                App 状态/轮询/HITL 动作/导出导入/第一层错误边界/slots 注册
scripts/
  build.mjs               复制 hostFiles 到 lib/ + 调用 build-client
  build-client.mjs        按固定顺序拼接客户端、生成 __ModuleLoader__.load 包装
  stage-app.mjs           生成自包含 staged package（.dev/<name>-app）
  import-rs.mjs           E7 RS 快照白名单读取、预览、可选导入
  dev-instance.ps1        默认 12741 隔离开发实例（仅 crew-dev）
tests/                    node:test 测试（bundle/host/project/agents/memory/e6/hitl/e7）
fixtures/                 avatars、demo-projects、rs-legacy-sample（合成 RS 夹具）
lib/                      构建产物（必须与 src 同步；npm test 会检查）
```

## 3. 运行架构

### 3.1 Host 启动（`src/host/index.js` `apply(ctx)`）

1. 计算数据目录 `defaultDataDir(env, DSH_HOME)`（支持 `DSH_CREW_DATA_DIR`、`DSH_HOME`）。
2. 创建 `CrewStore`（`state.json` 种子/恢复）与 `ProjectKnowledge`、`MemoryStore`。
3. `ensureDemoWorkspaces()` 异步复制 `fixtures/demo-projects` 到 `DSH_HOME/crew-workspaces`（只在缺失时写，不覆盖已有）。
4. 创建 `CrewOrchestrator({ctx, store, pk, memory, dataDir, logger})`。
5. 在根 `ctx` 注册监听：
   - `session/event`：把正在运行的 Crew 员工工具调用写入房间临时 status；
   - `approval/request`：仅接管 Crew 拥有的 Agent，否则 `next()`；
   - `user-questions/request`：同上。
6. `ctx.inject(['webServer'], child => ...)` 可选注册同源 API 路由；无 webServer 时插件保持惰性，`apply` 不抛异常。

### 3.2 状态与持久化（`store.js` / `domain.js`）

- **唯一状态文件**：`<dataDir>/state.json`，`version: 2`。字段包括 `employees/rooms/tasks/messages`、`activeRoomId/activeView`、`runtimeFaults`、`usage`；房间带 `autoHandoff/handoffLimit/hitlTimeoutSec/permissionPreset`；员工带 `memory`（单份文本）、`memoryCapacity`、`memoryUpdatedAt`，导入员工可能有 `importedFrom`。
- `CrewStore` 维护 `rev`：每次成功命令写盘成功后才发布新内存状态；发布前落盘（临时文件 + rename），失败保持旧状态。
- 命令串行：`store.queue` 链式 Promise，避免并发写入交错；HTTP/工具/轮询都走同一队列。
- 损坏恢复：`#load` 解析失败时把坏文件备份为 `state.json.corrupt-<ts>.bak` 然后 `createSeedState()`。
- 临时 `status` 消息只在内存用于 UI 轮询，`normalizeLoaded` / `#writeState` 前会过滤掉，不落盘。
- **迁移**（`store.normalizeLoaded`）：
  - v1→v2：把 E1 种子里的 `D:/workspaces/bizfin-view` / 旧 demo 绝对路径迁移到隔离 `crew-workspaces`；
  - E4→E5：员工 `memory` 数组合并为 `\n` 文本、`memoryCapacity` 默认 4000、`memoryUpdatedAt`；
  - E5→E6：房间 `autoHandoff` 默认 true、`handoffLimit` 默认 6；`usage` 零值结构；
  - E6→E6.5：房间 `hitlTimeoutSec` 默认 120、`permissionPreset` 默认 '';
  - E6.5→E7 无新顶层 state 字段（只新增员工可选 `importedFrom` 和 `handle` 使用）。
- 领域命令清单见 `domain.js` 的 `COMMANDS`。所有校验错误抛 `CrewError(code,message,status)`，HTTP 层统一映射为 `{ok:false,error:{code,message}}`。

### 3.3 真实员工编排（`crew-agents.js`）

#### 绑定与 Agent 生命周期

- 身份键：`${roomId}:${employeeId}`。每个员工在每个群聊有独立 DSH Agent + 持久 Session。
- 绑定文件：`<dataDir>/agent-bindings.json`（`{version:1,bindings:{[key]:{sessionId,cursorMessageId,updatedAt}}}`）。
- `#ensureAgent`：
  - 计算 fingerprint（员工 name/title/soul/skills/model/memory/capacity + 房间 name/topic/rules/role/workspacePath/members/autoHandoff/handoffLimit）；fingerprint 不变复用活 handle；变化则 dispose 旧 handle 并 `agents.resume` 同一 Session（新 setup）；无绑定或 resume 失败则 `agents.create` 新随机 UUID Session 并保存绑定。
  - `setup(agentCtx, agent)` **只做作用域注册**，不驱动 Agent：
    - `systemPrompt.section`：`dsh-crew:identity`（人设/岗位/群内责任/群规）、`dsh-crew:memory`（记忆全文与容量）、`dsh-crew:skills`（专属技能包+版本）；
    - `tools.restrict({deny:['skill']})` 关闭全局 skill；
    - `tools.register`：Crew 工具（见 §3.4）。
    - resume 时 `agent.model.select(agentOptions)` 覆盖模型选择（仅当 reasoningEffort 在当前模型 catalog 中声明时才传）。
  - 应用房间级权限预设：`permissionPresets.set(agent.session, room.permissionPreset)`（空则跳过；每次 ensure 都尝试，兼容房间设置变化）。
  - 调用 `workspaceRegistry.create(workspacePath, title)` + `workspace.attachSession(sessionId)` 把会话挂进 DSH 侧栏工作区（失败只记日志，不阻断回合）。
- 轮次执行 `#runTurn`：读快照 → 校验模型在实时目录中 → 为员工加临时 status → 计算 delta（绑定 `cursorMessageId` 之后的新公开消息，过滤掉自己的 assistant 回复）→ `#buildPrompt` → ensure agent → `followup()` → `whenIdle()` → 读取 Session 新增事件 → 提取最终 assistant 文本/工具调用/token usage/结束原因 → `message.reply`（`demo:false, sessionId, trace`）→ 清 fault → `#scheduleHandoff` → finally 释放 chain/status。
- 失败路径：模型错误/异常 → 移除 status、写 `message.system.add` 错误事件、`agent.fault.set`（UI 置灰，但再次 @ 仍允许重试，成功清除）；取消 → 写「已停止 X 的本轮工作」，不算故障。
- 运行中事件 `onSessionEvent`：`tool/call` 写临时 status patch（名称+参数摘要 + `minRank:1`）；`assistant/message` 记录最后文本。客户端轮询 `/state` 得到实时状态。
- 队列：`queues`/`loops`/`active` 按 `${room}:${employee}` 串行（同一员工排队，不同员工并发）；`activeTurns()` 暴露给客户端轮询，空闲时停止轮询。

#### 自动接棒（E6）

- `chain`（`this.chains`）代表一条人类消息触发的接力链路：`{id,roomId,limit,turns,visited,active,createdAt}`；`handleUserMessage` 为每个目标创建并标记 `turns/visited`；`enqueueTurn` 可携带 chain 或为直接调用创建 ad-hoc chain。
- 限制：房间 `handoffLimit` 1–12（默认 6，含最初点名；若单条人类消息显式 @ 数超过 limit，则 limit 取人类目标数，保证显式目标都执行）；硬深度 `MAX_HANDOFF_DEPTH=4`；同一员工同一 chain 只自动接棒一次（防循环）。
- `#scheduleHandoff` 只读员工最终回复正文：`parseHandoffMentions` 忽略 `> ` 引用行、忽略 `@all`、按房间成员名或 id 匹配；跳过自己/已访问/超限/深度超限/不在实时模型目录的成员并写系统事件；成功则 `enqueueTurn`（`depth+1, via:'handoff'`）并写「自动接棒：A → B（第 n/limit 轮，深度 d）」。
- 注意：chain/queues 是**进程内**内存状态，重启不恢复未完成接力；消息、绑定、Session、用量已落盘。

#### 上下文压缩（E6）

- `context.js` 的 `buildRoomDeltaContext({delta,state,budget})`：不压缩时逐条格式化；超过 24 条或 12000 字符时从最新消息向前保留最近 ≤16 条（`recentMaxChars=8600`）原样输出，其余旧消息压成确定性摘要（每条 clip 170 字符、总额 ≤2800 字符），最后输出「最近房间动态 · 完整保留」。
- 单条内容 ≤2500 字符；压缩只用于发给模型的 delta 文本，持久化房间日志不变，不调用额外模型。
- 预算常量导出在 `CONTEXT_BUDGET`；改动时同步 `tests/e6.test.mjs` 的边界断言与 README 说明。

#### 用量统计（E6）

- 从 DSH `assistant/message.usage` 汇总 `inputTokens/outputTokens/totalTokens/cacheReadTokens/cacheWriteTokens/reasoningTokens`；`#runTurn` 在到达模型调用的路径（成功、模型失败、取消后）调用 `store.command('usage.record',{roomId,employeeId,usage,durationMs})`。
- `domain.usageRecord` 累加 `state.usage.totals/byEmployee/byRoom`；`totalTokens` 缺失时用 input+output；`durationMs` 为本次墙钟耗时（受工具/人工等待影响，不是纯推理耗时）。
- UI `usage.js` 只读 `state.usage`；重置演示数据清零。

#### HITL 询问与权限（E6.5）

- **等待上限**：`room.hitlTimeoutSec`（默认 120；0=无限等待；1–1800 合法，domain 校验）。`hitl.js` 的 `normalizeHitlTimeoutSec` 为读取回退。
- **权限**：
  - DSH 侧：每个员工 Session 的权限预设由 DSH `permissionPresets` 管理（沙箱+审批策略）；`room.permissionPreset` 非空时 `#ensureAgent` 调 `permissionPresets.set(agent.session, preset)`；空值不覆盖。`/models` 返回 `permissions: {available, defaultPreset, options}`。
  - Crew 写入工具在 `execute` 开头调用 `#requireCrewApproval(exec, toolName, reason)` → `ctx.get('approval').request({agent, toolName, callId?, reason})`。`ask` 策略进入 `approval/request` waterfall → 根 answerer `approvalAnswerer` 仅接管 Crew Agent → 创建 `pendingHitl` entry 并返回 Promise；UI 卡片 `hitl.answer` 决策或超时/取消结算。仅 `allowed-once` 才继续写入；其余抛错，模型收到未授权结果。`never` 策略由 DSH 在 waterfall 之前直接返回 `rejected`，不弹卡。审批服务缺失时 **fail-closed** 抛错。
  - 超时 → `rejected`（fail-closed）并写系统事件；中止 `signal` → `cancelled`；`cancel(roomId)` 取消匹配的挂起项（approval resolve 'cancelled'，question reject）。
- **询问**：
  - `crew_ask_user` 工具参数规范化后调用 `ctx.get('userQuestions').ask({agent, questions, signal})`，让模型拿到 DSH 原生 `AskUserQuestionAnswer`。
  - `questionAnswerer` 接管 Crew Agent 的 `user-questions/request`，创建 `pendingHitl` question entry；UI 提交 `answers` 经 `hitl.js normalizeQuestionAnswers` 过滤（selected 仅保留选项标签、custom trim）。跳过 = 每项 `{id, selected:[]}`。
  - 超时 → answerer reject `Error('等待你的回答超时（N 秒）…不要假设用户已回答或同意…')`；abort/停止 → reject 取消错误；不伪造答案。
- `pendingHitl` 是进程内 `Map`；`pendingRequests()` 返回脱敏可 JSON 化列表（不含 resolver/函数），`/state` 和 command 响应携带；重启丢失（不会自动授权/回答）。`answerHitl` 找不到/已结算抛 404/409。
- 安全边界：根监听器必须 `#isCrewAgent(req.agent)` 为 true 才接管，否则 `return next()`；来自其它 DSH 会话的请求不受影响。

### 3.4 Crew 工具清单

只读（无需审批）：`crew_skill`、`crew_memory_read`、`crew_list_project`、`crew_read_project`、`crew_task_list`、`crew_ask_user`（会等待用户但不能改状态）。
写入（走 DSH approval，见 §3.3）：`crew_memory_write`、`crew_init_project`、`crew_update_project_status`、`crew_create_issue`、`crew_append_decision`、`crew_upsert_project_task`、`crew_task_create`、`crew_task_update`。
工具定义使用纯对象（不 import DSH 包）：`parameters` 为 JSON Schema，`output.schema` 为 `{type:'string'}`，`render` 输出 `type:'text'`。项目类工具复用 `ProjectKnowledge` 规则；任务卡工具调 `task.save` 并传 `operator: emp.name`；记忆工具调 `employee.memory.set` 后同步 `MemoryStore`。

### 3.5 项目知识（E2）与记忆（E5）

- `.project/` 仅在被某个群聊绑定的工作区内访问；`project.js` 拒绝 `..`、绝对路径/盘符/冒号、symlink/junction 逃逸、`.project` 自身为链接；扩展名白名单 `.md/.markdown/.yaml/.yml/.json/.txt`；读 ≤1MB、写 ≤512KB、状态体 ≤4MB。
- `SUMMARY.md` 保留（`reserved_file` 403）；derived 摘要由 `project-format.js renderSummary` 确定性生成；决策已有文件正文不可改（`decision_append_only` 409），追加新决策可用 `supersedes` 仅改旧 frontmatter status 为 `superseded`。
- 记忆：`MemoryStore` 文件在 `<dataDir>/memories/<employeeId>.md`；写入临时文件+rename；`syncFromState` 在启动与 Host 指令后对齐文件并清理已删员工文件；`employeeId` 仅允许 `[A-Za-z0-9_-]`。字符按 Unicode 码点计；domain `employeeFields/employeeMemorySet/libraryImport` 校验容量，超限 `memory_capacity_exceeded` 409；`employee.memory.set` 是工具/内部写入路径；人工编辑走 `employee.save`。
- 重要：`memory` 在 state 保留一份镜像字符串用于 UI/导出/迁移；Host 磁盘另有真实记忆文件。所有正规写入都同时更新两者；若人工直接改磁盘文件，下一次 `syncFromState` 会按 state 覆盖（当前设计：state 为 Host 权威，文件是员工可读写的镜像）。审查/后续如需“文件为唯一真相源”，需补读取合并逻辑并迁移（见 §7）。

### 3.6 客户端（单作用域、无打包器）

- `scripts/build-client.mjs` 按固定顺序拼接：`avatars.generated.js`、`styles.js`、`api.js`、`core.js`、`rooms.js`、`people.js`、`projects.js`、`projects-host.js`、`usage.js`、`index.js`；包在 `window.__ModuleLoader__.load({id:'dsh-crew',factory...})` 中。**不要使用 `import/export`、JSX 或 `</script` 文本**；新客户端文件必须同步 `build-client.mjs` 与 `tests/bundle.test.mjs` 的 `CLIENT_FILES`。
- `CrewBootstrap`：并行 `hostGetState()` 与 `hostGetModels()`。Host API 可用 → `mode='host'`；`/models` 可用 → `applyLiveCatalog(models)` 替换 `MODEL_CATALOG`、写入 `PERMISSION_CATALOG/PERMISSION_DEFAULT`，并设 `capabilities.realAgents=true`；旧 Host 无 `/models` → 回退 E1/E2 脚本演示。完全无 Host → `mode='demo'` localStorage（`STORAGE_KEY`）。
- 真实模式轮询：`sendMessage` 后若 server 有 `targets`/`activeTurns` 调 `startPolling()`；每 650ms `GET /state`，`applyHostResult` 按 `rev` 只接受不旧于当前的状态，并更新 `pendingRequests`；`activeTurns` 为空后停止。`applyHostResult` 也处理 `activeTurns` 与 `pendingRequests` 的即时响应。
- 顶栏 badge：`真实员工 · DSH Agent` / `Host 持久化 · 本地` / `UI 演示 · 本地数据`。
- 模型/权限：`modelAvailable(emp)` = 绑定在实时目录中且无 `state.runtimeFaults[emp.id]`；故障员工仍允许再次 @（失败重试成功后清除），编辑保存也清除 fault。运行时目录只在启动/刷新页面时读取。
- 视图：`rooms / employees / projects / usage`；`App` 的 `view` 白名单必须与 `domain.viewSet` 同步（新增视图时两处都改，已有 E6 `usage` 的遗漏修复记录）。
- `HitlCard`：只在 `pendingRequests` 中按 roomId 过滤显示；审批卡有两个按钮（拒绝/允许一次），问题卡支持选项切换、补充输入、跳过全部、提交回答；倒计时基于 `expiresAt` 本地每秒刷新；`answerHitl` 调 `hitl.answer` 后启动/保持轮询。`pendingRequests` 不落盘。
- 导出/导入：导出在浏览器构造 v2 包（`core.js buildEmployeePackageClient/buildLibraryPackageClient`）；Host 模式导入用 `library.importPackage` 由服务端 `employee-format.js` 规范化（权威）；demo 回退用 `normalizeClientImportPayload`（轻量镜像，需与 Host 规则保持同步；差异见 §7）。
- 主题 token：`styles.js` 只允许白名单 `--dsw-alias-*`（见 `tests/bundle.test.mjs`），不要使用未在测试白名单里的新 token；不要引入 `<script` 文本。

### 3.7 HTTP API（同源会话 cookie）

所有路径前缀 `/dsh-crew/api`；JSON 请求需 `content-type: application/json`，同源校验；请求体上限 4MB；错误统一 `{ok:false,error:{code,message}}`。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/state` | `{ok,mode:'host',storage:'json',rev,state,activeTurns,pendingRequests,warning?}` |
| GET | `/models` | `{ok,source,groups,default,failures,availability,agents,permissions}`；`permissions` 来自 DSH `permissionPresets.catalog()` |
| GET | `/projects` | 绑定工作区的项目列表（真实 `.project/` 概览） |
| GET | `/project?path=` / `/project/file?path=&file=` | 项目 overview / 文件读取 |
| GET | `/session-trace?sessionId=` | 从真实 DSH Session 日志读取只读轨迹 `{trace:{sessionId,items:[...]}}` |
| POST | `/command` | `{command,payload}`；特殊命令由 Host 层处理，其余走 `store.command` |

`POST /command` 命令族：

- **领域 store（`domain.js COMMANDS`）**：`view.set`、`room.select`、`room.create`、`room.update`、`message.send`、`message.status.add/patch/remove`、`message.system.add`、`message.reply`、`agent.fault.set/clear`、`task.save/delete`、`employee.save/delete`、`employee.memory.set`、`usage.record`、`library.import`、`state.reset`（以源码 `COMMANDS` 为准）。
- **Host/编排层**：`agent.cancel`、`hitl.answer`、`library.preview`、`library.importPackage`、`project.*`。
- `message.send` 在 Host 层会用 `orchestrator.availableEmployeeIds()` 注入 `availabilityIds`（实时模型目录），再调 `orchestrator.handleUserMessage` 自动排队真实员工；旧无 orchestrator 时保持纯领域行为。
- 响应 shape 约定：带 state 的命令返回 `{ok,mode:'host',rev,state,result,activeTurns,pendingRequests}`；`agent.cancel/hitl.answer` 返回 `{ok,result,activeTurns,pendingRequests}`；`library.preview` 返回 `{preview}`；`project.*` 返回 `{result,project}`。

### 3.8 DSH 集成点（容易踩坑）

- Cordis `webServer.register({kind:'exact',path,handler})` 返回裸 disposer；所有路由注册需在 `child.effect` 清理数组里释放。handler 签名 `(req,res)`，同源 cookie 鉴权由 Host 做。
- `ctx.agents.create({sessionId, agentOptions, meta:{cwd}, setup})` 与 `agents.resume({resumeSessionId, agentOptions, setup})`；**setup 只做作用域注册/模型选择，不能调用 `followup`**；创建后由编排器 `agent.followup(userMessage)` + `whenIdle()`。
- DSH `UserMessage` 需要 `{id, role:'user', content:[{type:'text',text}], source:{kind:'user'}}`；本插件用 `randomUUID()` 生成 id。
- `session.readEvents(fromSeq)` 只取本轮 seq 之后的事件；`turn/end.reason.kind` 取值如 `'completed'/'error'/'aborted'/'blocked'`；`assistant/message.data.usage` 字段见 `TokenUsage`；`tool/call.data` 有 `callId,name,arguments`。
- `approval/request` 与 `user-questions/request` 是 Cordis waterfall；listener `(request,next)=>Promise`，非 Crew 请求必须 `return next()`。`approval.request()` 只能在 open turn 内调用；outcome 只有 `allowed-once|rejected|cancelled|unavailable`，没有 always allow。
- `ask_user_question` 内置工具不在程序化创建的 Crew Agent 工具集中；用 `crew_ask_user` → `ctx.userQuestions.ask` 接入同一 DSH 询问通道。
- DSH 权限预设：`ctx.get('permissionPresets').catalog()` 是同步的（本机返回 `read-only/workspace-write/danger-full-access`）；`set(session,preset)` 同步写 Session；`ctx.get('approval').config` 策略不做本地第二套实现。
- 会话可见性：`workspaceRegistry.create(workspacePath,title)` + `ws.attachSession(sessionId)` 才会出现在 DSH 侧栏；只设置 cwd 不够。attach 后 session 头落盘可能有延迟，按 0/150/400ms 重试并仅记日志。
- 隔离 HITL 测试 profile 的 `digital-employees` 等数据都必须留在 `.dev/<home>`；不要把真实 RS 凭据/原始个人数据放进 tracked fixtures。

## 4. 数据文件与隔离

| 数据 | 位置（Host 模式） | 是否持久 | 说明 |
|---|---|---|---|
| 员工/房间/任务/消息/usage/faults | `<dataDir>/state.json` | 是 | 原子写、rev、串行队列；`state.json` 的大小受 4MB 命令体限制和导入上限约束 |
| Employee Session 绑定/cursor | `<dataDir>/agent-bindings.json` | 是 | 重启 resume 同一 DSH Session 的关键 |
| 员工长期记忆文件 | `<dataDir>/memories/<employeeId>.md` | 是 | state 有镜像；正规写入双写；人工直接改文件会被 state 镜像覆盖 |
| 演示项目知识 | `DSH_HOME/crew-workspaces/<project>/.project/` | 是 | 首次从 fixtures 复制，不触碰真实项目目录 |
| DSH Session 日志 | DSH 自己的 `DSH_HOME/sessions/` | 是 | 由 DSH 管理；`/session-trace` 读它 |
| 运行时 active turns / HITL pending | 进程内（orchestrator） | 否 | 重启丢失；不会自动授权/回答 |
| 临时 status 消息 | 进程内 state.messages（不落盘） | 否 | 每次 state 写入前过滤 |

`<dataDir>` = `DSH_CREW_DATA_DIR` 设置时其值，否则 `<DSH_HOME>/dsh-crew`；`DSH_HOME` 默认 `~/.dsh`。`.dev/` 下所有 home/app/logs/screenshots/exports/test-tools 都被 `.gitignore` 忽略；不要把 `.dev/seed`（真实 RS 拷贝）或 `.dev/*-home/.credentials.yaml` 带入提交。

## 5. 测试体系与当前证据

- `tests/bundle.test.mjs`：manifest/patch/客户端生成物与源一致/CSS token/图标/fixtures（12 项左右，计入总数）。
- `tests/host.test.mjs`：种子、`@` 路由（含引用忽略/按 id）、状态机、任务/员工/导入校验、持久化/串行/损坏恢复、dataDir。
- `tests/project.test.mjs`：YAML/frontmatter/SUMMARY、init 不覆盖、读写规则、结构化操作、路径/符号链接安全、coordinator workspace 绑定。
- `tests/agents.test.mjs`：E3/E4/E5/E6/E6.5 编排全链路（fake Agent registry；真实模型另在 `.dev` 实例验证）：模型目录/故障重试、persona/技能/工具作用域、真实回复落盘、队列/取消、session 持久化/重启 resume、trace、上下文增量、记忆容量/文件、自动接棒/防循环/上限/usage、approval/question answerer/权限预设在 Session 应用、写入工具拒绝不改状态。
- `tests/memory.test.mjs`、`tests/e6.test.mjs`、`tests/hitl.test.mjs`、`tests/e7.test.mjs`：对应里程碑纯函数与边界。
- 当前 `npm test` **90/90 通过**（原 55 项 + 首轮代码审查修复新增/扩展 30 项 + 复核修复新增 5 项：`review-batch1..5.test.mjs` 与 `agents.test.mjs` 新场景）。重复跑发现/修复的 flake 教训：fake agent 行为队列在取消前未消费会造成下一轮挂起（测试已在重试前重置 behaviors）；timeout HITL 测试用 `waitSystem` 轮询系统事件而非假设同步。审查修复另有隔离 Edge 浏览器证据脚本（`.dev/test-tools/review-*.mjs` 与复核脚本 `review-recheck-*.mjs`，不随 npm test 运行）。
- 本地真实模型/UI 验证脚本在 `.dev/test-tools/`（不随插件发布）：`e3-*`/`e5-*`/`e6-*`/`hitl-*`/`e7-*`；每个里程碑的预览端口/token 见 README 与 PLAN。审查代码不需要运行真实模型；跑 `npm test` + `npm run build` 即可。若需真机：复制 `.dev/e7-home` 之类隔离 profile，**不要改日常 12740**。

## 6. E7 导入导出审查重点

完整格式见 [E7-IMPORT-EXPORT.md](E7-IMPORT-EXPORT.md)；重点：

1. 导出白名单：`exportEmployeeObject` 只输出 `name/title/color/avatar/soul/skills/model/memory/memoryCapacity/memoryUpdatedAt/可选 handle/importedFrom`，不输出 id/createdAt/updatedAt/密钥/会话/项目。
2. 导入规范化（Host 权威）：`normalizeImportPayload` 统一处理 v1/v2/raw array/RS bundle/RS single；逐项 `skipped` 而不是整包静默丢弃；`memoryCapacity` 超限时提高到实际长度并警告，超过硬上限 200000 跳过；头像白名单 `png/jpeg/jpg/webp/gif` base64、≤2,000,000 字符。
3. RS 适配只允许 `SOUL.md` / `MEMORY.md`（或 `memories/MEMORY.md`）/ 一张 `avatar.*` / `digital-employees.json` 展示元数据；不读 `config.yaml`、`auth.json`、`.env`、`USER.md`、`skills/`、会话；默认跳过 RS 锁定系统员工 `default`/`qingque`；模型绑定留空（导入后灰显，需人工在员工库重选 DSH 模型）；不使用真实 RS 模型凭据。
4. CLI `scripts/import-rs.mjs` 只读白名单文件；`--dry-run` 预览、`--out` 生成 bundle、`--api/--token` 直接导入；支持 `--include-system`/`--no-avatars`；错误输出明确退出码。
5. Host 导入命令 `library.importPackage` 在 `createApiHandler` 中先规范化再走 `store.command('library.import')`，随后 `memory.syncFromState` 物化每位导入员工的记忆文件；`library.preview` 无副作用。
6. 客户端导出 v2 在 `core.js` 镜像实现；demo 回退导入用 `normalizeClientImportPayload`（轻量副本）。审查时确认两边字段/容量/头像规则一致；新增字段优先改 Host 模块并同步客户端助手与测试。

## 7. 已知限制 / 技术债（请审查时按优先级判断）

> 2026-12-20 审查修复（§10）已解决下列多项旧限制（如损坏恢复清理记忆、rev 回退、pending 之外的审计、缺省 preset 失败放行、并发接棒、游标提前提交等）；下面保留的条目若与 §10 的“已修复”冲突，以 §10 为准。

- **无 git 提交**：当前仓库所有改动仍在工作区（develop 分支），审查 diff 时请以工作区对 HEAD 变更 + 新文件为范围；`.dev/` 被忽略。
- **程序化 Agent 工具集**：Crew Agent 使用 `agents.create` 默认组合 + 自身注册工具；内置 `ask_user_question` 不可用，用 `crew_ask_user` 桥接 DSH `userQuestions`。其它内置工具是否可用取决于 DSH 组合；不要把 DSH 内置审批 UI 的行为假设到 Crew。
- **记忆文件权威性**：state 中 `memory` 镜像与磁盘 `memories/<id>.md` 双写，当前以 state 为权威；人工直接改磁盘文件不会回读（会在下一次 sync 被 state 覆盖）。员工只能通过 `crew_memory_write` 改，且写工具走 DSH approval；人工编辑走员工抽屉。若未来要求“文件是唯一真相源”，需要改 `MemoryStore` 读路径与冲突策略（E8 可做）。
- **HITL pending 不持久化**：重启丢失挂起请求（符合 DSH pending 语义），不会自动授权/回答；请求超时上限为房间级统一值，不是每员工/每工具独立配置。
- **Crew 写入工具更保守**：在 DSH `ask` 下每次写入都需点一次允许，没有 remember/always allow；这源于 DSH approval 只有一次性 outcome。`danger-full-access` 预设的 approval=never 会让 Crew 写入直接 rejected（实测）。
- **自动接棒 queue/chain 不跨重启**；同员工同一用户消息链路只自动接一次（强防循环，可能限制长对话接力）；AI 的 `@all` 不触发接棒；上下文压缩是确定性提取式，不是语义摘要。
- **模型目录缓存**：实时模型/权限目录在页面加载时读取；DSH 设置变更后刷新页面生效。模型故障 runtimeFaults 置灰状态可重试恢复，但不会自动健康检查。
- **格式实现重复**：Host `employee-format.js` 与客户端 `core.js` 的 E7 助手为保持无打包器而手工镜像，存在漂移风险；改进方向是把纯函数也打包进 client artifact 或让 demo 模式只做最小导入。
- **RS 头像/元数据**：CLI 读取原始 JPEG 作为 data URL（上限 2MB 字符/约 1.45MB 原图），未做压缩/缩放；仓库种子头像来自已压缩 fixtures；`digital-employees.json` 缺失时姓名回退为 profile slug、职位回退为「旧员工（RS）」，需要在真实导入前确保 copy 里包含 RS 的 `digital-employees.json`。
- **RS 原始数据只在本地 `.dev/seed`**：真实旧数据从未在测试中写进仓库或日常 profile；正式导入真实 RS 数据仍是需用户确认的单独动作（E8/后续）。
- **state.json 体积**：头像以 data URL 存在 state，批量导入大图会让 state 变大（4MB 命令体限制）；工业级应改为文件引用/压缩，当前原型接受。
- **UI 真实模式验证依赖本机模型凭据**：单元/结构测试使用 fake agent 不耗模型；真实模型测试在 `.dev/e*-home` 隔离凭据下进行，外部审核环境若无可用的 DSH 模型路由，请只跑 `npm test`（不应为审查去配置/泄露真实凭据）。
- **Dsh 版本耦合**：依赖 `dsh 0.3.0-rc.4` 的 Cordis 服务名/事件/Agent API（未 import DSH npm 包，均为运行时 ctx 调用）；升级 DSH 后重点回归 `agents.create/resume`、`approval/request`、`user-questions/request`、`permissionPresets`、`workspaceRegistry`、`webServer.register` 契约。

## 8. 审查清单（建议按此逐项打勾）

1. `npm test` 与 `npm run build` 是否通过？`lib/` 是否与 `src/` 同步（`bundle.test` 检查）？
2. 新增/修改命令是否在 `domain.js COMMANDS` 注册并更新了 `store.normalizeLoaded` 旧状态迁移？错误是否用 `CrewError`/明确 code？
3. 新增状态字段是否兼容旧 `state.json`？临时状态是否不会被落盘？
4. 所有 Host 写入路径是否经 `CrewStore.command` 串行队列（无直接改 state 文件/绕过 rev）？重要写操作是否原子落盘？
5. 路径/员工 id/项目工作区是否满足边界（`..`、symlink、未绑定 workspace、越界 file）？新增读接口是否先验证绑定/白名单？
6. 模型/技能/记忆/工具是否只作用于对应员工与 Session？全局 `skill` 是否仍被 deny？其他员工的记忆是否可能进入该 Agent？
7. Crew 写入工具是否都经 `#requireCrewApproval` 且审批缺失 fail-closed？审批/询问 answerer 是否只接管 Crew Agent 并 `next()` 委托非 Crew 请求？超时是否安全（approval rejected、question 不伪造答案）？
8. 自动接棒是否受 room 开关/轮数/深度/防循环(@all/引用忽略)限制？chain 是否在完成/取消后释放？上下文压缩是否保留最新消息且不改变持久化日志/不额外调用模型？
9. 导出是否只含白名单字段（不含密钥/会话/项目/id）？导入是否兼容旧格式、逐项报告 skipped/warnings、不静默截断记忆、头像/容量有上限？RS CLI 是否只读白名单文件且默认跳过系统员工/不读 USER.md/config/auth/.env/skills？
10. 新 UI 是否只用允许的 `--dsw-alias-*` token？是否有真实模式/旧 Host 回退/错误提示/空状态？`pendingRequests`、`activeTurns` 的轮询是否会在结束后停止？
11. 是否更新了 README / PLAN / DETAIL / 本文件 / E7 格式文档与测试证据？
12. 是否把真实用户数据、凭据、`.dev/seed` 内容或 RS 原始拷贝带进 tracked 文件/测试输出？（应仅存在 gitignored `.dev` 或合成 fixture）

## 9. 里程碑文件索引（便于按 diff 范围审查）

- E1 Host 持久化：`store.js`、`domain.js`、`seed.js`、`index.js` routes `/state` `/command`；tests `host.test.mjs`、`bundle.test.mjs`。
- E2 项目知识：`project-format.js`、`project.js`、`workspaces.js`、`demo-workspaces.js`、`projects-host.js`、`fixtures/demo-projects`；tests `project.test.mjs`。
- E3/E4 真实 Agent/群聊编排：`crew-agents.js`（Agent 生命周期/工具/队列/上下文）、`skills.js`、`memory.js` 关联、`catalog.js`、`index.js /models /session-trace`、client 轮询/状态/轨迹；tests `agents.test.mjs`。
- E5 记忆文件：`memory.js`、domain `employee.memory.set`、`people.js` 记忆编辑器、`tests/memory.test.mjs`、`tests/agents.test.mjs` 记忆场景。
- E6 自动接棒/压缩/用量：`handoff.js`、`context.js`、domain room 设置+`usage.record`、`usage.js`、rooms 头部/设置；tests `e6.test.mjs`、`agents.test.mjs` E6 场景。
- E6.5 HITL：`hitl.js`、domain 房间超时/权限预设、`crew-agents.js` answerers/`pendingHitl`/`#requireCrewApproval`/`crew_ask_user`、index waterfall/`hitl.answer`、`HitlCard`、rooms 设置；tests `hitl.test.mjs`、`agents.test.mjs` E6.5 场景。
- E7 导入导出/RS：`employee-format.js`、`scripts/import-rs.mjs`、domain `libraryImport` 兼容/`cleanAvatar`、index `library.preview/importPackage`、client `core.js`/`index.js` 导出导入、`fixtures/rs-legacy-sample`、`tests/e7.test.mjs`、`docs/E7-IMPORT-EXPORT.md`。

## 10. 代码审查修复后的契约（2026-12-20，R01–R27）

完整逐项证据见仓库外 `E:\agentool\dsh-crew-E7-Fix-Report.md`；此处是审查者需要知道的新不变量/易错点：

- **构建/CLI**：`import-rs.mjs --dry-run` 与 `--out`/`--api` 互斥，`--api` 需要 `--token`，校验发生在任何读/写/请求之前（R01）。`stage-app.mjs` 只接受 `<root>/.dev/` 的严格后代；目标必须带 `.dsh-crew-stage.json`（`kind:'dsh-crew-staged-app',schemaVersion:1`）才允许替换；先构建到 `.dev/.stage-tmp-*` 成功后原子切换，失败保留旧产物（R11）。新增暂存目录用新名字；无 marker 的旧 `.dev/*-app` 会被拒绝替换（需人工确认后迁移/删除）。
- **项目知识（`project.js`）**：权威 ID/items/summary 用 `#allKindFiles` 全量读取 kind 目录（不受 600 项/256KB 展示预算限制）；`#scan.files` 仍只作 UI 列表预算，但 `items/counts/summary` 来自权威集合。结构化写入经模块级 `withWorkspaceLock(rootReal)` 串行（跨 `ProjectKnowledge` 实例共享）；新建用 `wx` 独占创建 `#createExclusive` + EEXIST 重试/自定义 ID `item_exists`；摘要由 `#syncSummaryUnlocked` 生成。任务更新只合并显式字段（R02/R20）。`.project` 的符号链接/Windows junction 越界统一 `invalid_project_dir`（R27）。
- **项目绑定（R03/R04/R08）**：Host `/command` 的 `room.update`/`room.create` 校验绑定只能指向已注册项目（`projects.listProjects()` 的路径+projectId），且校验先于 `store.command`；普通保存不要携带 workspacePath/projectId。客户端 Host 模式 `/projects` 失败时列表为 []，绝不回退 DEMO_PROJECTS；只有显式选择项目才提交绑定。`projects-host.js` 的读写/模态保存都绑定 `{workspace, file, generation}` 并在成功/失败/finally 判旧；`savingKey` 以 workspace+file 为键。编排器绑定新增 `workspaceKey`（规范化路径）；工作区变化时切绑定、新建 DSH Session、隔离旧房间 delta；同工作区重启仍 resume；旧的缺 workspaceKey 绑定首次成功 resume 采纳当前工作区。工作区锁定与 HITL/queue 的 epoch 相互作用见 R07。
- **持久化（R05/R06/R07/R19）**：
  - `CrewStore` 文件含 `_rev`（宿主元数据，`normalizeLoaded` 删除，不暴露给 UI）；每次成功命令/重置 rev 递增并与状态一起原子写；重启继承；损坏恢复可用 `Date.now()` 作新 rev。
  - 启动分类：ENOENT 才 seed；非 ENOENT 读取失败抛 `state_unreadable`；版本大于支持抛 `state_version_unsupported`；坏 JSON/形状才 `#recoverCorrupt`，且必须先成功 `copyFile` 到唯一 `.corrupt-<ts>-<pid>.bak`，失败抛 `state_backup_failed` 不写任何种子；备份成功后 seed 并从 `<memoryDir>/<seed-id>.md` hydrate 种子员工记忆，保留未知/导入员工记忆文件；`store.recovery.preserveUnknownMemories=true` 时 Host 所有 `memory.syncFromState` 传 `prune:false`；重置成功清 `recovery/warning` 并恢复 prune。Host 创建 `CrewStore` 传 `memoryDir=join(dir,'memories')`。`snapshot()` 返回可选 `recovery`；`/state` 返回 `warning/recovery`；客户端 `hostGetStateDetailed` 区分无 Host（回退演示）与 Host 状态错误（fail-closed 错误页，不回退）。
  - 记忆命令：`employee.memory.set` 支持 `{append}` 域内基于最新值合并并校验容量，或 `{text, expectedMemoryUpdatedAt?}`；`employee.save` 已存在员工按显式字段 patch，记忆/容量仅在提交/变化时更新，`memory` 草稿可带 expected 版本冲突 409 `memory_conflict`；`crew_memory_write` append 只发增量，replace 带期望版本。`MemoryStore.syncFromState(state,{prune=true})` 可选不清理。
  - 重置/卸载 fencing：`CrewOrchestrator.epoch`；`resetForNewState()` 先停接收、清队列/chains、取消 active + pendingHitl、dispose handles、清空并持久化空 `agent-bindings.json`（不删 DSH 历史日志）；Host 在 `state.reset` 前调用。`#runTurn`/usage/status/system/handoff/session-event 全部以 `#isObsolete(run)` 判旧；`disposeAll()` 清队列并靠 `disposed` 阻止旧消费循环继续启动；过期回合零回复/零用量/零 fault/零接棒。
- **编排/权限/HITL（R08–R17）**：
  - 执行模式由 Host `/state` 与 `message.send` 响应的 `execution:{mode:'agents'|'store-only',realAgents,scriptedReplies,declaredBy:'host'}` 声明；客户端不得从 `/models` 推断真实/演示；`realAgents=true` 只轮询不脚本，store-only(scriptedReplies) 才脚本；旧 Host 缺失字段 → unknown，不脚本、不承诺不调用模型。
  - `#applyRoomPermission` 空预设 no-op；非空失败（服务缺失/抛错）抛 `agent_permission_failed`，不再吞；`#setupScope` 的 systemPrompt/tools.restrict/tools.register 缺失或抛错一律 `agent_scope_failed`；resume 时模型 select 失败 `agent_model_select_failed`；新建/恢复/复用 handle 失败都 dispose 且不缓存，fresh create 失败同时删刚写绑定；resume 的 scope/model/session mismatch 错误不降级 create。错误进入 `#runTurn` catch 写 fault/群系统消息。
  - `#scheduleHandoff` 先 await `getCatalog`，之后检查 visited/turns/limit/depth/模型与 `turns++`/visited.add/enqueue 全同步原子执行；禁止再次在循环中 await。
  - `#runTurn` 只有 `turn/end.reason.kind==='completed'` 且有可确认最终文字才清 fault + handoff；非完成有文字发布部分内容 + 明确“未完成”尾注 + trace.incomplete/endReason，无文字仅系统未完成提示；都不清 fault/不 handoff，已发生 usage 仍记录；aborted/cancel 走停止分支；readEvents 失败在记录 usage 后抛错写 fault。`labelForEndReason` 映射标签。
  - `#requestHitlQuestion` 内部 Promise 创建后立即 `promise.catch(()=>{})` 再 await 初始系统消息；防 unhandledRejection。
  - `getSessionTrace` 只读：live handle 或临时 `agents.resume` + dispose；不创建 Session/不改绑定/cursor/handles；resume 失败 `session_resume_failed`，未知 `session_not_found`；读取前校验实际 Session ID。
  - 游标只在 `followup()` 成功返回后写入；新建 Session 写全新绑定（无旧 cursor）；resume 失败降级新建时 `#runTurn` 重建完整房间 delta prompt；新建/恢复返回的 agent session id 与期望不一致抛 `agent_session_mismatch`。
- **提及（R13）**：`handoff.js resolveMentionedEmployees` 统一最长 token 匹配（id 或姓名，ASCII 边界），`parseHandoffMentions`/`parseHumanMentions` 共用；引用 `> ` 忽略，AI 忽略 `@all`，人类 `@all/@所有人` 全员。`domain.js messageSend` 使用 `parseHumanMentions`；客户端 mention chip 插入 `@${emp.id}`；demo 模式用 `core.js clientParseMentions` 镜像。
- **客户端导入/轮询/草稿（R18/R21–R26）**：
  - 轮询用 `hostGetStateDetailed`，仅 activeTurns 与 pendingRequests 都空才停；失败视为断线，`pollIssue` 横幅 + 退避(650ms×2 cap5s)重试，失败不判 idle；`pollNowRef` 支持“重新连接”；in-flight 防重入；成功数据才 applyHostResult（旧 rev 忽略）。
  - 导入解析严格版：`employee-format.js` 与 `core.js normalizeClientImportPayload` 对齐；包 format/schemaVersion 白名单+上限（Crew 2/RS 1），未知版本整包 0 项；已知版本逐字段类型校验（v2 必需字符串 memory 与整数 memoryCapacity；旧 v1/raw 数组仅兼容允许，缺 memory 仅旧版 warning）；RS 顶层坏 memory/soul 不 fallback 到 files，纯元数据/空内容跳过；逐项 skipped 原因稳定（`missing_memory`/`invalid_memory_type`/`invalid_memory_entry_type`/`missing_memory_capacity`/`invalid_memory_capacity`/`invalid_soul_type`/`missing_employee_content` 等）。`preview` 与导入一致。
  - Host 模式员工导入大小：`people.js` 用实际 `library.importPackage` 命令 JSON 的 UTF-8 字节数与 4MB 比较（文件 >8MB 直接提前拒绝）；demo 模式 2MB 并明确文案；`hostMode` prop 由 App 传入。若 Host `MAX_BODY_BYTES` 改需同步 `HOST_IMPORT_BODY_MAX`。
  - 空模型目录：`EmployeeEditor` 新员工默认 provider/model 可空，groupModels 安全；首组空显示未绑定警告可保存；目录空显示配置引导可保存未绑定。
  - 草稿保留：`sendMessage/saveTask/saveEmployee` 返回 `Promise<boolean>`；`ChatRoom.submit` 成功才清（且仅清提交的原版本，支持发送中输入保留）；`TaskEditorModal`/`EmployeeEditor` await onSave 成功才关闭，失败保留草稿与错误；`saving` 防重入。`message.send` 超时/断连自动 `/state` 对账，找到新用户消息按成功，否则保留草稿；task/employee 超时目前保留草稿手动重试。
  - 上下文：`buildRoomDeltaContext` 完整测量；能装下就不截断单条（`singleMax` 仅摘要/旧逻辑参考，不再是总预算内的单条硬上限）；长历史最近消息完整保留到 recentMaxChars，仅最新单条超限时 `keepHeadTail` 保留头尾+标记日志 id，`truncated` 计数；发生截断时头部标“部分消息因单条超长被截断”，不得写“完整保留”；返回 `{text,compressed,kept,omitted,total,truncated}`。`formatContextLine` 默认不裁剪。
  - 时间戳：`libraryImport`/客户端导入保留有效历史 `memoryUpdatedAt`；仅实际 memory 变化更新时间；title/role/容量-only 等编辑不改 memoryUpdatedAt。
- **测试地图新增**：`tests/review-batch1..5.test.mjs`（分别覆盖 R01/R11、R02/R03 Host/R20/R27、R05/R06/R19、R09 Host contract、R13/R21/R25/R26）；`tests/agents.test.mjs` 已扩至 23 项（R05/R07/R08/R10/R12/R14/R15/R16/R17 等）。旧测试更新：`host.test.mjs` rev/警告文案、`e7.test.mjs --out/--dry-run` 互斥。当前 85/85；浏览器脚本见修复报告 §4.2。
- **首轮修复后仍保留的边界（其中 R02/R03/R05/R08/R09/R18/R24 的边界已在 §10.1 更新，以 §10.1 为准）**：R06 恢复仅把种子同 ID 记忆 hydrate 回 state，导入员工记忆文件保留但不重建员工记录（无 UI 重挂）；R02 跨进程仅靠 `wx` 保证 ID 唯一，SUMMARY 多进程同时刷新可能后写覆盖（下次同步修正）；R08 升级前无 workspaceKey 旧绑定首次成功 resume 采纳当前工作区；R09 unknown/旧 Host 不脚本不承诺免费；R14 非完成有部分文字会带未完成标记展示但不接棒不清 fault，失败/读取失败写 fault；R24 仅 message.send 自动对账超时，任务/员工保存超时仍手动重试；R22 4MB/8MB 双阈值需与 Host 常量同步；R21 v2 缺 memory/memoryCapacity 明确跳过。

### 10.1 复核报告第二轮修复（2026-12-20，`E:\agentool\dsh-crew-E7-Fix-Verification.md`）

复核裁定 18 闭环、7 部分、2 未闭环；其余 9 项已全部补边界修复，最终 `npm test` **90/90**。旧描述与下面冲突时以本节为准：

- **R11（仍未闭环 → 修复）**：`stage-app.mjs` 的归属证明改为 **v2 marker + 外部注册表 + 精确清单**：
  - v2 marker `.dsh-crew-stage.json` 仅 `{kind,schemaVersion:2,installId,manifestDigest}`；真正授权替换的是仓库 `.dev/.dsh-crew-stage-registry.json` 中按目标相对路径记录的 `{installId,manifestDigest,manifest:[{path,type,size?,sha256?}]}`。仅伪造两字段或 v2 形状 marker、无外部注册表条目一律拒绝，**在创建临时目录/构建之前**。普通数据目录带伪造 marker 不再可被替换。
  - `.dev` 根必须是物理真实目录：`lstat` 不是符号链接/junction、目录真实，且 `realpath(.dev) === resolve(.dev)`；`.dev` 为 junction 时在读取注册表/构建/移动/删除前拒绝。`.dev` 内目标为 junction/符号链接、内容路径逃逸同样拒绝。`.dev` 内链接目标不得发布/替换。
  - 替换前按 registry 中的 manifest 递归校验旧产物**完整树**（目录+文件大小+SHA-256 全匹配）；在已归属产物中新增任何未知哨兵文件 → 拒绝替换、不构建、不移动/删除，哨兵与原产物逐字节保留。manifest 不含 marker 自身（校验时排除）。构建产物先写临时目录后写 marker/manifest；发布后才登记新 registry；旧备份仅在确认属于已验证旧产物时删除。无 marker/旧 v1 marker 或无 registry 的旧 `.dev/*-app` 不会被自动替换（需人工确认后处理；本轮实际新 stage 到 `.dev/review2-app`）。
  - 回归 `tests/review-batch1.test.mjs`（4 项）：假根根/.dev/相邻前缀/无 marker/旧两字段 marker/v2 伪造 marker（无 registry）；owned 目录加未知哨兵；真实 `.dev` junction + 外置伪造 marker/registry + 外部哨兵；`.dev` 内目标 junction。均验证 build 未运行、哨兵逐字节保留、无 tmp/backup 残留。
- **R02（仍未闭环 → 修复）**：
  - 所有显式任务 ID 在查找/校验/分配前 `trim`：`upsertTask({id:' T-001 '})` 命中 `T-001` 并更新原条目，不新建；空白 id 视为未提供自动分配；`#findItem` 按 trim 后 id 匹配 frontmatter id/文件名前缀；`updateStatus` 返回规范化 id。
  - **跨进程互斥**：`withWorkspaceLock` 在进程内队列外再获取 OS 临时目录 `dsh-crew-project-locks/<sha256(normalized real workspace)>.lock`（`mkdir` 原子创建、10–35ms 异步重试、15s 超时抛 `project_locked` 409、30s 陈旧锁清理、finally `rm`）。锁在项目树之外，不给未初始化项目制造 `.project`。整个「权威扫描 → 分配 ID → `wx` 创建 → SUMMARY」都在同一文件锁内；独立 Node 进程无法同时分配同一 ID。
  - `#createExclusive` 在 SUMMARY 同步失败时回滚删除刚创建的新文件并重试同步摘要后抛错，不留下“调用失败但文件已新增”的残留；后续摘要可由下次同步修复。
  - 回归 `tests/review-batch2.test.mjs`（7 项）：显式 ID 空白别名归一/更新、空白自动分配、`updateStatus` trim；真实 3 个独立 Node 子进程 × 3 轮 barrier 并发 `createIssue` → IDs `I-001..I-003` 全局唯一、3 个文件、SUMMARY 含全部且 `未处理问题（3）`；原 601 项/并发/大条目用例继续通过。
- **R03（部分 → 修复）**：Host `room.update` 绑定变更或 `room.create` 带非空绑定时，若 projects 协调器缺失、`listProjects` 抛错或返回非数组 → 在 `store.command` 之前抛 `projects_unavailable` 503，**整条命令（含同时提交的名称等）不落库**。仅普通群属性保存、或旧客户端携带与当前完全相同的 workspacePath/projectId 形状（无实际绑定变化）在协调器不可用时仍允许。回归 `review-batch2` 新用例：missing/throwing/non-array 三种情况 503、绑定与名称均不变；普通保存 200；未变绑定兼容形状 200；新建群带绑定 503。
- **R04（部分 → 修复）**：`projects-host.js` 的 `saveFile` 捕获 `startGen = generation.current`，成功/失败回调与 `finally` 清理都要求代次仍相等；每次保存分配唯一 token `{workspace,file,seq}`，旧保存的 finally 不会清除新编辑周期的 saving 状态（`saving` 按 `savingKey.workspace/file` 匹配）。`initProject`/`syncSummary`/`submitModal` 同样捕获代次检查。浏览器复核脚本 `review-recheck-r04.mjs`：A 保存已落库但响应挂起 → B → A 重新加载 → 开始在 A 的新编辑（输入 A2 草稿）→ 释放旧 A 响应 → 新草稿仍在 textarea、未退出编辑态、未被旧响应重读覆盖。
- **R05（部分 → 修复）**：员工记录新增持久化单调 `memoryVersion`（非负整数，新员工 0；导入保留）；记忆内容实际变化时 `memoryVersion+1`，且 `memoryUpdatedAt = max(now, old+1)` 作为逻辑单调时间戳（不依赖墙钟分辨率/回拨）。`employee.memory.set` 替换与 `employee.save`/编辑器带记忆草稿均支持 `expectedMemoryVersion` 与 `expectedMemoryUpdatedAt` 双 token 校验：任一不匹配抛 `memory_conflict` 409 且不改任何字段；append 无期望 token，在 store 串行队列中基于最新值合并并仍递增两个版本。只改容量/普通属性不推进 memory 版本或时间戳；`memoryVersion` 随导出/导入保留（`employee-format/core/domain`、客户端 demo 同步）。`crew_memory_write(replace)` 与 `EmployeeEditor` 均发送两个期望 token。回归 `review-batch3` 新用例冻结 `Date.now()` 一个逻辑刻：基线→append→旧时间戳/旧版本 replace 与旧草稿 employee.save 全部拒绝，append 留存；最新 token replace 成功且两者 +1。
- **R08（部分 → 修复）**：无 `workspaceKey` 或空/非字符串 `workspaceKey` 的旧绑定**不再在 resume 后采纳当前工作区**；一律视为不可验证/已改绑：切掉 Crew 绑定、写入可见群系统说明「旧会话绑定缺少工作区标识…已为当前工作区新建 DSH 会话（旧 DSH 历史日志保留，不会删除）」，不复用旧 Session、不继承旧 cursor、新 Session 首轮不注入旧房间公开历史。新绑定（带有效 workspaceKey）同工作区正常 resume。回归 `agents.test.mjs` 新用例：旧绑定下 `fake.resumed===0`、新建 Session ≠ legacy、迁移说明存在、绑定带新 workspaceKey/新 cursor；第二回合正常 resume 新 Session 且不重复迁移。
- **R09（部分 → 修复）**：`pollingAllowed = realAgents || (isHost && executionMode === 'unknown')`：未知/旧 Host 若 `/state` 或 `message.send` 返回活动回合/待答项会启动轮询，仅收到新鲜的 idle 响应才停止；仍然**绝不**追加脚本演示回复。聊天状态提示改为按模式明确区分：真实「真实员工由 DSH Agent 生成（模型调用）」；store-only 脚本「Host 显式脚本演示（不调用模型）」；unknown「Host 执行方式未知：不追加脚本演示回复，也不保证是否调用模型」；纯 demo 才「演示回复不调用模型」。`RoomsView/ChatRoom` 接收 `executionMode/scriptedReplies` prop。回归浏览器 `review-recheck-r09.mjs`：未知 Host 徽标/聊天提示正确且不含演示承诺；活动状态下发后观察 3 次 `/state` GET 轮询、脚本请求 0、收到 idle 后停止。
- **R18（部分 → 修复）**：轮询 tick 使用 `const accepted = applyHostResult(result.data)`；若返回旧 rev 未被接受（`accepted === false`）即使旧响应内容为 idle，也不停止轮询，而是按 650ms 继续下一轮，由新鲜响应决定结束。回归浏览器 `review-recheck-r18.mjs`：启动时 active 驱动轮询，首个轮询 R1 挂起；期间发送消息返回更新 active（rev 更高）；释放 R1 为低 rev idle；之后仍执行 R2（active）与 R3（新鲜 idle）共 3 次轮询后才停止，1.3s 内不再请求。
- **R24（部分 → 修复）**：
  - App `saveTask`/`saveEmployee` 超时/`network_error` 时自动读 `/state` 对账：任务按 `taskId`（编辑）或“发送前不存在的 id + roomId + 标题/说明/负责人/状态/优先级全匹配”确认新建；员工按“发送前不存在的 id + 提交的业务字段全匹配”确认新建、编辑按 id + draft 显式字段 + updatedAt 不早于基线确认。确认已在 Host 落库 → `applyHostResult`、提示响应异常但已确认写入、返回 `{ok:true,taskId/employee}`，不再重复提交；未确认则保留草稿返回 false。
  - `saveTask`/`saveEmployee` 成功（含对账）返回含新 id 与最新 employee 记录的对象；`RoomsView.submitTask` 不再无条件关窗，把结果返回给 `TaskEditorModal`。`TaskEditorModal`/`EmployeeEditor` 跟踪当前 draft ref 与提交快照：若保存期间用户继续修改字段，成功后**不关窗**，保留新输入并显示「保存期间的新修改尚未保存，请再次保存」；同时记住已创建任务/员工的 id 与本地最新基线，下一次保存更新同一实体（不会重复创建）。员工编辑仍按最新基线只提交变化字段并携带 memory 双 token；任务第二次提交传 `savedTaskId`。无新修改才关闭。
  - 回归浏览器 `review-recheck-r24.mjs`（真实预览 + 注入 502/延迟）：任务新建保存期间改说明 → 不关窗、显示提示、首次只建 1 条且为初始说明；再次保存更新同一 id 为最终说明，不重复。员工新建期间改岗位 → 同样保留新输入，第二次保存更新同一员工、无重复。任务与员工各做 commit-then-disconnect（路由先 `fetch` 让 Host 提交，再返回 `network_error` 502）→ 客户端对账确认、关闭编辑器、状态中恰好 1 条、无重复。
- **第二轮验证汇总**：`npm run build` 通过；`npm test` **90/90 通过**（新增 R11/R02/R03/R05/R08 回归共 5 项）；隔离真实预览（`.dev/review2-app`，12749，`.dev/review2-home`/`crew-review2`）Edge 浏览器脚本 `review-recheck-r04/r09/r18/r24.mjs` 全部通过。未运行真实付费模型；R24 在完全无法访问 `/state` 的离线重试下仍可能重复创建（无服务端幂等键，后续可加 requestId 去重）；R08 旧绑定一律新建会话属于保守迁移。
- **模型目录热刷新（2026-12-20 用户反馈补充）**：独立隔离 profile 登录 DeepSeek 账号前 `/models` 可为空；登录后 Host `/models` 实时读取 `ctx.modelController.catalog()` 会返回 `deepseek-account` 的账号默认模型（当前安装内置 `deepseek-flash`=DeepSeek-V4.1-Flash 与 `deepseek-v4-pro`=DeepSeek-V4-Pro），但旧客户端只在 Crew 首次挂载时取一次 `/models`，导致已打开的 Crew/员工编辑抽屉停留在“目录为空/没有选项”。现 `CrewBootstrap` 保留初始拉取，在 Host 面板可见期间每 **3s** 轮询 `/models`（页面隐藏时跳过），`window.focus` / `document.visibilitychange` 立即刷新；员工库右上角新增「刷新模型」、编辑抽屉模型绑定旁「刷新模型目录」可立即强制刷新并 toast 确认。刷新调用 `applyLiveCatalog` 并更新 `capabilities.liveCatalog/source` 触发重渲染，不重置 Crew 状态、不关闭抽屉、不丢草稿。新员工抽屉在目录为空时打开、随后登录拿到模型 → 自动选中首个可用账号模型（provider/model 默认 DeepSeek Account / DeepSeek-V4.1-Flash），选项立即出现；已有员工/已保存的未绑定员工不会被目录刷新自动改绑。空目录引导明确提示“请登录 DeepSeek 账号或配置 DSH 模型供应商；登录后账号默认模型会自动出现，也可点刷新模型目录”。浏览器回归 `review-model-refresh.mjs`：模拟目录空→登录后目录出现（不刷新页面/不重开面板）→ provider 选项 DeepSeek Account、模型选项 DeepSeek-V4.1-Flash/DeepSeek-V4-Pro 自动出现，员工库草稿/输入保留；手动刷新按钮 toast「模型目录已刷新」；种子员工绑定恢复可用。
