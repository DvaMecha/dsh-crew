# DSH Crew 开发与代码审查手册

> 面向后续维护者 / 代码审查 AI。产品口径与里程碑状态见 [PLAN.md](PLAN.md)，用户向说明见 [README.md](../README.md)，E7 导入导出格式规范见 [E7-IMPORT-EXPORT.md](E7-IMPORT-EXPORT.md)。
> 本文件以当前仓库源码为准（E1–E8 + 团队项目/群聊 UI 与跨进程持久化收口），不是未来规划。现行契约按 **§3.2（存储/跨进程）→ §10–§11.2（审查修复与 UI 演进）→ §13（发布前收口）** 理解；§10–§12 中早于后续章节的历史数字/样式/入口描述仅作演进记录，冲突时以最新章节与源码为准。当前测试基线 **102/102**（2026-12-20）。完整验收记录见本文 §10–§13。

## 1. 审查者 5 分钟上手

```powershell
cd dsh-crew
npm test                 # 单元/结构测试（Node 内置 test runner，约数秒）
npm run build            # 同步 Host 模块 + 生成 lib/client.js
# 隔离真实模型实例（不碰日常 12740 / 旧预览）：
node scripts/stage-app.mjs --out-dir .dev/e7-app
pwsh -NoProfile -ExecutionPolicy Bypass -File .dev/start-e7.ps1
```

隔离预览约定：开发/测试使用独立 `.dev/<name>-home`（独立 `DSH_HOME`）、独立 profile 与独立端口；`.dev/` 被 `.gitignore` 忽略，仅留在本机开发环境，不包含在发布包中。不要把本地测试数据、登录凭据或真实用户项目副本提交或贴进 issue。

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
  seed.js                 首发种子：仅 2 位合成演示员工（优菈、宵宫）；无预置房间/任务/消息/项目
  catalog.js              静态模型目录回退（E1/E2 兼容）
  project-format.js       YAML 子集/frontmatter/SUMMARY 确定性生成
  project.js              ProjectKnowledge：.project 安全读写、编辑规则、结构化操作
  workspaces.js           工作区根路径解析（不预置任何演示项目）
  demo-workspaces.js      兼容空实现：不复制/不创建任何演示项目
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
fixtures/                 avatars（优菈、宵宫头像）与 rs-legacy-sample 合成 RS 导入夹具
lib/                      构建产物（必须与 src 同步；npm test 会检查）
```

## 3. 运行架构

### 3.1 Host 启动（`src/host/index.js` `apply(ctx)`）

1. 计算数据目录 `defaultDataDir(env, DSH_HOME)`（支持 `DSH_CREW_DATA_DIR`、`DSH_HOME`）。
2. 创建 `CrewStore`（`state.json` 种子/恢复）与 `ProjectKnowledge`、`MemoryStore`。
3. `ensureDemoWorkspaces()` 为兼容保留的空实现：首发版不复制、不创建任何演示项目；项目工作区由用户通过目录选择器显式添加。
4. 创建 `CrewOrchestrator({ctx, store, pk, memory, dataDir, logger})`。
5. 在根 `ctx` 注册监听：
   - `session/event`：把正在运行的 Crew 员工工具调用写入房间临时 status；
   - `approval/request`：仅接管 Crew 拥有的 Agent，否则 `next()`；
   - `user-questions/request`：同上。
6. `ctx.inject(['webServer'], child => ...)` 可选注册同源 API 路由；无 webServer 时插件保持惰性，`apply` 不抛异常。

### 3.2 状态与持久化（`store.js` / `domain.js`）

- **唯一状态文件**：`<dataDir>/state.json`，`version: 2`。字段包括 `employees/rooms/tasks/messages`、`activeRoomId/activeView`、`runtimeFaults`、`usage`；房间带 `autoHandoff/handoffLimit/hitlTimeoutSec/permissionPreset`；员工带 `memory`（单份文本）、`memoryCapacity`、`memoryUpdatedAt`，导入员工可能有 `importedFrom`。
- `CrewStore` 维护 `rev`：每次成功命令写盘成功后才发布新内存状态；发布前落盘（临时文件 + rename），失败保持旧状态。
- **并发（进程内 + 跨进程，现行契约见 §13）**：同一 `CrewStore` 实例用 `store.queue` FIFO；不同实例/独立 Host 进程共享同一 `state.json` 时，还通过 OS 临时目录 `dsh-crew-state-locks/<sha256(规范路径)>.lock.json` 的原子 O_EXCL 锁文件（`open(...,'wx')`）互斥；写入 owner JSON（pid + 随机 token + createdAt）。**所有权不会按耗时过期**：慢磁盘或进程暂停超过旧的 15s TTL，锁仍归原持有者；等待方只等待释放或到 20s 超时返回 409 `state_locked`（错误消息含持有 PID、创建时间与锁文件路径；确认持有进程已退出后可手动删除该锁文件）。释放前读取锁文件并校验 token 一致才 `unlink`，旧持有者不会删除新持有者的锁。初始化/首次 seed/损坏恢复/`state.reset`/所有命令都在锁内；命令在锁内读取最新已提交状态（带 fileStamp 快速路径），再 apply → temp+rename（Windows 对瞬时 EPERM/EACCES/EBUSY 有限重试）→ 发布内存。`snapshot()` 通过 stat 指纹/稳定读检测跨进程提交并重读同步（相同指纹走内存快路径，避免频繁读盘与 rename 冲突）；`status` 临时消息仍只留本进程内存、不落盘。
- 保证边界：CrewStore 的 `state.json` 命令跨进程线性化（每条命令独立 rev、不丢更新、不产生重复消息 id、不交错损坏）；不会因慢写入/进程暂停转移所有权。崩溃持有者留下的锁不会被自动抢占，需确认 PID 已退出后手动清理锁文件；该锁是 CrewStore 进程间的协作锁，不阻止绕过 Crew 的外部直接改文件/破坏性恢复；运行中的 Agent 轮次、HITL pending、DSH Session 编排与 Agent 绑定仍是进程内状态，**同一数据目录请只运行一个正在执行员工轮次的 Host**，第二个 Host 只做读写命令/轮询时安全。
- 损坏恢复：`#loadInitial` 解析失败时在状态锁内把坏文件备份为 `state.json.corrupt-<ts>.bak` 然后 `createSeedState()`；运行中 `snapshot`/命令遇到损坏抛 `state_unreadable`（503）而不静默覆盖。

- **迁移**（`store.normalizeLoaded`）：
  - v1→v2：仅把旧状态 schema 版本升到 v2，不再创建或改绑任何演示项目/工作区；项目只来自用户显式添加。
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
  - 群聊员工会话**不**调用 `workspaceRegistry.attachSession`，不会出现在原生工作区侧栏；`cleanupNativeSidebar()` 会在启动/模型刷新/回合时解除旧版本挂进侧栏的 Crew 会话归属（保留会话日志与用户其他会话）。普通用户工作区只 detach 当前 bindings/handles/runs 中可确认的 Crew 会话；标题为 `… · Crew 员工会话` 的 Crew 专属遗留工作区则对其中的**所有**会话执行 `detachSession`（包括员工/绑定已清除、不在运行时集合里的孤立会话），确认全部 detach 成功后删除该空工作区，恢复失败时保留工作区并记录告警。排查看轨迹走回复上的「DSH 会话」弹窗（`/session-trace`）。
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
- `SUMMARY.md` 保留（`reserved_file` 403）；derived 摘要由 `project-format.js renderSummary` 确定性生成。（历史 E2 语义：决策已有文件正文不可改 `decision_append_only` 409、追加新决策用 `supersedes` 标旧为 superseded；2026-12-25 起由 §16.2 的新决策规则替换。）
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
- `approval/request` 与 `user-questions/request` 是 Cordis waterfall；listener `(request,next)=>Promise`，非 Crew 请求必须 `return next()`。Host 以 `{ prepend:true }` 注册 Crew 的 answerer，使其排在原生客户端 UI 的转发 listener 之前：Crew 员工的询问/权限请求只落到群聊 HITL 卡片，不会被转发到原生对话（否则每个员工都会弹出一个带问话卡片的原生会话，且用户在原生会话里的回复会被编排器当成本轮结果回流到群聊）。`approval.request()` 只能在 open turn 内调用；outcome 只有 `allowed-once|rejected|cancelled|unavailable`，没有 always allow。
- `crew_ask_user` 直接调用 `#requestHitlQuestion` 生成群聊询问卡片（不再经过 `ctx.userQuestions.ask`，避免 DSH 原生客户端把请求渲染到原生会话）；内置 `ask_user_question` 若被模型调用，其 `user-questions/request` 会被上面的 prepend answerer 截到同一张群聊卡片。
- 轮次结果只取本轮 `followup` 之后、第一个 `turn/end` 之前的 assistant 文本与 usage：即使用户在同一个 DSH 会话里继续发消息产生后续回合，也不会把后续回复或 token 计入群聊本轮结果。
- DSH 权限预设：`ctx.get('permissionPresets').catalog()` 是同步的（本机返回 `read-only/workspace-write/danger-full-access`）；`set(session,preset)` 同步写 Session；`ctx.get('approval').config` 策略不做本地第二套实现。
- 会话可见性：只有 `ws.attachSession(sessionId)` 才会把会话加入原生 DSH 工作区侧栏（只设置 cwd 不够）；群聊员工会话刻意不 attach，避免左侧出现每员工一条对话。原生普通会话的「AI员工」选择器是独立功能，不经过 Crew 群聊编排。
- 隔离 HITL 测试 profile 的 `digital-employees` 等数据都必须留在 `.dev/<home>`；不要把真实 RS 凭据/原始个人数据放进 tracked fixtures。

## 4. 数据文件与隔离

| 数据 | 位置（Host 模式） | 是否持久 | 说明 |
|---|---|---|---|
| 员工/房间/任务/消息/usage/faults | `<dataDir>/state.json` | 是 | 原子写、rev、串行队列；`state.json` 的大小受 4MB 命令体限制和导入上限约束 |
| Employee Session 绑定/cursor | `<dataDir>/agent-bindings.json` | 是 | 重启 resume 同一 DSH Session 的关键 |
| 员工长期记忆文件 | `<dataDir>/memories/<employeeId>.md` | 是 | state 有镜像；正规写入双写；人工直接改文件会被 state 镜像覆盖 |
| 项目知识 | 用户通过目录选择器添加的项目工作区下的 `.project/`（开发测试可位于 `DSH_HOME/crew-workspaces/`） | 是 | 首发版不预置项目；只读写用户显式添加/绑定的目录 |
| DSH Session 日志 | DSH 自己的 `DSH_HOME/sessions/` | 是 | 由 DSH 管理；`/session-trace` 读它 |
| 运行时 active turns / HITL pending | 进程内（orchestrator） | 否 | 重启丢失；不会自动授权/回答 |
| 临时 status 消息 | 进程内 state.messages（不落盘） | 否 | 每次 state 写入前过滤 |

`<dataDir>` = `DSH_CREW_DATA_DIR` 设置时其值，否则 `<DSH_HOME>/dsh-crew`；`DSH_HOME` 默认 `~/.dsh`。开发测试产物都位于被忽略的 `.dev/` 下，不属于发布内容；不要把测试凭据、真实用户数据或测试项目副本放进 tracked 文件或发布包。

## 5. 测试体系与当前证据

- `tests/bundle.test.mjs`：manifest/patch/客户端生成物与源一致/CSS token/图标/fixtures（12 项左右，计入总数）。
- `tests/host.test.mjs`：种子、`@` 路由（含引用忽略/按 id）、状态机、任务/员工/导入校验、持久化/串行/损坏恢复、dataDir。
- `tests/project.test.mjs`：YAML/frontmatter/SUMMARY、init 不覆盖、读写规则、结构化操作、路径/符号链接安全、coordinator workspace 绑定。
- `tests/agents.test.mjs`：E3/E4/E5/E6/E6.5 编排全链路（fake Agent registry；真实模型另在 `.dev` 实例验证）：模型目录/故障重试、persona/技能/工具作用域、真实回复落盘、队列/取消、session 持久化/重启 resume、trace、上下文增量、记忆容量/文件、自动接棒/防循环/上限/usage、approval/question answerer/权限预设在 Session 应用、写入工具拒绝不改状态。
- `tests/memory.test.mjs`、`tests/e6.test.mjs`、`tests/hitl.test.mjs`、`tests/e7.test.mjs`：对应里程碑纯函数与边界。
- 当前 `npm test` **102/102 通过**（原 55 项 + 首轮代码审查修复新增/扩展 30 项 + 复核修复新增 5 项 + E8 新增 7 项 + 跨进程 state 并发 4 项 + 首发种子/测试夹具拆分 1 项）。§10–§12 中出现的 90/90、94/94、96/96、101/101 等数字是当时里程碑基线，不是当前数字。重复跑发现/修复的 flake 教训：fake agent 行为队列在取消前未消费会造成下一轮挂起（测试已在重试前重置 behaviors）；HITL/等待空闲轮询使用宽松上限（waitIdle 8s、waitSystem/waitPending 3s）避免并行测试负载下假超时，断言不变。审查修复另有隔离 Edge 浏览器证据脚本（`.dev/test-tools/review-*.mjs` 与复核脚本 `review-recheck-*.mjs`，不随 npm test 运行）。
- 本地真实模型/UI 验证脚本在 `.dev/test-tools/`（不随插件发布）：`e3-*`/`e5-*`/`e6-*`/`hitl-*`/`e7-*`；每个里程碑的预览端口/token 见 README 与 PLAN。审查代码不需要运行真实模型；跑 `npm test` + `npm run build` 即可。若需真机：复制 `.dev/e7-home` 之类隔离 profile，**不要改日常 12740**。

## 6. E7 导入导出审查重点

完整格式见 [E7-IMPORT-EXPORT.md](E7-IMPORT-EXPORT.md)；重点：

1. 导出白名单：`exportEmployeeObject` 只输出 `name/title/color/avatar/soul/skills/model/memory/memoryCapacity/memoryUpdatedAt/memoryVersion/可选 handle/importedFrom`，不输出 id/createdAt/updatedAt/密钥/会话/项目。
2. 导入规范化（Host 权威）：`normalizeImportPayload` 统一处理 v1/v2/raw array/RS bundle/RS single；逐项 `skipped` 而不是整包静默丢弃；`memoryCapacity` 超限时提高到实际长度并警告，超过硬上限 200000 跳过；头像白名单 `png/jpeg/jpg/webp/gif` base64、≤2,000,000 字符；`memoryVersion` 合法非负整数保留、缺失/非法/负数回退 0（v2 示例与语义见 E7 文档 §3.1/§3.2）。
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
- **模型/权限目录热刷新**：CrewBootstrap 在页面可见时每 3s 轮询 Host `/models`，窗口 focus、页面 visibility 恢复与手动刷新按钮立即刷新；新登录的 DSH 账号模型目录无需刷新页面即可出现。模型故障 runtimeFaults 置灰状态可重试恢复，但不会自动健康检查。
- **格式实现重复**：Host `employee-format.js` 与客户端 `core.js` 的 E7 助手为保持无打包器而手工镜像，存在漂移风险；改进方向是把纯函数也打包进 client artifact 或让 demo 模式只做最小导入。
- **RS 头像/元数据**：CLI 读取原始 JPEG 作为 data URL（上限 2MB 字符/约 1.45MB 原图），未做压缩/缩放；仓库种子头像来自已压缩 fixtures；`digital-employees.json` 缺失时姓名回退为 profile slug、职位回退为「旧员工（RS）」，需要在真实导入前确保 copy 里包含 RS 的 `digital-employees.json`。
- **RS 原始数据不随发布**：仓库只包含合成夹具 `fixtures/rs-legacy-sample`；本地测试数据不进仓库、发布包或日常 profile；正式导入真实 RS 数据仍是需用户确认的单独动作。
- **state.json 体积**：头像以 data URL 存在 state，批量导入大图会让 state 变大（4MB 命令体限制）；工业级应改为文件引用/压缩，当前原型接受。
- **UI 真实模式验证依赖本机模型凭据**：单元/结构测试使用 fake agent 不耗模型；真实模型测试在 `.dev/e*-home` 隔离凭据下进行，外部审核环境若无可用的 DSH 模型路由，请只跑 `npm test`（不应为审查去配置/泄露真实凭据）。
- **Dsh 版本耦合**：1.1.9 起声明兼容 `dsh ^0.4.0-rc.1`（当前运行 0.4.0-rc.1）。依赖运行时 `ctx` 服务/事件/Agent API 而非 import DSH npm 包；升级 DSH 后重点回归 `agents.create/resume`、`approval/request`、`user-questions/request`、`permissionPresets`、`workspaceRegistry`、`workspaceFiles.scopeOf`（0.4 的 `roots` 结构）、Client `remote:agentPresets`、`webServer.register` 契约。历史 0.3.x 的兼容记录见 §27。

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
12. 是否把真实用户数据、凭据、本地测试快照或 RS 原始拷贝带进 tracked 文件/测试输出/发布包？（仓库只允许合成 fixture）

## 9. 里程碑文件索引（便于按 diff 范围审查）

- E1 Host 持久化：`store.js`、`domain.js`、`seed.js`、`index.js` routes `/state` `/command`；tests `host.test.mjs`、`bundle.test.mjs`。
- E2 项目知识：`project-format.js`、`project.js`、`workspaces.js`、`demo-workspaces.js`（空实现）、`projects-host.js`；tests `project.test.mjs` 使用 `tests/fixtures/sample-project` 合成夹具。
- E3/E4 真实 Agent/群聊编排：`crew-agents.js`（Agent 生命周期/工具/队列/上下文）、`skills.js`、`memory.js` 关联、`catalog.js`、`index.js /models /session-trace`、client 轮询/状态/轨迹；tests `agents.test.mjs`。
- E5 记忆文件：`memory.js`、domain `employee.memory.set`、`people.js` 记忆编辑器、`tests/memory.test.mjs`、`tests/agents.test.mjs` 记忆场景。
- E6 自动接棒/压缩/用量：`handoff.js`、`context.js`、domain room 设置+`usage.record`、`usage.js`、rooms 头部/设置；tests `e6.test.mjs`、`agents.test.mjs` E6 场景。
- E6.5 HITL：`hitl.js`、domain 房间超时/权限预设、`crew-agents.js` answerers/`pendingHitl`/`#requireCrewApproval`/`crew_ask_user`、index waterfall/`hitl.answer`、`HitlCard`、rooms 设置；tests `hitl.test.mjs`、`agents.test.mjs` E6.5 场景。
- E7 导入导出/RS：`employee-format.js`、`scripts/import-rs.mjs`、domain `libraryImport` 兼容/`cleanAvatar`、index `library.preview/importPackage`、client `core.js`/`index.js` 导出导入、`fixtures/rs-legacy-sample`、`tests/e7.test.mjs`、`docs/E7-IMPORT-EXPORT.md`。

## 10. 代码审查修复后的契约（2026-12-20，R01–R27）

完整逐项证据见本节与 §13；此处是审查者需要知道的新不变量/易错点：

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

### 10.1 复核报告第二轮修复（2026-12-20，内部复核记录）

复核裁定 18 闭环、7 部分、2 未闭环；其余 9 项已全部补边界修复，当时 `npm test` **90/90**（历史基线；现行 102/102 见 §5/§13）。旧描述与下面冲突时以本节为准：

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
- **第二轮验证汇总**：`npm run build` 通过；当时 `npm test` **90/90 通过**（新增 R11/R02/R03/R05/R08 回归共 5 项；历史基线，现行 102/102 见 §5/§13）；隔离真实预览（`.dev/review2-app`，12749，`.dev/review2-home`/`crew-review2`）Edge 浏览器脚本 `review-recheck-r04/r09/r18/r24.mjs` 全部通过。未运行真实付费模型；R24 在完全无法访问 `/state` 的离线重试下仍可能重复创建（无服务端幂等键，后续可加 requestId 去重）；R08 旧绑定一律新建会话属于保守迁移。
- **模型目录热刷新（2026-12-20 用户反馈补充）**：独立隔离 profile 登录 DeepSeek 账号前 `/models` 可为空；登录后 Host `/models` 实时读取 `ctx.modelController.catalog()` 会返回 `deepseek-account` 的账号默认模型（当前安装内置 `deepseek-flash`=DeepSeek-V4.1-Flash 与 `deepseek-v4-pro`=DeepSeek-V4-Pro），但旧客户端只在 Crew 首次挂载时取一次 `/models`，导致已打开的 Crew/员工编辑抽屉停留在“目录为空/没有选项”。现 `CrewBootstrap` 保留初始拉取，在 Host 面板可见期间每 **3s** 轮询 `/models`（页面隐藏时跳过），`window.focus` / `document.visibilitychange` 立即刷新；员工库右上角新增「刷新模型」、编辑抽屉模型绑定旁「刷新模型目录」可立即强制刷新并 toast 确认。刷新调用 `applyLiveCatalog` 并更新 `capabilities.liveCatalog/source` 触发重渲染，不重置 Crew 状态、不关闭抽屉、不丢草稿。新员工抽屉在目录为空时打开、随后登录拿到模型 → 自动选中首个可用账号模型（provider/model 默认 DeepSeek Account / DeepSeek-V4.1-Flash），选项立即出现；已有员工/已保存的未绑定员工不会被目录刷新自动改绑。空目录引导明确提示“请登录 DeepSeek 账号或配置 DSH 模型供应商；登录后账号默认模型会自动出现，也可点刷新模型目录”。浏览器回归 `review-model-refresh.mjs`：模拟目录空→登录后目录出现（不刷新页面/不重开面板）→ provider 选项 DeepSeek Account、模型选项 DeepSeek-V4.1-Flash/DeepSeek-V4-Pro 自动出现，员工库草稿/输入保留；手动刷新按钮 toast「模型目录已刷新」；种子员工绑定恢复可用。

## 11. 左侧工作区群聊入口（历史第一版；现行以 §11.1 / §11.2 为准）

> 历史记录：本节保留 2026-12-20 第一版实现（「项目群聊」标题、chat 图标 +「群聊」徽标 + 品牌色侧条、插件内左侧群聊列表、手填路径/设置内成员管理等）。上述文案/视觉/管理入口已被 §11.1（团队项目原生 folder/users 图标、12px 缩进、折叠与菜单、目录选择器）和 §11.2（Ravendell 风格成员栏与消息 UI、DSH 登录头像、成员栏添加/移出成员、移除设置内成员管理）取代；现行契约以 §11.1、§11.2、§13 与源码为准。本节仅用于理解演进，不再作为实现或验收依据。

- **目标**：在 DSH 主界面左侧「工作区」区域里，既有工作区（文件夹路径）→ 普通对话的结构旁边，直接列出 Crew 的项目与群聊；每个项目等效于一个工作区节点，群聊以聊天气泡图标 + 右侧「群聊」徽标 + 激活时品牌色左侧条与普通对话区分。点击群聊直接打开 Crew 主面板并选中对应房间。
- **DSH 扩展点说明**：当前安装版本 `sidebar.workspaces` 是已由 `dsh-client-ui-workspace` 占用的 `single` slot（替换会遮蔽原生工作区 UI），其子 slot 只覆盖 Session 行的装饰/hover/菜单，没有可插入任意工作区/群聊行的公共 slot。因此本轮由 `src/client/sidebar.js`（客户端 bundle 中新增，`scripts/build-client.mjs` 与 `tests/bundle.test.mjs` 已登记）在原生侧栏的稳定挂载点注入一个独立 `div.crew-ws-section[data-crew-sidebar="rooms"]`：
  - 挂载位置：`[data-slot="sidebar.workspaces"]` → `[data-sidebar-list-area]` 首部；只增删自己的节点，不读取/改写 DSH 的工作区/Session DOM。DSH 侧栏重绘后由 700ms 的轻量 `syncMount` 自动重挂；`ResizeObserver` 在侧栏宽度变化时立即响应；`ctx.effect` 注册卸载清理（定时器、ResizeObserver、layout 订阅、input/click/focus 监听、样式与节点）。
  - 数据：每 2.5s（页面可见时）以及窗口 focus / 点击后刷新调用 Host `/dsh-crew/api/state` + `/dsh-crew/api/projects`（复用 `hostGetStateDetailed`/`hostGetProjects`）；以 `/projects` 的权威项目顺序与项目名分组，优先按项目 `rooms`/`projectId`/`workspacePath` 匹配 state 房间；已不在 `/projects` 的遗留房间仍按 projectId/workspacePath 归组显示，不丢失入口。仅当有群聊且 Host 可用、侧栏宽度 ≥180、DSH 搜索框为空时显示。
  - 视觉：项目行 `folder` SVG + 项目名；房间行 `chat` SVG + 房间名 + 右侧 pill「群聊」；激活房间加 `active`（品牌色左侧条、加粗、aria-current=page）；全部颜色来自已有 DSH 主题 token 白名单。文本用 `textContent`，不把 Host 返回的项目/房间名当 HTML 注入。
  - 点击导航：`selectCrewPanelFromSidebar(ctx)` 调 `ctx.layout.selectPanel('crew')`（客户端 `module.exports.inject` 现为 `['slots','layout']`；若 layout 不可用退回点击 `aria-label="Crew"` 原生侧栏按钮），再 `requestCrewOpenRoom(roomId)` 设置 `crewPendingRoomOpen` 并派发 `crew-open-room` 事件。`App` 内 effect 监听事件（并消费首次挂载前的待打开请求）：Host 模式发 `room.select` 命令，由域状态设置 `activeRoomId` 与 `activeView:'rooms'`；demo 模式直接本地切换。仅当 `ctx.layout.panelInfo.activePanelId==='crew'` 时高亮对应群聊；点击普通 DSH 会话后面板回到 conversation，原生侧栏高亮恢复，Crew 群聊行自动取消高亮。
  - 搜索/折叠：检测 `[data-sidebar-workspace-header] input` 有内容时隐藏本区块（不干扰 DSH 原生搜索结果）；清空后恢复；侧栏折叠成 rail 后容器宽度 <180，本区块隐藏，展开后自动恢复。
- **验证**：`npm run build` 通过；当时 `npm test` **90/90** 通过（bundle 测试登记了新文件与新 inject 列表；历史基线，现行 102/102 见 §5/§13）。隔离真实预览浏览器脚本 `.dev/test-tools/review-sidebar-rooms.mjs` 全部通过：
  - 初始左栏原生「工作区 / 默认工作区 / 新会话」保留；独立项目/群聊区域不干扰原生导航、搜索隐藏/恢复、rail 折叠/展开与新建房间自动刷新；pageerror 0。
- **限制/后续**：本轮采用侧栏挂载点注入而非公共 slot，依赖 DSH 的 `data-slot="sidebar.workspaces"`、`data-sidebar-list-area`、`data-sidebar-workspace-header` 等稳定数据属性；DSH 升级若改这些属性需同步更新 `sidebar.js`。Crew 项目群聊作为独立「项目群聊」分区显示在原生工作区树上方，未合并进 DSH 自己的 workspace 节点（两套注册表不同）；暂不支持在左栏拖拽/重命名/归档群聊（仍在 Crew 主面板）。若未来 DSH 暴露原生 workspace row slot，应迁移到 slot 注册。

### 11.1 团队项目交互升级（2026-12-20，用户反馈）

- 「项目群聊」更名为「团队项目」。使用 DSH 原生图标 sprite：项目行 `#dsw-icon-folder-open-regular` / 折叠时 `#dsw-icon-folder-close-regular`（颜色 `--dsw-alias-state-business-primary` 蓝色，与原生工作区文件夹一致）；群聊行 `#dsw-icon-users-outline-regular`（颜色 `--dsw-alias-state-success-primary` 绿色）；悬停/聚焦项目行时 folder 隐藏、`#dsw-icon-triangle-right-fill-regular` 箭头出现并随展开旋转 90°，与原生 ProjectRow hover swap 一致；行高 32px、字体 14px、圆角 12px、悬停/选中背景 `--dsw-alias-interactive-bg-hover` 均对齐原生。项目文本 x=42（与原生一致），群聊行 padding-left=21px（9+12）→ 群聊文本 x=54，相对项目缩进 12px（与原生 workspace tree `--dsh-workspace-indent: depth * 12px` 一致）。
- 展开/收起：点击项目行切换 expanded；折叠时显示 folder-close 图标并隐藏其群聊行；折叠集合保存在浏览器 `localStorage['dsh-crew-sidebar-collapsed-projects']`（默认全部展开）。正在重命名时暂停侧栏重绘，避免输入框失焦/丢字。
- 操作按钮：项目行悬停/聚焦或菜单打开时显示原生风格图标按钮——`ellipsis-outline-regular`（菜单）与 `new-chat-outline-regular`（在该项目新建群聊），按钮 aria-label 形如 `团队项目“X”的操作` / `在“X”中新建群聊`。菜单（role=menu）四项：
  - **重命名**：行内输入框，Enter 提交 / Esc 取消；调 Host `project.rename`（`domain.projectRename` → `state.projects` 注册表；若项目此前只由房间隐式派生，则按房间 projectId 建档后改名；空名 `project_name_required`，未登记/未绑定路径 403 `workspace_not_bound`）；成功后刷新并向 Crew 发 toast。`HostProjectsView`/`/projects` 同步显示新名字。
  - **在文件夹显示**：Host `project.reveal` → coordinator `revealProject` 先经 `boundWorkspace` 校验已登记/绑定路径，再 `revealFolder` 以单参数调用系统文件管理器（Win `explorer.exe`、mac `open`、Linux `xdg-open`，detached/ignore、不经 shell）；前端 toast「已在文件夹中显示」。单元测试用 fake spawn 校验命令/参数/单参数无注入；未登记路径 403 且不启动任何进程；浏览器测试用路由拦截避免实际弹窗，仅断言 Host 收到的 path。
  - **项目资料库**：`selectCrewPanelFromSidebar` 打开 Crew 主面板并派发 `crew-open-project`（含 workspacePath）；App 切换到 `projects` 视图（Host `view.set`），将 `projectFocus{path,seq}` 传给 `HostProjectsView`，effect 调 `selectProject(focusPath)` 选中该项目的 .project 资料库/初始化页。
  - **删除项目工作区**（2026-12-24）：侧栏项目菜单与「项目」页左侧项目工作区列表每行的垃圾桶按钮（aria-label `删除项目工作区「X」`）均可删除。Host 命令 `project.remove` → `domain.projectRemove` 只从 `state.projects` 移除登记，**绝不删除/修改磁盘目录与 `.project` 文件**；仍被群聊绑定的工作区返回 409 `project_in_use`（消息列出绑定群聊），未知路径 404 `project_not_found`。侧栏/项目页在有绑定群聊时会先行提示且不发请求；无绑定群聊时二次确认后删除，并刷新项目列表与选中项（删除当前选中项目时选中下一个，否则清空）。项目页列表项改为 `div.crew-project-item` 包裹选择按钮与删除图标按钮，避免 button 嵌套。
- 「+」新建群聊：派发 `crew-new-room` → App 切到 rooms 视图并设置 `composeRequest{path,seq}` → `RoomsView` 打开 `NewRoomModal` 并传入 `initialProjectPath`，项目下拉预选该团队项目（可继续选成员/填写名称创建）。`crew-notify` 事件让侧栏操作在 Crew 打开时复用既有 toast。
- 回归：当时 `npm test` 94/94（本轮新增 project.remove 域/接口测试与项目页删除按钮渲染测试，全量 183+ 通过）；浏览器脚本 `.dev/test-tools/review-team-projects.mjs` 通过：结构/样式（图标 sprite、颜色区分、缩进 12px、x=42→54、无 badge）、悬停 folder→chevron 与按钮出现、折叠/展开、重命名落库、项目资料库定位、在文件夹显示命令 path、新建群聊预选项目、原生会话切换、搜索隐藏恢复、新建房间自动出现、rail 隐藏恢复；pageerror 0。截图 `.dev/screenshots/team-projects-1-expanded.png` / `-2-collapsed.png` / `-3-renamed.png` / `-4-library.png`。
- 限制：图标 sprite 与菜单挂载仍依赖 DSH 侧栏稳定 data 属性/图标 id，DSH 升级若改名需同步；重命名项目只改 Crew 项目显示名（`state.projects.name`），不重命名磁盘目录也不改 DSH 原生 workspace 名；「在文件夹显示」在无图形文件管理器的环境可能失败并返回 `reveal_failed`；新建群聊「+」创建仍走原 NewRoomModal 校验。

### 11.2 群聊 UI 升级（参考 Ravendell Studio，2026-12-20）

- **视觉参考**：对照 Ravendell Studio 的群聊面板/消息实现 重构群聊表面：成员头像改为左侧 82px 竖排圆形头像栏（Ravendell `agent-avatar-rail` 同款：38px 圆形头像、32px 头像、当前用户蓝环、在线薄荷绿小圆点、回复中薰衣草呼吸环、底部虚线圆形「+」添加成员按钮）；移除插件内旧左侧群聊列表（群聊切换已由 DSH 左侧「团队项目」承担）。
- **消息样式**：改为 Ravendell 风格的行内头像+姓名+角色+时间头部（24px 头像，用户侧 row-reverse 右对齐），去掉左右不对称气泡尾；气泡最小宽度 `min(380px,100%)`、12px 圆角、13px 字号/1.7 行高、11px×14px 内边距；员工气泡为柔和马卡蓝 9% 底色、用户气泡为马卡桃 16% 底色；系统事件/状态行/演示标签改为低饱和胶囊与圆角提示。发送区为圆角输入卡 + 马卡蓝焦点环、马卡蓝发送按钮、按员工分配的柔和马卡色 @ 提及胶囊。
- **马卡龙色系图标**：`.crew-root` 新增 `--crew-macaron-blue #93bbf7 / mint #8fe0c2 / lavender #bcaaf5 / peach #ffbf99 / pink #ffa8c8 / lemon #ffe08a`；顶部 tabs 四个图标分别用蓝/薄荷/桃/薰衣草，右面板任务卡/设置图标桃/薰衣草，@ 提及胶囊按员工轮换六色，成员在线点薄荷绿、添加按钮/当前用户环蓝色、状态行薰衣草、事件/危险事件蓝/薄荷/粉，保持浅色不刺眼（未新增任何 `--dsw-alias-*` token）。
- **DSH 登录用户头像**：客户端 `inject` 增加 `accountUi`；`getDshAccountSnapshot()` 读取官方 `accountUi.getSnapshot()`，App 每 0.5s + focus 同步 `{avatar.url(status ready), details.profile.value.name}` 到 `DSH_USER_PROFILE`；`Avatar({you:true})` 在对话消息、左侧成员栏、任务卡负责人等多处统一渲染 DSH 已登录头像（`referrerPolicy=no-referrer`）与名称，未登录/头像未就绪时回退「你/姓名首字」。实测预览中聊天消息与成员栏均显示当前 DSH 登录账号的头像与昵称（未登录/加载中时回退「你/姓名首字」）。
- **成员管理迁移**：群聊右侧面板移除「成员」Tab；「设置」Tab 移除「成员与职责」的邀请下拉、添加按钮、逐人职责输入与移除按钮（以及相应 draft.members/addId/inviteCandidates/setRole 逻辑），只保留群名/主题/显示档位/自动接棒/等待超时/权限预设/项目绑定/群规。左侧成员栏底部「+」打开 `AddMembersModal`（搜索姓名或岗位、员工头像/岗位/模型可用性、逐个添加后保持弹窗可继续添加、完成关闭）；添加经 `room.update` 写 `members` 并落系统事件；成员头像 hover 右上角出现 × 可移出（至少保留 1 人）。无房间时主区提示从左侧「团队项目」选择或点 + 新建项目。
- **回归**：`npm run build`；当时 `npm test` 94/94（现行 102/102）。浏览器 `.dev/test-tools/review-group-chat.mjs` 通过：旧 `.crew-roomlist` 不存在、成员栏宽 82px/4 个头像 38px 圆形/底部 38px 虚线「+」、当前用户与消息头像均为 DSH 登录头像且 sender 为账号名、马卡蓝/薄荷/桃/薰衣草图标色区分、气泡 12px 圆角 11/14 内边距+员工/用户不同浅色底、右侧 Tab 仅任务卡/设置且设置无成员管理、在《示例项目 B》房间通过「+」搜索并添加优菈→落库/成员栏出现/toast、移出恢复原成员；pageerror 0。截图 `.dev/screenshots/group-chat-ravendell-1.png`、`group-chat-members-modal.png`。
- **发布状态（更新于 §13）**：原待办中真实模型链路已由用户验证（真实调用 Godot 生成可用 demo）、双 Host 并发验证与文档统一（含 memoryVersion）已完成；用户将复核代码后执行正式安装/回滚验证。当前仍仅用隔离 `.dev` 预览，未安装进日常 profile。

## 12. E8 项目工作区接入与备份加固（2026-12-20，开发阶段完成）

- 详见 `docs/E8-RUNBOOK.md`。新增：`scripts/data-backup.mjs`（backup/list/verify/restore/status；SHA-256 清单目录快照，篡改/缺失/额外文件拒绝；restore 需 --yes，旧数据保留 `dsh-crew.pre-restore-*`）；`scripts/reset-dev-data.mjs`（仅 `.dev` 真实路径，拒绝 junction/外部/root，保留 profiles/凭据/备份）；`src/host/domain.js project.register` + `store.projects` 注册表（旧状态补 `[]`）+ Host `project.register` 路由 + `HostProjectsView` 项目页「添加工作区」；未登记任意路径仍 403。
- 侧栏项目群聊样式按原生工作区对齐（14px/32px 行高/12px 圆角/同缩进/同选中背景），移除文字「群聊」徽标与品牌色侧条，仅用 folder vs chat 图标区分；`review-sidebar-rooms.mjs` 增加 computed-style 对齐断言。
- E8 dogfood 在隔离环境完成：以当前仓库的隔离副本验证了项目工作区登记、`.project` 初始化、新建群聊与真实模型单轮只读问答，并验证了备份/校验脚本；发现的 Windows 路径 basename 问题已修复并有回归测试。测试副本、预览 home 与临时数据属于本地 `.dev`，已清理、不随发布。
- 新增 `tests/e8.test.mjs` 4 项（备份/校验/恢复/篡改/缺失/额外/CLI；reset 安全含 junction；project.register 领域+Host+旧状态+未登记拒绝），当时 `npm test` **94/94**（现行 102/102 见 §5/§13）。
- 发布前状态（更新于 §13）：日常安装未做，等用户复核代码后执行正式安装与回滚验证；用户已确认群聊真实调用 Godot 生成可用 demo；双 Host 并发写 state.json 验证、DEVELOPMENT 历史口径整理、E7 示例补 memoryVersion 已完成（用户复核待进行）。
- **目录选择器（2026-12-20 用户反馈）**：「团队项目」标题右侧新增原生风格图标按钮（`dsw-icon-project-add-outline-regular`，`data-crew-add-project`，aria-label「新建团队项目（选择工作区目录）」），点击调用 DSH 官方目录选择 `ctx.uiWorkspace.pickDirectory()`（桌面/本地为原生文件夹选择器，远程/无头为应用内目录浏览器），选中后通过 `project.register` 登记项目并打开 Crew「项目」视图定位新项目；取消为 no-op；已有路径合并并打开已有项目；失败 toast 提示。客户端 `module.exports.inject` 现为 `['slots','layout','uiWorkspace']`。项目页「添加工作区」也改为同一个目录选择器（移除手填绝对路径输入框），成功后选中新项目并 toast；无效/不存在目录显示明确错误。自动化/无头浏览器测试通过仅测试用的 `window.__crewPickDirectoryForTest` 注入返回值（生产不设置；Host 仍用 `resolveWorkspace` 校验真实目录）。回归 `.dev/test-tools/review-team-picker.mjs`：标题按钮位置/原生图标、侧栏 + 选择目录建档并自动打开资料库、取消 no-op、项目页选择目录添加（无手填输入框）、项目页取消 no-op、无效目录显示「项目工作区不存在」且不新增；pageerror 0（仅模拟无效目录 404 resource 错误过滤）。

## 13. 发布前收口：跨进程 state 并发、用户验证记录与文档统一（2026-12-20）

- **真实模型链路（原待办 1，已由用户验证）**：用户已在真实预览中验证群聊真实调用 Godot 并生成了可用 demo；这取代此前「仅完成 1 轮只读问答」的阶段性记录。测试脚本/自动化仍不消耗真实模型额度；用户复核见下条。
- **代码复核（待办 2）**：用户表示稍后会复核代码；在此之前由用户完成（本文件不把独立复核标为已做）。
- **两个独立 Host 并发写同一个 `state.json`（原待办 3，已完成）**：
  - **修复前复现**：`tests/concurrency.test.mjs` 第一项用两个独立 Node 进程各写 12 条 `message.system.add`；旧实现只有进程内 Promise 队列，实测在 Windows 上并发 rename 触发 `EPERM: operation not permitted, rename ...state.json.tmp-... -> ...state.json`（证据 `.dev/concurrency-prefix-failure.txt`），且即使换平台也会因各自基于旧内存状态覆盖而丢更新。
  - **补强实现（`src/host/store.js`，2026-12-20 夜间按代码审查 P1 修正）**：`withStateFileLock` / `acquireStateFileLock` 使用 OS 临时目录 `dsh-crew-state-locks/<sha256(规范路径)>.lock.json` 原子 `open('wx')` 锁文件，owner JSON 记录 pid + 随机 token + createdAt；**完全不按时间过期/回收锁**，慢写入或进程暂停超过原 TTL 15s 仍由原持有者拥有，等待超过 20s 返回 409 `state_locked`（含 PID/锁路径诊断，命令不执行、状态不改）；崩溃遗留锁需人工确认 PID 已退出后删除该文件。释放前校验 token 一致才 unlink，旧持有者绝不能删新持有者的锁。同进程多实例再加模块级 FIFO 队列；`#init`（含首次 seed/损坏恢复）/`state.reset`/每条命令持锁；命令锁内先读取最新已提交磁盘状态，再 apply → temp 写入 → rename → 发布内存；`snapshot()` 用文件指纹稳定读同步 `rev/state`（相同指纹走内存快路径，避免 Windows 上读文件与原子 rename 冲突）；Windows 上 rename/read 对瞬时 EPERM/EACCES/EBUSY 做有限退避重试，写失败清理 temp 且不发布内存。第一版曾采用“15s TTL 回收 + mkdir 目录锁”，复审指出慢持有者超过 15s 会被抢占后已整体替换，不再保留任何按 mtime/耗时转移所有权的路径。
  - **验证结果（2026-12-20 夜间复审后更新）**：`node --test tests/concurrency.test.mjs` **4/4 通过**：① 两个独立 OS 进程（CrewStore）各 12 条命令 → final rev = startRev+24，24 条消息全保留、24 个 rev 全唯一、message id 无重复；② 两个独立 HTTP Host 进程（各自 createApiHandler + 监听端口）各 8 条并发 POST `/dsh-crew/api/command` → 16 个请求全部 200、rev 从 1 到 17 共 16 个唯一增量、原实例 snapshot 刷新后含全部 H1-1..H2-8；③ 慢写入回归：持有者持锁 15.8s（超过旧 15s TTL）期间等待者绝不进入，等待者完成时间晚于持有者释放时间、两者提交均保留、rev 精确 +2；④ token 释放回归：旧持有者释放不会删除已换成 newer-holder-token 的锁文件，合法释放会清理自己的锁。`node --test tests/e8.test.mjs` **7/7 通过**（新增 3 条备份回归）；`npm run build` 通过；`npm test` **102/102 通过**（约 19s；HITL 轮询助手上限放宽到 3s/8s 以消除并行测试负载下的假超时，不改变断言）。
  - **明确保证与边界**：CrewStore 的 state.json 变更在独立进程间**线性化、不丢更新、不交错损坏**；同一数据目录建议只有一个正在执行员工轮次的 Host（Agent 轮次/HITL/Session 编排是进程内状态，两个 Host 同时发起模型轮次不在本保证范围；后台空闲 Host 只做读写命令/轮询安全）；锁只约束经过 CrewStore 的写入，不阻止外部手工编辑/恢复覆盖正在运行的 Host，恢复备份前仍须停止目标实例。
- **文档统一（原待办 4，已完成）**：
  - 本文件：顶部增加现行口径说明；§1 更新当前预览约定；§3.2 更新跨进程持久化契约；§5 当前测试基线更新为 102/102；§6 E7 重点补 `memoryVersion`；§7 修正模型/权限目录热刷新现状；§10–§12 历史测试数字/旧限制标注为历史基线，§11 第一版设计明确标注已被 §11.1/§11.2 取代；§12 更新发布前状态。
  - [E7-IMPORT-EXPORT.md](E7-IMPORT-EXPORT.md)：§3.1 单员工包示例加入 `"memoryVersion": 3`，说明其为记忆乐观并发版本；§3.2 字段表新增 `memoryVersion` 行（导出保留、导入合法非负整数保留/缺失非法回退 0、`expectedMemoryVersion` 校验、实际记忆变化 +1、岗位编辑不变）；库包说明同步。
- **正式安装（待办 5，未做，等待用户）**：当前仍未修改日常 `desktop` profile；用户复核代码后执行正式安装与备份/禁用/卸载回滚验证。建议先 `npm run backup -- backup --home <desktop-profile-home> --label before-first-install`，再安装并验证；安装/回滚属于单独授权动作。
### 13.1 代码审查复审修复（2026-12-20 夜间，P1/P1/P2）

- **P1 `store.js` 锁不能在持有者仍工作时回收**：初版跨进程锁用目录 mtime 15s 过期回收，若写入慢/进程暂停超 15s 会被他人抢占，原持有者恢复后仍可能提交或删除新锁。已彻底移除 TTL 回收路径，改为原子 `open('wx')` 锁文件 + 唯一 token 所有权、释放前校验 token、只有等待/超时（20s→409 `state_locked`，不修改状态）而无时间到期；崩溃遗留锁需确认 PID 退出后手动清理。新增慢写入回归（持有 15.8s，等待者只能在释放后进入，两者写入都保留且 rev+2）与 token 释放回归；原有双进程/双 HTTP Host 并发回归继续通过。
- **P1 `scripts/data-backup.mjs` 并发备份误删他人目录**：初版临时目录 `${target}.tmp-${process.pid}` 在同一进程同一秒并发备份时撞名，`mkdir EEXIST` 后 catch 无条件 `rm` 会删除另一调用正在写的目录。改为 `mkdtemp(join(backupsParent, baseName + '.tmp-'))` 原子生成唯一临时目录，仅当 `temp` 确为本次 mkdtemp 成功创建的目录才在 catch 清理；rename 发布成功后立即 `temp=null`。发布目标保持不覆盖：同秒同名并发时 rename 遇到已存在目标会以 `-2`, `-3`… 重试，三个并发同名备份全部成功且 `verifyBackup` 通过、无 `.tmp-` 残留。另加失败清理回归：预置旧命名规则 decoy 目录，含 junction 的源使备份失败后所有 decoy 保留且未遗留新临时目录。
- **P2 `scripts/data-backup.mjs` `--out` 指向源目录内部**：创建输出目录前先用 `resolvePhysicalPath`（对最深存在祖先 realpath 后拼接未存在尾段）计算物理路径并与 `sourceReal` 比较（Windows 忽略大小写，按路径分隔符判断相同/后代），源目录本身、其后代及经 junction 别名的后代一律以 `backup_output_inside_source` 拒绝，且拒绝发生在任何 `mkdir` 之前；创建后再次 realpath 校验兜底。回归覆盖 `--out=data`、`data/nested`、junction 别名后代均不创建目录，默认 sibling 备份正常。
- **文档/状态同步**：`tests/concurrency.test.mjs` 4 项、`tests/e8.test.mjs` 7 项；全量 `npm test` **102/102**。本次复审只修复上述 P1/P2 及相应回归/文档，未做正式安装（仍待用户复核后执行）。

## 14. 侧栏群聊一次性请求与 README 只读入口（2026-12-25）

- **侧栏点击群聊误弹「新建群聊」**：两处一次性请求状态未消费导致重放：
  - `sidebar.js` 的模块级 `crewPendingNewRoom` / `crewPendingRoomOpen` / `crewPendingProjectOpen` 在事件已即时投递后未清空；Crew 面板重新挂载时 `App` effect 再次消费旧 pending，点击侧栏群聊触发 `selectCrewPanelFromSidebar` 挂载后弹出了旧的 NewRoomModal。现 `index.js` 的 `onOpenRoom` / `onOpenProject` / `onNewRoom` 在收到 live 事件时清掉对应 pending（未挂载时仍保留给 mount 消费）。
  - `App` 的 `composeRequest` 打开新建群聊后从未清空；`RoomsView` 每次重新挂载（点击侧栏群聊会切回 rooms 视图）effect 看到旧 `composeRequest.seq` 都会再次 `setNewRoomOpen(true)`。现 `RoomsView` 接收 `onComposeConsumed`，打开后 App 立即 `setComposeRequest(null)`；同一请求只生效一次。
- **可视化项目视图的 README 入口**：问题列表 / 方案拓扑 / 任务看板的顶部说明行改为 `.crew-view-hint-row`，最右侧新增 `README` 按钮（`aria-label` 含 `README.md（只读）`）。点击从 Host `GET /project/file?file=README.md` 读取当前工作区 `.project/README.md`，在 `项目规则 · README.md` 弹窗中只读展示；footer 只有「只读 · 规则说明」与「关闭」，没有编辑/保存入口；切换或删除工作区、关闭弹窗时清理查看状态，加载失败显示错误。文档分类的文件视图里 README.md 也设为只读（无编辑/保存按钮，显示「规则说明 · 只读」chip）；Host 侧 `ProjectKnowledge.writeFile` 契约未改。
- 回归：`tests/rooms-ui.test.mjs` 新增 `composeRequest` 一次性消费/重挂载不重放测试与 pending 清理断言；`tests/project-view-render.test.mjs` 新增任务看板 README 按钮、只读取数、无编辑/保存按钮与关闭测试；`node scripts/build.mjs` 通过，全量测试通过。

## 15. 项目工作区收起、功能块与项目工作流（2026-12-25）

- **项目页左侧工作区列表可收起**：`HostProjectsView` 新增 `listCollapsed` 状态（localStorage key `dsh-crew-projects-list-collapsed`）。展开时标题行有「收起项目工作区列表」icon 按钮（`aria-label`），收起后 `.crew-project-list.collapsed` 宽 46px 窄轨道，只保留「展开项目工作区列表」、添加工作区和数量提示；详情区不受影响。测试覆盖收起/展开、项目行隐藏与恢复。
- **功能块（feature）格式**：`project-format.js` 新增 `FEATURE_STATUS_LABELS`、`normalizeFeatureStatus`（planned 规划中 / building 实现中 / done 已实现 / dropped 已放弃）、`normalizeFeatureVersion`（去除前导 v，默认 1）、`isFeatureArchived`、`parseMarkdownSections`、`featureBodyText`、`featureSummaryFromBody`。`project.js` 的 scan 为 features 解析：`version`、`modules`（兼容 `module`/`tags`，多模块数组）、`summary`（缺省取正文首段）、`files`（兼容 `paths`）、`related`、`supersedes`、`supersededBy`、`archived`、`body`、`sections`（按 `##` 分节）以及 `description` / `implementation` / `relatedContent` / `notes` 四个标准节（兼容旧纯文本正文与 fixture 文件：无标准节时 `description` 回退为去掉 H1 的正文、`sections=[]`）。archived 旧版本仍保留在文件系统与 `overview.files` 中用于审计和读取，但 `counts.features`、摘要「功能」段与功能页默认列表均排除；功能页提供「显示归档旧版本 (N)」开关。
- **功能块 Host 写入**：新增 `ProjectKnowledge.saveFeature` 与命令 `project.saveFeature`；标准节名为 `## 功能描述`、`## 实现方法`、`## 关联内容`、`## 处理说明`，更新时未触及正文节则保留原 body（只替换 H1 标题），保留已存在的非标准节。新版本传 `supersedes`（旧 id/文件）会先校验引用（未知 `feature_supersedes_not_found` 400、自引用 `feature_supersedes_self` 400），写入新版本后给旧版本 frontmatter 写 `archived: true`、`archivedAt`、`supersededBy`；新版本 frontmatter 记录 `supersedes`。新建默认 `status: done`；新建与更新都写 `version/modules/summary/files/related`，空 related/supersedes 用 null 移除旧字段（无 frontmatter 的新文件不写空字段）。`updateStatus` 对 features 也经 `normalizeFeatureStatus` 校验。
- **功能页 UI**：`features` 改为结构化视图（不再走文件树）；`renderFeatureCard` 显示 id/标题/状态/版本/模块 tag/摘要/旧版本位置（`取代旧版本：F-001（.project/features/…）`）/涉及文件/关联条目/正文分节/来源文件/编辑按钮；已归档卡片显示「已归档」「已被 F-002 取代（归档）」且无编辑。`renderFeatureBlocks` 基于全部 feature 的 modules 并集生成模块筛选 chip（全部 / #模块 计数），支持多模块命中任一标签；归档开关仅在存在归档版本时出现。`openModal('features'|'featureEdit')` 提供版本、状态、取代旧版本下拉、模块 tag、摘要、涉及文件、关联条目、功能描述、实现方法、关联内容、处理说明字段；提交走 `project.saveFeature`。`categoryCounts.features` 仅计非归档功能。
- **AI 工具与工作流**：新增 `crew_save_feature`（走 `requireApproval`，校验/写入/归档由 `saveFeature` 完成），并加入系统提示词工具清单；`#buildPrompt` 增加工作流提醒。`DEFAULT_PROJECT_README` 更新：features 目录说明、规则 8.1 功能块格式、8.2 一般工作流（docs 为手写资料 → 对话需求 → 方案/任务 → 送审与 review issue → 任务问题全部关闭后 done → 方案全部任务 done → 沉淀 feature）、规则 12 补充 docs 默认只读。仓库 `.project/README.md` 已按新默认同步。**决策定位未改动**，等待用户下一步说明。
- **回归**：`tests/feature-block.test.mjs`（功能块字段/分节/summary/旧版本归档/未知与自引用拒绝/更新保留内容/legacy fixture）；`tests/agents.test.mjs` 新增 `crew_save_feature` 审批与两版本归档测试；`tests/project-view-render.test.mjs` 新增功能块卡片、模块筛选、归档开关、编辑预填与工作区列表收起/展开测试。

## 16. 测试区 Code Review 修复与决策规则（2026-12-25）

### 16.1 三个评审问题修复

- **功能计数 dropped 口径不一致（`2026-12-25-test-area-review-feature-count-dropped`）**：`overview.counts.features` 改用 `activeItems('features', f)`（planned / building / done 且未归档），与 SUMMARY 功能段一致；客户端新增 `projectFeatureCurrent(feature)`（排除 archived 与 dropped），功能页默认列表、分类计数、模块筛选计数和提示「已归档或已放弃」使用同一口径，归档开关更名为「显示归档/已放弃 (N)」。测试新增 dropped 功能：`counts.features=1`、SUMMARY 功能（1）不含 dropped、文件索引仍保留用于审计；UI 默认隐藏 dropped，打开开关后显示并带「已放弃」状态。
- **saveFeature 多文件归档非原子（`2026-12-25-test-area-review-save-feature-non-atomic`）**：`saveFeature` 改为事务式提交：记录已覆盖/新建文件，逐个写入新版本与 `supersedes` 归档目标，任一步骤或最终 `SUMMARY` 同步失败时按逆序回滚（恢复旧文件正文、删除新建文件），并尽力重新同步 SUMMARY；`#writeAtomic` 使用 `fs/promises` 默认对象（测试可注入 rename 故障），rename 失败清理临时文件。`tests/feature-block.test.mjs` 新增故障注入测试：第二个归档目标 rename 失败后，新功能文件不存在、已归档目标恢复原文、SUMMARY 恢复旧内容，故障解除后同请求可成功并归档两个旧版本。
- **pending handoff marker 重放竞态（`2026-12-25-test-area-review-pending-marker-replay`）**：`index.js` 新增 `clearPendingSidebarRequests()`，任意一个 live `crew-open-room` / `crew-open-project` / `crew-new-room` 事件被处理后无条件清空三个 marker；mount 时先捕获三个 pending 值再统一清理，再逐个消费，避免跨类型旧 marker 残留。`tests/support/mini-react.mjs` 补齐 `dispatchEvent` / `setInterval` / `clearInterval` 以支持真实 App 生命周期的回归；`tests/rooms-ui.test.mjs` 新增运行时测试：旧 room/project/new-room 三个 marker 挂起 → 收到新的 live room 事件 → 三个 marker 全清 → 重新挂载 App 不再弹出旧新建群聊对话框。

### 16.2 决策规则（全局/功能范围 + 执行力度 + 用户手动管理）

- **格式与解析**：`project-format.js` 新增 `DECISION_LEVELS`（`strict` 严格执行 / `standard` 规范 / `advisory` 建议）、`DECISION_SCOPES`（`global` 全局 / `feature` 特定功能）、`normalizeDecisionLevel` / `normalizeDecisionScope` / `normalizeDecisionStatus`（支持中文别名）；决策 frontmatter：`id/title/status/date/level/scope/feature/updatedAt`。扫描 decisions 时解析 `level/scope/feature/body/content/date`；旧决策无 level/scope 时回退为「规范 / 全局」。摘要的已定决策行包含执行力度、功能范围。
- **Host 写入/修改/删除**：`appendDecision` 接受 `level/scope/feature`，校验非法力度、缺失功能（`decision_feature_required`）、未知功能（`decision_feature_not_found`）；旧 `supersedes` 兼容保留用于内部/旧测试。新增 `updateDecision`（人工编辑标题、正文、执行力度、适用范围/关联功能，保留 id/file/status/date，写 `updatedAt`）与 `deleteDecision`（删除文件并同步摘要）；命令 `project.updateDecision` / `project.deleteDecision` 只供手动界面调用。`writeFile` 不再拒绝决策手动改正文（原 `decision_append_only` 移除），通用 `deleteItem` 仍拒绝 decisions。
- **AI 权限**：`crew_append_decision` 只能新增，新增 `level/scope/feature` 参数并移除 `supersedes`（不能借新规则改旧决策）；新增 `crew_update_decision`（必填 `id` + `reason` 用户明确授权说明，仅可按需修改 title/body/level/scope/feature，走 `requireApproval`，审批拒绝则不改），只允许在用户明确要求修改某条决策时使用；AI 没有删除决策的工具。`crew_update_project_status` 的 kind 枚举移除 decisions，execute 对 decisions 直接拒绝；`crew_delete_project_item` 仍只允许 issues/plans/tasks。系统提示词新增「项目生效决策」块：列出 accepted 决策的执行力度、全局/功能范围与正文（最多 12 条 / 每条 800 字），并说明严格执行/规范/建议的含义与「可新增、不能删除、不能主动修改、明确授权并审批后才可修改」；同时把上一轮写死在提示词里的一般工作流移除，改由项目生效决策注入（`crew_save_feature` 描述也改为遵循生效决策）。`docs/README` 默认规则 8.2/11/16 更新；`.project/README.md` 同步；仓库 `.project/decisions/` 记录 D-001「项目开发一般工作流」与 D-002「任务只写开发内容」（均 accepted / standard / global）。
- **UI 决策页**：`decisions` 改为结构化视图（不再文件树）：长条信息块列表（标题、id、执行力度徽标、全局/功能范围、状态、日期、规则正文、来源文件），用户可「编辑」（标题/执行力度/适用范围/关联功能/规则内容）与「删除」，右上角「新建决策」弹窗同样字段；功能级决策通过功能块 id 关联，列表显示 `针对功能：F-00x · 标题`。卡片提示明确「用户可手动修改或删除；AI 可新增、不能删除、不能主动修改，修改需用户明确授权」。旧决策页/文案中「只追加」描述已更新为规则语义。
- **回归**：新增 `tests/decision-rules.test.mjs`（字段/别名/校验/手动编辑/删除/旧 fixture 回退）；`tests/agents.test.mjs` 新增决策注入提示词、AI 只能通过审批后修改（`reason` + `requireApproval`，拒绝则不改）、不能删除及状态工具绕过被拒的测试；`tests/project-view-render.test.mjs` 新增决策信息块列表、级别/范围徽标、编辑预填提交、删除命令与新建弹窗测试；`tests/rooms-ui.test.mjs` 新增加 handoff 运行时回归；`tests/feature-block.test.mjs` 新增事务回滚/ dropped 用例。
- 全量回归：`node scripts/build.mjs` 通过，`npm test` **201/201 通过**。

## 17. 复核修复：Windows junction 安全边界（2026-12-25）

- **问题**：测试区复核提出 `2026-12-25-test-area-rereview-symlink-safety`：在部分 Node/Windows 环境下仅依靠 `lstat().isSymbolicLink()` 会把目录联接（junction）当普通目录，导致 `resetDevData` 遍历/删除外部目录、`backupData` 备份外部内容；需要可靠识别并补充真实 junction 正负控。
- **共享探测**：新增 `scripts/fs-safety.mjs` 的 `isLinkOrJunction(abs)`：`lstat().isSymbolicLink()` → `readlink(abs)` 成功即视作重解析点 → 上层目录再做 `realpath(abs)` 与规范期望路径（大小写归一）比较；`lstat` 之外的 `readlink` 异常按 fail-closed 处理。`pathKey` 也统一在共享模块。
- **reset/backup 接入**：
  - `reset-dev-data.mjs` 对 `.dev`、隔离 home、每个待删条目的判断改为三信号：符号链接/`isLinkOrJunction`、目录 `realpath` 与 `join(realHome, name)` 不一致 → 归入 `skipped: symlink_or_special`，绝不删除；真实目录/文件仍正常处理（正控）。
  - `data-backup.mjs` 的 `assertRealDir`、`walkRegularFiles`、`verifyBackup` 条目检查、`restoreBackup` 现有数据目录检查均接入 `isLinkOrJunction`；目录递归额外比对 `realpath(abs)` 与 `join(dirReal, ent.name)`，发现 junction 直接抛 `backup_source_symlink`；恢复目标实际指向别处抛 `restore_target_invalid`。
- **回归**：`tests/e8.test.mjs` 新增真实 junction 测试（不静默跳过 Windows 分支）：reset 跳过 home 内指向 external sentinel 的 `crew-workspaces` junction、仅删除真实 sibling 目录、dry-run 也跳过；`.dev` 本身为 junction 时拒绝且外部状态不变；backup 源树含 junction 时抛 `backup_source_symlink`、清理自己的 staging、保留外部 sentinel 与无关备份目录；移除 junction 后同一源正常备份并 verify 通过（正控）。fixture 先 `lstatSync`/`readlinkSync` 证明它确实是 junction/reparse point。
- **验证**：`npm test` **202/202 通过**（含新增 junction 测试）；问题 `2026-12-25-test-area-rereview-symlink-safety` 已记录修复轮次并标为 fixed。

## 18. 对话顶部「项目」页签、群聊侧栏 loading 与决策信息块样式（2026-12-25）

- **原生对话「项目」页签**：通过 DSH 公共槽位 `conversation.view` 增加一项（`id: 'dsh-crew.project'`, `order: 50`, `label: () => '项目'`），不改 DSH 源码、不插入原生 DOM；`package.json` 的 `dsh.client.inject` 增加 `@deepseek-ai/dsh-client-ui-conversation`。新增 `src/client/conversation-project.js` 的 `CrewConversationProjectView`，从 `useSessions(selector)` 读取当前 `sessionId` 的 `byId[id].cwd`，再调用现有 `/dsh-crew/api/project`、`/project/file`、`/command` API：
  - 如果当前工作区尚未在 Crew 登记（`workspace_not_bound`），先调用 `project.register` 再读取（原生 DSH 工作区自动接入现有项目知识 API，不改 Host 授权边界）。
  - 没有 `.project`（`overview.initialized: false`）时显示初始化空态和「初始化 .project」按钮；点击调用 `project.init` 后重新读取并显示文档。
  - 已初始化时显示只读「项目文档」一个功能块：`规则说明 · README.md`、`项目摘要 · SUMMARY.md`（去掉工具生成注释标记）以及最多 12 个 `docs/` 文本/ Markdown 文档（`用户文档 · 文件名`）。不是 Crew 项目管理页面；无工作区显示无关联工作区空态、错误显示重试。
  - 组件自带局部 `<style>`（`CREW_CONVERSATION_PROJECT_CSS`，在 `styles.js` 定义并只使用已授权 `--dsw-alias-*` token），因为 Crew 主面板未挂载时其样式表不在 DOM。
- **群聊侧栏 loading**：`sidebar.js` 新增 `crewSidebarBusyRoomIds(activeTurns)`，`refresh()` 从 `/state` 的 `activeTurns` 记录运行/排队中的 `roomId`；`renderCrewSidebarPanel` 给对应群聊行加 `data-crew-room-busy`、`aria-label` 附加「成员正在思考和执行」并追加圆圈 `span.crew-ws-room-loading`（`border-radius:50%` + `crew-ws-spin` 旋转动画，支持 prefers-reduced-motion）。`sig` 纳入 busy 集合以触发重绘。`App.applyHostResult` 在 Host 状态更新后广播 `crew-state-changed`，侧栏监听并做 `pendingRefresh` 排队刷新（即使 Crew 主面板未挂载，侧栏自身 2.5s 轮询也能更新）；原来 2.5s 轮询和事件均保留。
- **决策信息块**：`.crew-decision-card` 增加 `max-height: 250px; overflow: hidden`；正文在客户端截取 260 字摘要并用 CSS `-webkit-line-clamp:3` 限制，高度由 flex 压缩时正文可缩小、底部操作仍保留。卡片边框改为 `border-l2` 与等级色混合的 1px 边框 + 3px 左强调边；`level-strict` 红色（`state-error-primary`）、`level-standard` 蓝色（`brand-primary`）、`level-advisory` 橙色（`state-warn-primary`），并给卡片加对应淡色背景。每个信息块新增「查看」按钮打开 `decisionDetail` 只读弹窗显示完整规则（编辑仍走 `decisionEdit`，删除仍只在列表手动操作）。
- **回归**：`tests/project-view-render.test.mjs` 新增原生对话项目视图测试（未登记工作区自动 register → 无 .project 显示初始化按钮 → 点击 init → 显示 README/SUMMARY/docs 文档并隐藏 SUMMARY 标记；验证不是项目管理工作区界面）、决策卡片 250px 高度/摘要截断/等级 class/完整详情弹窗测试；`tests/rooms-ui.test.mjs` 新增 `crewSidebarBusyRoomIds` 与 spinner 源码/状态事件断言；`tests/bundle.test.mjs` 更新 client 文件清单与 `conversation.view` 注册/包 inject 断言。
- **验证**：`node scripts/build.mjs` 通过；`npm test` **206/206 通过**（新增 4 项回归）。

## 19. 版本 1.1.7：功能页卡片化与模块 tag 固定配色（2026-12-25）

- **版本**：`package.json` 版本从 `1.1.6` 升到 `1.1.7`；`scripts/build-client.mjs` 注入 `__CREW_APP_VERSION__ = "1.1.7"`，`lib/client.js` 已重建；README 版本徽标同步为 1.1.7。
- **功能卡片**：`renderFeatureCard` 精简为只渲染标题、状态徽标、模块 tag、摘要四类内容；不再在卡片内渲染 id、版本、旧版本位置、涉及文件、关联条目、正文分节、来源文件与编辑按钮。卡片仍保留 `crew-feature-card`、`archived`、`data-feature-id`，活动卡片 `role="button"` 可点击/键盘 Enter/Space 打开 `featureEdit` 完整编辑弹窗（归档卡片不可编辑），模块筛选/「归档或已放弃」开关沿用。页首提示同步改为「卡片显示标题、状态、模块 tag 与摘要；同一模块的 tag 颜色保持一致；点击卡片查看或编辑完整内容」。
- **卡片尺寸与布局**：`.crew-feature-list` 由纵向列表改为响应式网格 `repeat(auto-fill, minmax(min(100%, 320px), 350px))`、间距 12px；`.crew-feature-card` `box-sizing:border-box; width:100%; min-height:200px; padding:16px 18px; border-radius:14px`，约 350×200，标题最多 2 行、摘要最多 4 行，避免撑高/溢出；悬停/键盘焦点高亮，归档卡片虚线弱化。
- **同模块 Tag 同色**：`project-tree.js` 新增 `projectModuleTagTone(moduleName)`：模块名 trim+lower 后 FNV-1a 32 位哈希取模 5，返回 0–4；卡片模块标签带 `tone-0..4`，`styles.js` 分别绑定 `--crew-module-tone`：0 蓝（brand）、1 绿（success）、2 橙（warn）、3 红（error）、4 灰（idle），标签文字/边框/背景都基于该变量，因此同一模块在不同功能、归档/放弃卡片与重渲染中颜色一致，不同模块按稳定哈希分配。仅使用现有已授权主题 token。
- **回归**：`tests/project-view-render.test.mjs` 功能卡片测试更新为只展示四类字段（断言版本/旧版本位置/实现分节/文件路径均不出现在卡片），共享模块 `#布局` 的两张卡片标签 class 一致、归档+放弃展开后 `#项目` 仍同色，点击活动卡片打开预填编辑弹窗；静态断言网格/350px/200px/五档 tone CSS 存在。`tests/bundle.test.mjs` 版本一致性随重新构建通过。
- **验证**：`node scripts/build.mjs` 成功（client bundle 550432 chars），`npm test` **206/206 通过**。

## 20. 对话顶部「项目」页签改为内嵌完整项目知识功能块（2026-12-25）

- **需求纠正**：原生对话「项目」页签之前只读取并渲染 README/SUMMARY/docs 说明文件，不是完整项目知识功能块。现在直接复用项目页同一个 `.crew-panel.crew-project-knowledge` 功能块（含功能/问题/方案/决策/文档/任务分类页签、结构化视图、文件树、新建/编辑/详情/README/同步摘要等全部交互），仍不渲染项目工作区列表、项目信息头和绑定群聊面板。
- **`HostProjectsView` 嵌入模式**：新增 `embeddedPath` prop（`embedded = Boolean(embeddedPath)`）：
  - `initialWorkspace` 使用 `embeddedPath`；跳过项目列表自动选择/删除同步 effect 与 focusPath effect，避免空 `projects` 把选中工作区清空或切走。
  - 原生会话的工作区若尚未登记（首次读取 `/project` 返回 `workspace_not_bound`），嵌入模式读取流程自动调用 `project.register` 后重试 `/project`；不影响普通项目页。
  - 从原普通页面 JSX 抽取 `renderProjectKnowledgePanel(includeEmbeddedInit)` 共享同一个知识块；普通页面保持原位置与行为，嵌入模式返回 `.crew-project-detail > 知识块` + `renderCreateModal()` + `renderReadmeModal()`，不显示项目列表/项目头/绑定群聊；未初始化时知识块头部提供「初始化 .project」按钮，读取中/错误/无工作区有空态与重试。`state` 默认 `{}` 且 `state.rooms` 读取做数组兜底。
- **`CrewConversationProjectView` 重写**：通过 `useSessions(selector)` 取当前会话 `cwd`，以 `key: cwd` 渲染 `<HostProjectsView embeddedPath={cwd} projects={[]} notify={toast} />`，不再调用 `hostGetProject`/`hostReadProjectFile` 自拼文档视图；组件包裹 `.crew-root.crew-conversation-project-root` 并注入同一份 `CSS`（Crew 主面板未挂载时主题变量/知识块样式仍生效），通知用局部 toast 代替 Crew App notify。`styles.js` 增加嵌入根容器高度/滚动覆盖规则与 toast 样式，移除旧的 `CREW_CONVERSATION_PROJECT_CSS` 文档专用样式。
- **回归**：`tests/project-view-render.test.mjs` 的原生对话项目测试改为断言嵌入 `.crew-panel.crew-project-knowledge`、没有 `.crew-project-list`/项目头/绑定群聊、未登记工作区自动 `project.register`、未初始化点击 `project.init`、初始化后展示分类 tabs（feature/issue/plan/decision/task）、README 文档内容与文件树、点击功能 tab 渲染功能卡片（确认不是 docs-only reader）。`tests/bundle.test.mjs` 同步断言 `HostProjectsView` 复用、`embeddedPath: cwd` 与嵌入注册逻辑；删除旧 `CREW_CONVERSATION_PROJECT_CSS` 断言。
- **验证**：`node scripts/build.mjs` 成功（client bundle 542092 chars，版本仍为 1.1.7）；`npm test` **206/206 通过**。

## 21. 版本 1.1.8：docs 分类仅显示 `.project/docs/` 内容（2026-12-26）

- **版本**：`package.json` 版本升到 `1.1.8`，README 版本徽标同步；`node scripts/build.mjs` 重建 `lib/client.js`（542571 chars），bundle header 注入 `1.1.8`。
- **docs 分类过滤**：`src/client/projects-host.js` 的 `categoryFiles` 从 `f.kind === activeKind || (docs && f.kind === 'doc')` 改为 `f.kind === activeKind`；`categoryCounts` 的 docs 计数同样只统计 `kind === 'docs'` 文件，与 Host `overview.items.docs` 对齐。Host 扫描把 `.project/docs/**` 标记为 `kind: 'docs'`，根目录 `README.md`/`SUMMARY.md`/`project.yaml` 及其他目录文件标记为 `kind: 'doc'`，因此不再进入文档树和计数；`README.md` 仍可从任务看板 README 入口打开只读弹窗。
- **默认选中文件**：`loadOverview` 不再默认加载根目录 README/SUMMARY：仅当 `preferredFile` 属于六个知识分类（features/issues/plans/decisions/tasks/docs）时才优先加载，否则优先选择第一个 `kind === 'docs'` 文件；若 docs 文件夹为空则不加载文件（文档分类显示空态），避免文件树与预览出现文档分类外的根文件。`initProject` 仍调用 `loadOverview(workspace, 'README.md')`，但专用 README 不入分类，所以初始化后只展示 docs 文件夹内容（为空则空 docs 树），README 通过 README 入口查看。
- **回归**：`tests/project-view-render.test.mjs` 的 README 测试改名为 docs 分类测试，fixture 同时包含 README/SUMMARY/project.yaml/其他根文件/`foo/bar.md` 与 `docs/guide.md`、`docs/sub/requirements.txt`：断言正文只显示 `docs/guide.md` 内容、文档树计数 `2 个文件`、根文件均未出现且未请求 `file=README.md`，随后切任务页签通过 README 按钮仍能只读打开 README；原生对话项目测试也断言初始化后只显示 docs 文件夹文件、不显示 README/SUMMARY。`tests/project-ui.test.mjs`、`tests/bundle.test.mjs` 随新版本构建通过。
- **验证**：`node scripts/build.mjs` 成功；`npm test` **206/206 通过**。独立测试实例此前由用户取消，本轮未自动重启。

## 22. 策略卡片马卡龙分级配色与群聊实时思考 log（2026-12-26）

- **版本**：保持 `1.1.8`，按本轮需求未再递增版本号。
- **决策（策略）卡片**：`.crew-decision-card` 改为整张卡片使用显式马卡龙色系背景、同色系边框/4px 左强调边和深色文字，不再依赖容易随主题变黑的半透明 DSW token 混合：
  - `strict` 严格执行 = 马卡龙红：卡片 `#ffe0e3`，强调 `#ef8f9b`，边框 `#f2a9b2`，正文底 `#fff1f2`，文字 `#62212b`。
  - `standard` 规范 = 马卡龙黄：卡片 `#fff1c5`，强调 `#e8c25b`，边框 `#ecd58d`，正文底 `#fff9e2`，文字 `#5b460d`。
  - `advisory` 建议 = 马卡龙蓝：卡片 `#dcefff`，强调 `#80b5e8`，边框 `#a4ccf0`，正文底 `#f0f8ff`，文字 `#1d4269`。
  - `projectDecisionLevelTone` 同步为 strict→danger(红)、standard→warn(黄)、advisory→brand(蓝)。卡片内的 level/status/scope badge、正文、文件路径、日期与按钮均使用该卡片的深色墨水/辅色，保证浅色马卡龙底在深色主题下也可读；详情弹窗的 `.crew-decision-body` 保留 DSW 回退变量。
- **实时思考与执行 log（Host）**：
  - `CrewOrchestrator` 新增监听入口 `onAssistantStream(agent, frame)`；`host/index.js` 在 `ctx.on('session/event', …)` 之外注册 `ctx.on('agent/assistant-stream', ({agent, frame}) => … , { global: true })`（并在 ctx.effect 中注销），只处理当前 Crew run 的 `frame.type === 'chunk'`。同时 `onSessionEvent` 兼容 `assistant/chunk` / `assistant/live-chunk`。
  - run 内累积 `liveLog`：`reasoning-delta` 合并进相邻 `{kind:'reasoning',text}`（单条截断 14000 字，run 内 `reasoningText` 截断 32000 字作最终回退），`text-delta` 进入 `{kind:'text',text}`，`tool/call` 追加 `{kind:'tool',name,detail,callId,done:false}`，`tool/result` 按 callId 将该条标为 `done`（失败标 `error`）。日志最多保留 80 条；状态补丁 80ms 节流合并，工具事件立即 flush 以免旧 thinking 覆盖；run 结束清理 timer。
  - `domain.js` 的 `statusPatch` 新增 `liveLog` 字段和 `sanitizeLiveLog`（只允许 reasoning/text/tool/note，限长、裁到末尾 80 条）；status 只在内存不落盘。
  - 最终 `assistant/message` 收集 content 中的 `reasoning` blocks（`messageReasoning`）；完成与部分回复的 `trace.reasoning` 写入折叠数据（没有 blocks 时回退 run.reasoningText 流式累积）。
- **群聊 UI（Client）**：
  - `StatusRow` 在详细模式且存在 `liveLog` 时渲染 `.crew-status.crew-status-live`：标题显示正在思考 / 调用工具 / 生成回复，下面是 `.crew-live-log` 可滚动区域（`max-height:210px; overflow-y:auto`，role=log，aria-live=polite，可聚焦），按时间顺序显示“思考”文本、“回复”流式文本、工具调用名称/参数摘要/调用中·已完成·失败状态；每次更新自动滚到底部。标准模式保持紧凑状态，简洁模式照旧隐藏状态。
  - 最终 `MessageRow` 在非简洁模式下读取 `msg.trace.reasoning`，渲染默认关闭的 `<details class="crew-msg-thinking">`，summary「思考过程」，展开可看 `pre.crew-msg-thinking-text`（最大高度 220px 独立滚动）；结果气泡 `.crew-bubble` 始终可见。简洁模式不显示思考折叠块。
  - `ChatRoom` 的外层滚动 turn 依赖加入 `liveLog` 序列化长度，随流式日志增长自动滚到最新；`DISPLAY_MODES` 详细档说明同步更新。
- **回归**：`tests/host.test.mjs` 覆盖 `liveLog` 清洗/80 条上限/字段白名单；`tests/agents.test.mjs` 新增慢回合测试（`onAssistantStream` 推理 delta 合并、工具 call/result 顺序与状态、`text-delta`、最终 `trace.reasoning` 和 `trace.tools`、完成后删除 status）；`tests/rooms-ui.test.mjs` 新增详细模式滚动日志渲染、工具完成状态、完成回复 details 默认折叠只显结果、标准模式不展开日志测试；`tests/project-view-render.test.mjs` 更新决策卡马卡龙 CSS 与 badge tone 断言。
- **验证**：`node scripts/build.mjs` 成功（client bundle 550535 chars）；`npm test` **208/208 通过**。

## 23. 切到项目界面自动匹配当前选中群聊的项目（2026-12-27）

- **行为**：在 AI 团队顶部点击「项目」标签时，读取 `state.activeRoomId` 对应群聊的 `workspacePath`，更新 `projectFocus = {path, seq+1}` 再切换视图；`HostProjectsView` 现有 `focusPath/focusSeq` effect 会 `selectProject(focusPath)`，选中该群聊所在项目并加载其 `.project` 知识（不会停留在旧项目或列表第一个项目）。若群聊未绑定/工作区为空则保留原焦点；显式从原生侧栏点击某个项目标题仍然使用该显式路径。
- **初始化/回归**：`projectFocus` 的 `useState` 初始化增加一次判断：若启动时 `initialState.activeView === 'projects'`，立即按当前选中群聊工作区设置焦点（`seq:1`），覆盖刷新后仍在项目页的情况。`core.js` 新增纯函数 `activeRoomProjectPath(state)`（trim 群聊 workspacePath）与 `activeRoomProjectFocus(state, previousFocus)`（返回 path + 递增 seq，无有效路径返回 null）；`setView('projects')` 调用 `setProjectFocus(prev => activeRoomProjectFocus(state, prev) || prev)`。
- **回归**：`tests/rooms-ui.test.mjs` 新增 `activeRoomProjectPath` / `activeRoomProjectFocus` 纯函数测试（选中群聊匹配、空白路径/不存在房间回退、seq 递增），并断言 `setView('projects')` 代码路径和启动初始化路径会设置 focus、`HostProjectsView` 的 focus effect 会调用 `selectProject(focusPath)`。
- **验证**：`node scripts/build.mjs` 成功（client bundle 551503 chars）；`npm test` **209/209 通过**。版本保持 1.1.8。

## 24. 自动接棒改为按群聊设置上限计数（2026-12-27）

- **需求**：之前自动接棒同时受「含最初点名的轮数」「固定深度 4」「同一员工只接一次」限制；现在只按群聊设置里的 `handoffLimit` 限制（默认 6，范围 1–12），含义是**人工回复一次之后，AI 之间最多再传递 handoffLimit 次**；一次 AI 回复 `@` 多位同事只算 1 次。人工消息最初点名的人不占次数，也不再限制固定深度或同员工重复接力。
- **Host 编排（`crew-agents.js`/`handoff.js`）**：
  - chain 状态简化为 `{id, roomId, limit, handoffs, active, createdAt}`：`limit = normalizeHandoffLimit(room.handoffLimit, 6)`；`handleUserMessage` 对每条人工消息的每个 `@` 目标只入队（不增加 `handoffs`）；直接 `enqueueTurn` 的 ad-hoc chain 为 `handoffs: 0, limit: 6`。删除 `MAX_HANDOFF_DEPTH` 常量/import 及 `chain.turns`/`chain.visited`。
  - `#scheduleHandoff`：收集回复里 @ 的成员（仍忽略引用和 `@all`、跳过自己）；若 `chain.handoffs >= chain.limit` 则写「已达自动接棒上限（N 次）」并停止。否则按实时模型可用性过滤，若有可唤醒目标，则**整批只让 `chain.handoffs += 1`**，再为全部可用目标 `enqueueTurn`（`via:'handoff'`, depth+1），每个目标写「自动接棒：A → B（第 n/limit 次，深度 d）」；整批操作在同一同步块中完成，并行回复不能超额；多个目标同一次只消耗 1 次。全部目标模型不可用则不消耗次数。`depth` 仅作追踪展示，不再作为限制。
  - Prompt/帮助文案：`#buildPrompt`、`context.js handoffPolicyText`、Room 设置 helper、聊天头部自动接棒 chip、domain 系统事件/校验文案统一改为「人工消息之后 AI 之间最多 N 次；一次 @ 多人算 1 次」，标签由「上限（轮）」改为「上限（次）」，系统事件 `自动接棒上限已改为 N 次`。
- **回归**：`tests/e6.test.mjs` 移除 depth 常量断言、改系统事件文案；`tests/agents.test.mjs` 更新 E6 场景：允许同一员工在预算内再次自动接棒（优菈→阿澈→优菈）、limit=2 允许 2 次 AI 传递并在第 3 次拦截、depth 5 可运行（limit=12）、R12 并发两条初始回复在 limit=1 下只允许 1 次接棒（初始 2 个 @ 不占次数），并新增「一条回复 @ 阿澈 + 小满 算 1 次并同时唤醒两人，后续第 2 次传递被 limit=1 拦截」测试；`tests/rooms-ui.test.mjs` 新增默认 6 与设置文案断言（无深度/同员工限制旧文案）。
- **验证**：`node scripts/build.mjs` 成功（client bundle 551607 chars）；`npm test` **211/211 通过**。版本保持 1.1.8。

## 25. 版本 1.1.9：项目命名、项目笔记、模板化目录规范与「整理文档」（2026-12-27）

- **版本**：`package.json` / README 版本徽标升到 `1.1.9`；项目知识模板独立版本为 `templateVersion: 1`（`src/host/project-templates.js` 的 `PROJECT_TEMPLATE_VERSION`，并记录引入插件版本 `1.1.9`）。
- **项目命名**：
  - `project.yaml` 的 `manifest.name` 是已初始化项目的名称真相源；`state.projects[].name` 为同步镜像。`project.register`（带名称）、`project.rename`、`project.init` 都同步写 manifest：`ProjectKnowledge.setManifestName` 只改 `.project/project.yaml` 的顶层 `name` 字段（保留其他字段与注释），由工作区锁串行化；rename 在 state 命令失败时回滚 manifest。未初始化项目只保存登记名，`project.init` 时传入并写入 manifest。历史侧栏改名但 manifest 仍为文件夹名的项目以登记名兜底显示（`effectiveProjectName`），之后整理或保存时会写回。
  - 不改磁盘文件夹名、允许重名。`HostProjectsView` 添加工作区改为弹出命名模态框（默认文件夹名，确认才 `project.register`），项目页标题旁新增「重命名」「编辑笔记」「整理文档」操作；项目列表、侧栏、原生对话项目页读取统一名称。`HostProjectsView` 新增可选 `onHostResult` 以在改名后同步 App 状态并派发 `crew-projects-changed`。
- **项目笔记**：`project.yaml` 新增持久化 `notes` 字符串；`ProjectKnowledge.setProjectNotes` 写 manifest 并同步 SUMMARY；`renderSummary` 在项目信息后插入 `## 项目笔记` 原文（不摘要、不改写）。项目页提供「编辑笔记」模态框（最多 60000 字）直接编辑；`project.setNotes` 命令在协调器校验绑定后可用。`formatYamlScalar` 对换行/制表符使用 JSON 引号，保证多行笔记在 YAML subset 中可往返。
- **模板化 README**：
  - 新增 `src/host/project-templates.js`：根 `PROJECT_README_TEMPLATE`（目录定位、强制先读目录 README、通用规则、流程、模板版本与整理说明）；六个目录 `FOLDER_README_TEMPLATES`（features/issues/plans/decisions/tasks/docs 的字段、枚举、示例、修改权限与归档规则）。根 README 与目录 README 带模板/规范标记，默认 `project.yaml` 增加 `templateVersion`、`notes`。
  - `ensureInit` 创建根 README、六个目录 README、`project.yaml` 与 SUMMARY；对已有文件仅缺失时创建。`#allKindFiles` 跳过任意目录内 `README.md`，`#scan` 将其归入 `guideFiles` 而非 `files`/items/counts（界面列表、计数、文件树、SUMMARY 索引均不显示）；`#resolveSafe` 路径仍可按需读取，`crew_list_project` 返回目录规范路径，`crew_read_project` 可读；普通 `project.write`/条目编辑/删除对这些规范文件返回 `reserved_file`。
- **整理文档（DSH 默认模型）**：
  - 新增 `src/host/project-ai.js`：复用 `resolvePersonaAiStatus` 获取 DSH 实时默认模型，`generateProjectOrganizeSuggestion` 以流式调用提取旧 README 中不属于模板的用户原话；解析 JSON `{"customContent":"..."}`，**校验内容必须是旧 README 的逐字子串**，否则返回 `ai_invalid_response`，不可用/超时/失败分别报错；无硬编码或回退模型。
  - `ProjectKnowledge.inspectOrganizeDocs` / `applyOrganizedDocs`：预览只读；应用前按 `README.md`、`project.yaml`、六个目录 README 的 sha256 检查预览后文件是否变化（`organize_preview_stale`）；先把旧文件备份到 `.project/.backup/organize-<stamp>/`，旧的非系统目录 README 先重命名为同目录 `README-user-<stamp>.md` 保留，再写入最新模板；更新 `project.yaml.templateVersion/notes/name` 并同步 SUMMARY。旧业务文档不做批量改写。协调器 `previewOrganizeDocs` / `applyOrganizeDocs` 用一次性 `previewId`（内存，30 分钟过期，最多 30 个）并要求工作区已绑定；应用后消费预览。合并已有 notes 时保留已有原话并追加新识别原话（避免重复）。
  - Host 新增 `POST /dsh-crew/api/project/organize`（预览，调用 `projectOrganizeAi`）与 `POST /dsh-crew/api/project/organize/apply`（确认应用），在 `apply()` 接入 `generateProjectOrganizeSuggestion` 并注册路由；`createApiHandler` 新增 `projectOrganizeAi` 选项。Client `hostPreviewProjectOrganize` / `hostApplyProjectOrganize` 超时 130s/30s。
  - `HostProjectsView` 使用 `hostGetPersonaAiStatus`（与员工职责 AI 辅助共享默认模型可用性）；默认模型不可用时「整理文档（不可用）」按钮禁用并显示原因。点击后弹预览框，展示新识别原话、现有笔记、模板版本、同名用户 README 提示与最新根 README；确认才写入，成功后提示备份位置并刷新项目。
- **员工提示词/工具**：`crew-agents.js` 的群聊工具说明与固定约定新增「写任何文档前先用 `crew_read_project` 读取对应目录 README.md」、目录规范不可写、旧文档编辑时按最新格式更新、归档不批量迁移；`crew_list_project` 单独列出 `guideFiles`；`crew_read_project` / `crew_init_project` 描述同步。
- **本仓库 dogfood**：通过新整理逻辑将 `.project/README.md` 升级为模板 v1，生成六个目录 README，`project.yaml` 写入 `templateVersion: 1` 和 `notes: ""`（旧模板备份在 `.project/.backup/`）。
- **回归**：新增 `tests/project-v119.test.mjs` 覆盖初始化模板/隐藏规范/原话笔记、命名 manifest 与状态同步/重名/未初始化初始化命名、整理预览不改盘/应用备份/迁移用户 README/保留旧任务/替换过期保护、notes 合并、默认模型调用与逐字校验/不可用、HTTP 预览与应用端点；`tests/project-view-render.test.mjs` 新增项目页改名、编辑笔记、整理文档预览确认流程；`tests/project.test.mjs` / `tests/review-batch2.test.mjs` 适配新模板和目录内 README 不计入 issue 文件。README 项目知识与使用小贴士同步更新。
- **验证**：`node scripts/build.mjs` 成功（client bundle 569964 chars，Host 20 个文件含 `project-templates.js` / `project-ai.js`）；`npm test` **218/218 通过**。12741 隔离实例已重启，真实默认模型（DeepSeek Account / DeepSeek-V4.1-Flash）对临时旧项目完成「预览识别原话 → 应用备份 → 用户 docs/README 重命名保留 → SUMMARY 展示笔记」端到端冒烟，临时项目与登记已清理。

## 26. v1.1.9 代码审查修复：整理文档路径安全、精确预览哈希与文档分类回归（2026-12-27）

- **审查问题来源**：`.project/issues/2026-12-27-latest-review-*.md` 三份（High 路径逃逸/非事务、Medium 预览哈希不完整、Medium 原生项目页签 docs 混入根元文件）。
- **整理文档路径安全与事务回滚（High）**：
  - `ProjectKnowledge.applyOrganizedDocs` 在创建备份或写任何文件前先安全预检：`README.md`、`project.yaml`、六个目录 README、旧 README 重命名目标和 `SUMMARY.md` 均通过 `#resolveSafe` 验证全部已存在祖先并拒绝最终符号链接；`.backup` 基目录与 `organize-*` 备份目录安全创建后用 `realpath` 再次确认仍位于真实 `.project` 内；备份文件路径也逐个 `#resolveSafe` 后用 `#writeAtomic` 写入，不再使用裸 `join`/`rename` 写目标。
  - 增加回滚日志：移动/写入前快照原文件内容与存在性；任一步骤（备份、移动旧 README、写六个目录 README、根 README、project.yaml、同步 SUMMARY）失败时恢复所有原文件、删除新建文件与已移动目标，并移除本次创建的备份目录；回滚自身失败会记录到 `err.rollbackFailures`，不静默吞掉。
  - 回归：`tests/project-v119.test.mjs` 新增 `.project/.backup` 与 `features` 目录为真实 Windows junction 的测试（均 `symlink_not_allowed`、外部目录为空、项目文件未改），以及注入最终 `project.yaml` 写入失败的测试（所有已改文件与移动的 docs README 恢复、无备份/改名遗留、原 preview 仍可重试成功）。
- **预览哈希完整性（Medium）**：`expectedHashes` 必须为非数组对象，键集合须与 `collectOrganizeState().hashes` 排序后完全相等（缺失/多余键 `organize_preview_invalid`），每个值必须为字符串且等于当前 SHA-256；数组/缺失返回 `organize_preview_required`。新增 `{}`、缺少单个 guide hash、多余 key、数组、缺失对象的回归测试，确认非法请求不写入、不建备份、不消费有效 preview。
- **原生项目页签 docs 分类（Medium）**：复核当前产品代码已经是 `categoryFiles = files.filter(f => f.kind === activeKind)`（docs 分类只显示 `kind === 'docs'`），`loadOverview` 只优先选择 `kind === 'docs'` 的文件，根 README/SUMMARY/project.yaml/loose root 为 `doc` 不会进入 docs，目录规范 README 在 `guideFiles`。原问题在当前工作树未复现，产品代码无需改动；加强 `tests/project-view-render.test.mjs` 嵌入项目页签 fixture 与断言，明确加入 `project.yaml`、`other-root-note.md` 并验证 docs 仅显示 `docs/guide.md`，不请求根元文件。已将审查 issue 记录为 fixed 并写复核证据。
- **验证**：`node scripts/build.mjs` 成功（client bundle 569964 chars，Host 20 个文件）；`npm test` **221/221 通过**（含新增 3 条整理安全/回滚/哈希回归用例与嵌入 docs 断言加强）。

### 26.1 复核遗留：初始化目录规范路径与临时文件清理（2026-12-27）

- **问题**：代码审查复核又发现同一安全边界存在于新增的 `ensureInit`：六个目录 README 使用裸 `join(pdir, name)` 写入，若 `.project/<kind>` 已被替换为 junction/symlink，初始化会写到外部目录。另 `#writeAtomic` 只在 rename 失败时清理临时文件；`fsp.writeFile` 失败（如磁盘满）可能留下 `.tmp-*`。
- **修复**：`ensureInit` 先对全部 `ITEM_KINDS` 经 `#resolveSafe` 预检并拒绝符号链接/junction、校验 realpath，全部通过后才创建缺失目录；根 README、`project.yaml`、目录 README 均通过 `#resolveSafe` 得到目标并用 `lstat` 拒绝最终链接再写。`#writeAtomic` 将 `writeFile` + `rename` 一起放进失败清理 try/catch，任何失败都会 unlink 临时文件。
- **回归**：`tests/project-v119.test.mjs` 新增 junctioned `features` 初始化拒绝（外部目录为空，未写根 README / project.yaml / 其他目录 guide）与注入 `project.yaml.tmp-*` 的 `writeFile` 写入后失败（原文不变、无 `.tmp-*` 残留）测试；全量 `npm test` **222/222 通过**，构建成功（client bundle 569964 chars）。

## 27. 版本 1.1.9：适配 DSH 0.4.0-rc.1（2026-12-27，随 1.1.9 合并发布）

- **版本与兼容范围**：运行中的 DSH 从 `Runtime.getVersion` 读得 **0.4.0-rc.1**；`@deepseek-ai/dsh` 安装包版本同为 0.4.0-rc.1。插件版本保持 **1.1.9**（1.1.9 尚未发布，不另起版本号；DSH 0.4 适配与前述 1.1.9 功能合并发布），`engines.dsh` 从 `^0.3.0-rc.4` 改为 `^0.4.0-rc.1`（0.4.x 范围，旧 0.3.x 不再匹配）。桌面 profile 里旧安装的 1.1.8 因旧范围被 `incompatible-version` 拒绝，需要用 1.1.9 重新安装/发布；隔离开发 profile 已用本地 link 重启验证。
- **依据的升级指南**（安装版 `docs/upgrade-guide/README.md`，自旧声明基线 v0.3.0-rc.4 至 v0.4.0-rc.1 筛选与本插件有关项）：读取并核对了 `v0.3.0-rc.4/agent-factory-start`、`session-directory-readers`、`v0.4.0-alpha.1/cordis-associate-colon`、`cordis-event-options`、`workspace-environment`、`workspace-identity-by-id`、`workspace-client-environments`、`auxiliary-models`、`v0.4.0-alpha.2/explicit-hostid-workspace-files`、`conversation-scroll-marks`、`transcript-width-variables`、`v0.4.0-alpha.3/llm-type-map-declarations`。其余指南项（Compaction、SSH、CUA、Forge、Worktree、Session 搜索、Subagent、Schedule/Webhook、PTC、Office、定时任务等）经本插件源码检索未使用对应 surface 而未改。
- **代码适配**：
  - **Client 关联服务键**：`src/client/index.js` 的 `module.exports.inject` 将旧 `remote.agentPresets` 改为 `remote:agentPresets`（属性访问 `ctx.remote.agentPresets.list/select` 按指南保持点号不变）；其余 inject 键 `slots`/`layout`/`uiWorkspace`/`accountUi`/`remote` 在 0.4.0-rc.1 仍有效。
  - **workspaceFiles.scopeOf 新结构**：`src/host/employee-session.js` 不再读取已移除的 `scope.workspaceRoot`，改为从 `scope.roots` 中查找 `{ host: { kind: 'local' }, rootDir: <绝对路径> }` 的本地绑定，只返回本地 `rootDir` 给普通 DSH 会话的项目读取工具；若 scope 存在但没有本地绑定（远程执行主机）则返回空而不回退 Session header.cwd，避免越权读取本地路径。`workingDirectory.host(session)` 远程判断仍保留；scope 缺失时保持原 cwd 兜底。
  - 核对未受影响：`ctx.agents.create/resume`（已不是 `agentLoop.create`）、`agent/assistant-stream`、`agent/created`、`agent/disposed`、`agent-preset/selected`、`agent/pre-step`、`session/event`、`approval/request`、`user-questions/request` 仍存在；`ctx.on` 第三个参数均已使用 EventOptions 对象（`{ prepend: true }` / `{ global: true }`），无布尔简写；`workspaceRegistry.list/delete` 与 Workspace `title/sessionIds/detachSession` 仍可用（未使用被移除的 `Workspace.path`/`status()`）；`uiWorkspace.pickDirectory()`、`accountUi`、`conversation.view`、`conversation.hero.options`、`sidebar.panellist`、`main` 仍存在；未使用 `agentCarrier`、`parentAgentOptionsForDelegation`、`session/page`、`session/search`、`workspace/session-stop`、`renameWorkspace`；样式未引用两个被重置的 Conversation 宽度变量。`llm` 类型声明变更仅影响 TypeScript 类型但本插件无 TS 源码/未 import 根入口，无需改。
- **测试更新**：`tests/employee-session.test.mjs` 的 `workspaceFiles.scopeOf` 测试替身改为 `{ sessionId, roots: [{ host: { kind: 'local' }, rootDir }] }`，并新增「scope 无本地 root 时不回退 header.cwd」断言；`tests/bundle.test.mjs` 与 `tests/employee-session.test.mjs` 的 inject 断言更新为 `remote:agentPresets`，manifest 断言改为 `engines.dsh === '^0.4.0-rc.1'`。
- **验证**：`node scripts/build.mjs` 成功（client bundle 569964 chars，版本注入 1.1.9）；`npm test` **222/222 通过**（一次并发测试 flake 后复跑全绿）。隔离开发实例已重启到 DSH 0.4.0-rc.1，`dsh web` 启动无报错，`/dsh-crew/api/state`、`/projects`、`/employee-sessions`、`/ai/persona-draft` 均返回 200，Host 插件正常加载、默认模型可用；未发布 npm、未改动日常 desktop profile 的已安装 1.1.8（需发布 1.1.9 后由用户更新安装或授权安装）。

## 28. v1.1.9 复核修复：扫描 / project.yaml 路径边界与预览存在性指纹（2026-12-27）

- **问题来源**：新审查 issue `2026-12-27-review-scan-and-manifest-junction-escape` 与复核补充：`project.yaml` 读写绕过安全解析；`#allKindFiles`/`#scan.walk` 依赖 Dirent/lstat 对 junction 的识别；junction 错误码在不同环境出现 `path_escape` 与 `symlink_not_allowed` 差异；预览指纹未包含文件存在性（缺失与空文件同哈希）。
- **统一路径边界**：`#resolveSafe` 的 realpath containment 失败统一抛 `symlink_not_allowed`（`normalizeRel` 的 `../`、绝对路径等词法越界仍为 `path_escape`）；`ensureInit` 与 `applyOrganizedDocs` 的目录 realpath 越界也统一为 `symlink_not_allowed`。新增 `#resolveKindDirectory`：进入顶层 kind 目录前统一经 `#resolveSafe`、`lstat` 拒绝链接、realpath containment；`#scan` 在读取 manifest 与 walk 前先预检全部 kind 目录，`#allKindFiles` 只使用通过校验的目录；`#scan.walk` 对每个子目录额外 `lstat` + realpath containment，Dirent 误报 junction 时拒绝且不递归/不读取外部内容。
- **project.yaml 安全读写**：`#readFixedOptional` 对最终对象拒绝符号链接、非普通文件，并保留读取上限；`#scan` 使用该 helper 读 manifest；`setProjectNotes`、`setManifestName` 写盘前 `#resolveSafe(rootReal, 'project.yaml')`，不再裸 `join(projectDir, 'project.yaml')`。内部 `#collectOrganizeState` 读取的 `project.yaml`、README 与目录 README 同样走安全 helper。
- **存在性指纹**：`#collectOrganizeState.hashes` 使用 `file\0` / `missing\0` 哨兵加内容 SHA-256，缺失→空文件会变化并使 apply 返回 `organize_preview_stale`。
- **回归**：`tests/project-v119.test.mjs` 新增 `#scan` overview 的 features junction 拒绝、organize 预览的 junction 拒绝且不调用 AI/不建备份/外部目录不改、project.yaml junction 目录时 overview/setProjectNotes/setManifestName 均拒绝且外部 sentinel 不变；新增“预览缺失→写入空文件→哈希不同→apply stale”测试。`node --test tests/project-v119.test.mjs` **12/12**；全量 `npm test` **224/224 通过**，`node scripts/build.mjs` 成功（client bundle 569964 chars，version 1.1.9）。
- **审查 issue 状态**：三份 review issue 与新增 scan/manifest issue 均在 `.project/issues/` 追加修复轮次并标为 `fixed`；旧 review 文档保留原描述与各轮记录。

## 29. v1.1.9 复核修复：统一拒绝项目内部/外部 junction（含 .backup 别名）（2026-12-27）

- **复核意见**：`2026-12-27-review-internal-junction-not-rejected`：此前主要依赖 `realpath` 是否越出 `.project`；指向项目内真实 kind 目录的 junction（如 `.project/features` → `.project/docs`、`.project/.backup` → `.project/docs`）在 realpath 仍允许时会通过，`.backup` 存在别名写入风险；要求 overview、organize、init、backup 都拒绝内部与外部 junction 并补齐回归。
- **统一检测**：新增 `isLinkOrReparsePoint(abs)`（`lstat().isSymbolicLink()` + `readlink()` 探测，未知 readlink 错误 fail-closed，口径同 `scripts/fs-safety.mjs`）与 `sameCanonicalPath(realpath, 目标路径)` 复核。`#resolveSafe` 对每个路径段（含最终对象）拒绝所有 link；`#requireProjectDir` 对 `.project` 本身同时检查 link 与 canonical realpath（继续返回 `invalid_project_dir`）；`#resolveKindDirectory` 同样检查。`#scan` 在读取前预检 kind 目录与 `.backup`，walk 对每个可见条目做 link 检测与 realpath canonical 比较而不是跳过链接；`#allKindFiles` 拒绝条目中的任意 link；`#readFixedOptional` 拒绝最终链接；`setProjectNotes`/`setManifestName`/`#syncSummaryUnlocked` 目标路径均经安全解析。
- **初始化与整理**：`ensureInit` 在写任何文件前预检 `.project`、`.backup`、全部 kind 目录、根 README/project.yaml/六个目录 README 和 SUMMARY，任一 junction/链接即返回 `symlink_not_allowed`；`applyOrganizedDocs` 的 `resolveTarget`、`.backup` 基目录/候选/备份路径与 rollback `remember` 统一拒绝所有 link。
- **回归**：`tests/project-v119.test.mjs` 新增内部 junction 测试：`features` → 同项目 `docs` 时 overview/ensureInit/organize 预览均返回 `symlink_not_allowed` 且不调用 AI、不读写别名；`.backup` → 同项目 `docs` 时 overview/ensureInit/新 organize 预览/应用既有 preview 均拒绝，docs 内容与目录保持不变。该文件 **13/13 通过**；全量 `npm test` **225/225 通过**；`node scripts/build.mjs` 成功（版本 1.1.9，client bundle 569964 chars）。审查 issue 已追加修复记录并标为 `fixed`。

## 30. v1.2.0：群聊阶段总结、员工 DSH 会话换新与 `summaries/` 归档（2026-12-28）

- **触发口径**：一期一轮 = 一条人工消息 + 由此产生的全部 AI 回复/自动接棒直到群聊空闲。默认每 20 轮在群聊空闲时后台自动总结；用户消息包含“新任务/新的任务/新阶段/开始新的任务”等口径时触发新阶段；单个员工 DSH 会话估算上下文达到阈值时只换新该员工；任务阶段切换时全部员工换新。定期总结只更新阶段记忆，不立即打断员工会话。
- **群聊设置**：`room.summaryEnabled`（默认 true）、`summaryIntervalRounds`（默认 20，1–1000）、`summaryModel`（null/跟随 DSH 默认模型，或固定 `{provider, model}`）、`sessionTokenLimit`（默认 0 = 自动取模型 `resolveModelInfo().context.contextWindow` 的 50%，兜底 400000；固定 tokens 阈值已在 §32 改为 `sessionTokenPercent` 百分比设置）、`humanRounds`/`summaryAfterRound`/`summaryLastMessageId`/`summaryLastPath`/`summaryLastTitle`/`summaryLastAt`。旧 state 在 store 加载时补默认值。房间设置新增「自动总结与员工会话换新」区域（开关、间隔轮数、群聊总结模型下拉及用途说明、换新阈值与说明）。
- **总结 AI**：`room-summary-ai.js` 独立于员工人设/技能/工具，用 `ctx.llm.stream` 一次性生成结构化 JSON（标题、概况、用户要求原话、结论、进展、未完成事项、下一步、风险），写入 `.project/summaries/<roomId>-<时间>-r<轮>.md`。默认跟随 DSH 默认模型；固定模型不可用或默认模型不可用/超时/返回无效时抛受控错误，不静默换模型。AI 输出通过 `parseRoomSummary` 白名单字段校验后由 Host 渲染 Markdown。失败在群内提示一次并保留旧会话，不切换。
- **会话换新**：`CrewOrchestrator.#afterHumanRound` 在 chain 完成后记录人工轮数并按设置判断；`#summarizeRoom` 只总结游标之后的新消息并把旧摘要带入提示；`#rotateRoomSessions` 释放并替换活跃 DSH 会话绑定为新会话，旧绑定 sessionId/cursor/room/employee 写入 `agent-bindings.json.archives` 保留只读轨迹；新绑定以 `handoffSummaryPath` 指向上次总结，首轮 prompt 注入摘要（并带最近未归档群消息），随后清除该标记。`getSessionTrace` 兼容归档 sessionId。历史 `agent-bindings.json` 无 archives 自动补空数组。
- **归档目录**：`PROJECT_TEMPLATE_VERSION = 2`，根 README 目录表与规则新增 `summaries/`（AI 写、AI 读、用户不感知；不是业务条目/不进入文档列表）。`ensureInit` 安全创建 summaries 目录；`ProjectKnowledge.writeGroupSummary` 经安全解析/链接拒绝写入，`#scan` 校验但不把 summaries 暴露到 files/docs/counts；模板 v1 项目通过“整理文档”升级到 v2。
- **测试**：新增 `tests/room-summary.test.mjs`（任务口径短语/严格 JSON/结构化渲染、默认与固定模型解析、项目 summaries 隐藏归档与模板说明、房间设置默认/更新/轮数与摘要游标）；`tests/agents.test.mjs` 新增端到端假 Agent 集成：1 条人工消息算 1 轮、周期总结归档隐藏文件、阈值换新员工会话并保留 archives、下一轮新 DSH 会话首轮收到交接摘要且消耗后清除标记。全量测试与构建通过。

## 31. v1.2.0：群聊滚动跟随、消息操作与总结 AI 边界测试（2026-12-28）

- **滚动跟随修复**：`ChatRoom` 用 `stickRef` 记录用户是否位于消息列表底部。滚动容器 `onScroll` 以 `scrollHeight - scrollTop - clientHeight <= 48` 更新；仅切换群聊的 `[room.id]` 效果强制回到最底部，实时内容变化 `[tick, mode]` 只有在 `stickRef.current` 为真时才滚动。用户向上翻阅旧思考/回复时，不论员工有多少次流式更新都不会被拉回底部；滚回底部或主动发送消息后恢复跟随。发送前临时开启跟随，发送失败则恢复原来的跟随状态，避免失败时也在后台抢占滚动；输入框 `style` 访问兼容无样式 DOM 的测试渲染器。
- **消息操作**：`MessageRow` 对用户与 AI 消息统一渲染 `crew-msg-actions`（引用 / 点赞 / 有问题 / 分支），`system`、`receipt` 等消息不显示。ChatRoom 把点赞/有问题回调绑定到 App 的 `setMessageFeedback`，Host 新增 `message.feedback`（仅房间内 user/assistant 消息，支持 `up` / `down` / `null`，非法值按取消处理）；`MessageRow` 的按钮文案与 `aria-pressed` 反映当前状态。ChatRoom 的引用状态在输入框上方显示 `crew-quote-reply` 预览，发送时把原消息作者、时间、折叠空白后最多 500 字符的摘要写成 Markdown 引用块前缀（`> 引用 作者（时间）：摘要\n\n`）；发送成功或取消后清除，因此可以隔多条回答继续针对旧消息提问。分支按钮调用 App 的 `branchRoomFromMessage`，Host 新增 `room.branch`：校验消息属于当前群聊且可分支，新建群聊并继承名称、成员、工作区、项目、显示档位与阶段总结设置，重置轮次和总结游标，只复制目标消息及之前的非 `status` 记录并生成新消息 ID，追加“已创建分支”系统提示，最后切换 `activeRoomId` 并进入群聊视图；源群聊及其后续消息不变。`room.branch` 响应沿用通用 Host `state` 下发，客户端 `applyHostResult` 切换分支。本地演示模式没有持久化分支能力，点击时提示需要 Host 模式；演示模式的反馈仍写入本地 state。
- **总结 AI 边界测试**：`tests/room-summary.test.mjs` 新增/扩展覆盖（1）默认模型目录没有可用模型、读取目录抛错返回 `ai_unavailable`；固定模型目录校验失败或 `resolveModelInfo` 抛错返回 `summary_model_unavailable`；（2）流超时通过 AbortSignal 取消返回 `ai_timeout`，流抛错、`finish.reason.kind=error`、`finish.reason.kind=aborted` 返回 `ai_failed`；（3）累计文本超过 30000 字符返回 `ai_response_too_long`；（4）fenced JSON 可解析，非法 JSON、`null` / 数组、缺失 title/summary、空 title、非字符串必填字段返回 `null`；非数组可选段落清空、数组内非字符串被丢弃；（5）Prompt 最多带入最近 120 条消息、单条消息最多 3000 字符、`previousSummary` 最多 12000 字符（均截断加省略号）；（6）DSH 默认模型的 `reasoningEffort` 会透传到 `llm.stream(options)`。超时下限调整为 20ms 仅用于让边界测试快速执行，默认仍是 90000ms。
- **群聊操作测试**：新增 `tests/room-message-actions.test.mjs`，覆盖反馈点赞 / 点踩 / 取消 / 仅 user/assistant 可反馈；`room.branch` 只复制到目标消息、排除目标之后的回答、新房间继承与游标重置、新 ID、分支系统提示、源群聊不变、自定义分支名以及 system / 不存在消息拒绝。`tests/rooms-ui.test.mjs` 新增运行时 UI 回归：滚动容器在向上查看时收到 streaming 更新不改变 `scrollTop`，底部更新和发送新消息后恢复跟随；点击引用显示预览并发送带引用块的新消息；点赞与“有问题”的按钮状态和回调；分支回调；用户与 AI 消息均显示操作条；以及 App / RoomView / Host 命令的接线断言。
- **版本与验证**：按用户指定版本保持 `1.2.0`（package、插件 README、DETAIL、模板编译标记）；项目模板仍为 v2，仓库自身 `.project` 重新整理并同步摘要。`node scripts/build.mjs` 成功（client 579156 chars），`npm test` **238/238 通过**。

### v1.2.0 审核修复（2026-12-28 复核）

- **内部 summary 命令授权**：Host `/dsh-crew/api/command` 直接拒绝 `room.roundDone` / `room.summaryDone`（403 `internal_command_forbidden`）；它们只能由 orchestrator 内部 `store.command` 调用。`roomSummaryDone` 校验轮次范围与单调性、消息属于当前房间、路径严格位于 `summaries/*.md` 且标题非空；`CrewStore.command` 新增内部 `guard`，在状态锁内、修改前复核 maintenance epoch，`roundDone` / `summaryDone` / 失败提示 / 轮换提示均使用。
- **归档清理与失败 fence**：新增 `ProjectKnowledge.removeGroupSummary` 安全清理 API；`#summarizeRoom` 在 `pk.writeGroupSummary` 后 token 失效时删除刚写入的归档，`summaryDone` 因 reset 失败时同样清理；catch 中先确认 maintenance token，异常流不会向 reset 后的状态写失败提示。新增延迟写入 reset 与失败流 reset 集成回归。
- **缺失游标进入 Prompt**：`buildRoomSummaryPrompt` / `generateRoomSummary` 支持 `cursorLost`，system 提醒较早记录缺失，payload 显式带 `cursorLost`；orchestrator 传入 `!summaryMessageStart(...).cursorFound`，并用生成请求单测验证。
- **固定总结模型推理强度**：`cleanSummaryModel` 保留合法 `reasoningEffort`；Host 保存和 `resolveRoomSummaryModel` 均按 live catalog 的 `reasoning.efforts` 校验；selection 透传至 `llm.stream`；房间设置增加“群聊总结推理强度”下拉，切换固定模型时清空旧强度。
- **范围澄清**：审核 issue `2026-12-28-T026-message-actions-incomplete` 声称的“撤回/编辑/复制”不在用户原话与 T-026 验收范围，已记录证据并显式列为非目标，不擅自扩 scope。
- **验证**：新增 Host 403、领域 summaryDone 校验、Host 保存时固定模型 effort 目录校验、固定模型 effort 解析/透传/UI 保存、cursorLost prompt、延迟写入归档清理、失败流 fence 测试；`node scripts/build.mjs` 成功（client 581109 chars），`npm test` **242/242 通过**。

### 提交失败归档补偿（2026-12-28 复核）

- **孤儿归档修复**：`#summarizeRoom` 的 `summaryDone` 失败路径现在会读取最新 state；若房间的 `summaryLastPath` 未登记本次写入的 `saved.path`，则调用 `removeGroupSummary` 删除归档。该补偿不再依赖 token 是否失效，覆盖“写入成功但因轮次/状态/锁冲突提交失败”的情况；若 state 已登记该路径（成功但响应失败）则保留。token 失效仍静默返回，token 有效则清理后继续上报失败提示。
- **回归**：新增“写入成功 → 模拟 `room.summaryDone` 抛错 → 无孤儿文件、游标不推进、群内提示失败”的集成测试。
- **版本**：按用户修改后的 `package.json` 保持 **1.2.0**，同步插件 README、DETAIL、模板编译标记、仓库 `.project` 模板标记与构建产物。
- **验证**：`node scripts/build.mjs` 成功（client 581109 chars，header `@dvapy/dsh-crew@1.2.0`）；`npm test` **243/243 通过**。

## 32. v1.2.0：上下文超限自动救援与员工会话百分比阈值（2026-12-28）

- **阈值改为百分比**：房间字段由固定 tokens 的 `sessionTokenLimit` 改为 `sessionTokenPercent`（默认 50，范围 10–95，非法返回 `invalid_session_token_percent`）。阈值不再写死：在群聊空闲维护时对每位员工调用 `llm.resolveModelInfo(employee.model)` 取得 `contextWindow`，按 `Math.floor(contextWindow × sessionTokenPercent / 100)` 计算；拿不到上下文窗口时使用 128000 兜底。旧 state 没有该字段时由 store 加载补默认 50，旧的固定 tokens 字段不再参与判断。
  - 房间设置 UI 改为「员工会话换新阈值（%）」数字输入并提供按模型上下文长度计算的说明；保存时不再提交 `sessionTokenLimit`。
  - 与自动总结/换新流程共用：轮数间隔仍由总结流程处理；达到百分比的员工在群聊空闲时成为换新目标。
- **Host 侧上下文超限救援**：`#runTurn` 的 catch 识别 `context_length_exceeded`、`prompt is too long`、`exceeds the model's context window` 等错误后，不把用户请求再次发给旧 DSH 会话，而是调用内部救援流程：归档旧会话绑定与 sessionId（`agent-bindings.json.archives`，带 `reason: context_overflow`）、释放旧 handle、生成新绑定并把 `contextTokens` 置 0、清除员工故障并在群内提示。
  - 自动救援仅对上下文超限错误生效；其他 400/401/模型错误仍走原有故障路径，避免误重置。
  - 若错误轮次尚未调用任何工具且没有产生回复，Host 会在新会话上自动重试该任务一次（task 标记 `rescueRetried`）；已经执行工具或已有输出的轮次不自动重放，提示用户重新发送或继续，避免重复副作用。
  - 旧会话仍保留为只读归档，可在回复轨迹中查看；不会把旧会话历史重新塞入新会话。
- **有界救援交接**：`#buildRescueHandoff` 生成 `rescue-<room>-<time>-<emp>.md` 并交给新会话（桌面工作区未初始化 `.project` 或写入失败时使用绑定内联 `handoffInline`，重启后仍可恢复）。交接在 `#buildPrompt` 中仍受 12000 字符上限约束；交接本身总长截断到 11800 字符。
  - 内容包含救援原因、旧阶段总结（若有）、`.project` 摘要（截断）、最近任务卡和最多最近 20 条群聊消息（每条 1200 字符），并明确提醒新会话先核对项目与任务状态、不要把旧会话未确认的操作当作已完成。
  - 若群聊总结模型可用，先尝试用有界输入生成 AI 总结并追加确定性锚点；总结模型不可用/超时/返回无效时自动降级为确定性交接，绝不阻塞救援。
- **手动换新入口**：新增 Host 命令 `employee.session.rescue`（公共命令路由显式处理，返回更新后的 state/rev），以及 orchestrator 公共方法 `rescueEmployeeSession(roomId, employeeId)`；员工正在执行时返回 409，员工不在群聊返回 400。群成员栏每位成员增加「换新会话」按钮（悬停/键盘聚焦显示，`aria-label` 为 `换新「姓名」的会话`），App 以 Host 操作接线；演示模式提示需要 Host。
- **旧版未计量会话**：旧绑定没有 `contextTokens` 不会触发百分比阈值；这类会话在遇到上下文超限错误时由自动救援路径兜底，用户也可在成员栏手动换新。不遍历旧会话发模型探测，避免额外消耗。
- **测试**：新增 `tests/agents.test.mjs` 上下文超限自动救援（旧会话归档、新会话建立、无工具轮次自动重试、交接写入、故障清除）、手动换新与下一次新会话；`tests/room-summary.test.mjs` Host `employee.session.rescue` 路由与 state/rev 返回、`sessionTokenPercent` 校验、旧固定 tokens 房间迁移为默认 50% 并移除旧字段；`tests/rooms-ui.test.mjs` 百分比输入保存与成员栏换新按钮接线。全量 `npm test` **249/249 通过**；`node scripts/build.mjs` 成功（client 582663 chars，版本 1.2.0）。

## 33. v1.2.0：摘要提交补偿的 fail-safe 与持久清理队列（2026-12-28 审核修复）

- **状态确认重试**：`summaryDone` 提交失败后，用 `#summaryRegistrationStatus` 最多 3 次读取 `store.snapshot()`（25ms/50ms 间隔）；只有 `known:true` 且房间 `summaryLastPath !== saved.path` 时执行“确认无登记”的清理。三次都失败即状态未知：**不删除文件**，只记录 `verify:true` 待核验清理项。
- **持久清理队列**：`agent-bindings.json` 新增 `summaryCleanup` 数组（旧绑定文件缺失时自动补空），条目记录 `workspacePath/path/roomId/verify/attempts/lastError`。删除失败会进入该队列并安排延迟重试；每次群聊维护开始也先尝试重试。`verify:true` 条目在删除前重新读取 state，若任一房间 `summaryLastPath` 已登记该 path 则只移除队列项并保留文件。自动重试按 attempts 退避（最多 5 次），后续维护或重启继续尝试；`resetForNewState` 保留队列，`disposeAll` 清理定时器。
- **回归**：`tests/agents.test.mjs` 新增“提交失败 + snapshot 连续失败时保留归档、队列 verify:true、恢复后延迟重试删除”和“删除失败持久化队列、后续重试成功”两项集成测试。全量 `npm test` **251/251 通过**，`node scripts/build.mjs` 成功（版本 1.2.0）。

### 清理登记的工作区双重匹配（2026-12-28 复核）

- **问题**：不同工作区可拥有相同相对路径的摘要（如 `summaries/shared.md`）。清理核验若只比较 `summaryLastPath === path`，B 工作区登记同名 path 会被误认为 A 工作区的待清理文件已登记，从而保留 A 的孤儿文件。
- **修复**：`#summaryRegistrationStatus(roomId, path, workspacePath)` 的登记条件为 `summaryLastPath === path` 且 `workspaceKeyOf(room.workspacePath) === workspaceKeyOf(workspacePath)`；待清理队列 `verify` 阶段用条目自带 `workspacePath` 的 canonical key 做同样双重匹配。B 工作区登记保持不变，A 工作区同名文件仍会被清理。
- **回归**：新增“两个工作区相同 `summaries/shared.md` 相对路径”集成测试，验证延迟核验后只删除 A 的孤儿文件并清空队列。`npm test` **252/252 通过**；`node scripts/build.mjs` 成功（版本 1.2.0），Host 构建产物同步更新。

## 34. 版本号调整为 1.2.1（2026-12-28）

- 按用户要求将插件版本从 `1.2.0` 调整为 `1.2.1`：同步 `package.json`、插件 README 版本标识、`docs/DETAIL.md`、模板编译标记和构建产物；项目知识模板结构仍为 v2，仓库 `.project` 通过整理文档刷新 `plugin=1.2.1` 标记并同步摘要。

## 35. v1.2.1：方案拓扑独立窗口查看（2026-12-28）

- **说明栏入口**：方案分类的 `withReadme` 说明栏右侧按钮组新增 `独立窗口查看`（`.crew-view-topology-btn`，`aria-label` 为「独立窗口查看方案拓扑」），与 README 按钮并排；没有方案和任务时按钮禁用。新增通用 `expand` 图标。
- **独立窗口**：`openModal('planTopology')` 打开宽幅 `Modal`（1280px，标题「方案拓扑 · 独立窗口」），复用 `renderPlanTopology()` 渲染同一份 `buildPlanTopology(plans, tasks)` 结果，节点点击仍打开方案/任务详情。新增 `.crew-topology-window .crew-topology-scroll` 把可滚动区域放宽到 `calc(100vh - 270px)`（最小 360px），`.crew-view-actions` 承载说明栏右侧按钮组。
- **测试**：`tests/project-view-render.test.mjs` 扩展方案拓扑用例，断言按钮位于说明栏右侧按钮组、点击后打开 1280px 独立窗口、窗口内包含完整拓扑节点并能关闭。构建成功（client 584153 chars，版本 1.2.1）；全量 `npm test` **252/252 通过**。

## 36. v1.2.1：群聊总结解析稳健化与委托回执（2026-12-28）

- **总结输出预算与约束**：`generateRoomSummary` 的 `maxTokens` 从 3500 提升到 8192；基础 system prompt 增加精简要求（title ≤ 30 字、summary ≤ 500 字、每个数组 ≤ 8 条、每条 ≤ 120 字），降低模型展开过多导致输出截断/不可解析的概率。
- **JSON 提取容错**：`parseRoomSummary` 支持任意位置的 fenced JSON、JSON 前后说明、balanced-object 扫描（字符串内的花括号/转义正确处理）、对象/数组尾随逗号容错；仍严格校验 `title`/`summary` 为字符串且非空。JSON 前后有带花括号的无关文本也能选取正确对象。
- **一次修复重试与诊断**：首次返回不可解析时，带“上一次输出不是可解析 JSON”的补充指令重试一次；`ai_timeout`/`ai_failed`/`ai_response_too_long` 仍立即失败。两次均不可解析才返回 `ai_invalid_response`，日志会记录 attempt、finish kind、字符数和响应前 200 字，便于定位真实模型输出问题。
- **委托可见性与回执**：`#scheduleHandoff` 先解析提及；`autoHandoff` 关闭但回复直接点名同事时写入群系统消息「自动接棒已关闭…未自动唤醒」，不再静默；模型可用且成功入队接棒时把原发起人记录为 `chain.returnTo`。`#maybeScheduleDelegationReturn` 在当前链最后一轮成功结束、发起人不是当前执行人且发起人名下存在未完成任务卡时，向发起人入队一次自动回执（`via:'return'`，`returnDone` 防重复，不占接棒额度）；提示原负责人核对结果并更新任务状态，系统提示「自动回执：X → Y」。若中途已显式 @ 发起人则不再重复回执。
- **任务卡提示**：`#buildPrompt` 增加最近 12 张未完成任务卡（id/title/状态/负责人），并要求开始 doing、完成 done、阻塞 blocked；接棒人接手任务卡时改负责人/状态；原负责人委托后不能把更新责任留给未被唤醒的人。E6 测试无任务卡时不会触发自动回执，既有接棒次数/深度/预算语义不变。
- **回归**：`tests/room-summary.test.mjs` 增加非 JSON 响应二次重试成功、8192 token 与精简 Prompt 断言、前导说明+尾随逗号 JSON 解析；`tests/agents.test.mjs` 增加 autoHandoff 关闭直接点名提示、带未完成任务卡的委托完成自动回执（只叫醒原负责人一次并带更新任务状态提示）。全量 `npm test` **255/255 通过**；构建成功（client 584153 chars，版本 1.2.1）。

## 37. v1.2.1：DSH 子代理/后台任务值守与后续 turn 回收（2026-12-28）

- **真实根因（用户澄清）**：问题不是群聊自动接棒，也不是让旧会话自救；员工在自己的 DSH 会话里调用了异步 `subagent`（或后台 job）。DSH 的委派工具立即返回 `started subagent <name>`，父 Agent 的第一个 turn 随即 `turn/end`；子代理完成后 DSH 给空闲父会话注入完成通知，并**自动开启一个新的 turn**。原 Crew `#runTurn` 在第一次 `agent.whenIdle()` 后就结束 run、在第一个 `turn/end` 截断事件，因此把“已委派”回复当成最终回复，忽略了子代理完成后的最终汇总。
- **值守等待**：`#runTurn` 在 `followup` 后按 DSH headless 宿主模式循环：`await agent.whenIdle()` → 检查 `subagents.capacityOf(agent)`（值守可见性）→ `await subagents.waitForTreeWork(agent)` → 检查 `ctx.jobs.list(sessionId)` 中 `owner===sessionId` 且 `running/stopping` 的后台 job；只要子代理树/后台 job 仍有工作或 agent 又进入运行/turn 序号变化，就继续等待。后台 job 结算后保留 250ms 唤醒观察窗口，避免完成通知尚未起新 turn 就提前结束；不支持 `subagents` 或 `jobs` 的测试/旧运行时保持原有行为。等待期间 status row 保持运行，并向 liveLog 写入“已委派子代理/后台任务，保持值守等待完成……”提示。
- **多 turn 回收**：只有实际等待过子代理/后台任务（`multiTurn`）时才不截断事件，`readEvents(fromSeq)` 汇总全部后续 turn 的 usage/tool/assistant 事件，最终以最后一条 assistant 文本作为群聊回复；没有等待时仍按第一个 `turn/end` 截断，保留“原生会话人工后续轮次不泄漏”的旧边界。`onSessionEvent`/`onAssistantStream` 不再在首个 `turn/end` 后永久停止，等待期间后续 turn 的实时推理/工具/文本继续驱动 liveLog。
- **回归**：`tests/agents.test.mjs` 新增 fake subagent 集成：员工第一 turn 只返回“已启动子任务，等待完成”，fake `subagents.capacityOf/waitForTreeWork` 在等待中投递子代理完成通知并开启第二 turn；断言群聊只发出一条最终回复（含“子任务已经完成”），不含第一 turn 的“已启动子任务”，且 Crew 确实等待了树工作。原有 `two-turns` 原生后续轮次隔离测试保持通过。全量 `npm test` **256/256 通过**；构建成功（client 584153 chars，版本 1.2.1）。

## 38. v1.2.1：审核修复——审批语义、后续轮次隔离、状态清理、summaryDone 幂等、等待探测 fail-closed（2026-12-28）

- **自定义 danger preset 审批越权**：`#roomHasFullAccess` 删除 preset 名称直接放行；必须经 `permissionPresets.resolve(preset)` 且同时 `sandbox==='danger-full-access'`、`approval==='never'` 才跳过 Crew HITL approval；缺失 resolve/未知/抛错/approval ask 均 fail-closed。测试 fake 补 `resolve` 语义，并新增自定义 danger+ask（仍需审批、拒绝不落盘）与 danger+never（直接写）回归。
- **原生后续人工轮次泄漏**：最终 `observedText` 只取 `readEvents` 中本次接受的事件切片计算的 `lastText`，不再回退 live 镜像 `run.lastText`；无子代理/后台等待时仍截断在首个 `turn/end`。新增 fake `no-text-native-followup`：首轮无 assistant 文本、后续原生人工 turn 有文本时，群聊只得到“本轮没有生成可显示的文字回复”占位，不泄漏后续文本，也不混入其 usage。
- **状态消息删除失败**：`#removeStatus` 仅在 `message.status.remove` 成功后清空 `run.statusId`；失败时保留 id，`statusRemoveRetries` Map 保存 run/timer，250ms 起步指数退避（上限 5s）最多自动重试 5 次，成功/重置/销毁清理；新增单次失败注入测试，状态行先保留后由重试移除。
- **summaryDone 同轮覆盖**：`round === summaryAfterRound` 且当前轮次>0 时，messageId/path/规范化 title 全一致幂等返回原游标与 `summaryLastAt`；任一不同抛 409 `summary_already_recorded` 且不改状态。新增同轮幂等与冲突拒绝回归。
- **等待探测异常 fail-closed**：等待循环记录 `waitFailures/lastWaitError`，`waitForTreeWork` 失败时计入 changed、延迟 250ms 重试并保留值守/multiTurn；连续 5 次失败抛 `delegation_wait_failed` 进入失败路径，绝不当作 settled 发布半截成功回复；成功探测重置计数。原 fake subagent 回归改为首次探测抛错、下一次投递完成通知并汇总，断言等待被重试且只发布最后回复。
- **验证**：`node scripts/build.mjs` 成功（client 584153 chars，版本 1.2.1）；全量 `npm test` **259/259 通过**。

## 39. v1.2.1：审核修复——stale 诊断字段与 status cleanup 持久补偿（2026-12-28）

- **R12 诊断字段**：`tests/agents.test.mjs` 的 `waitIdle` 超时诊断不再读取已移除的 `chain.turns/visited`，改为输出当前 `id/roomId/handoffs/active/limit/human`；R12 的等待上限由 5000ms 放宽到 12000ms，避免并行测试负载下误触发诊断。原 R12 接棒预算断言保持。
- **status cleanup 持久化**：`agent-bindings.json` 新增 `statusCleanup` 字符串数组（旧绑定文件加载补空）；`#removeStatus` 删除失败/重试失败时持久化 id，删除成功从持久队列和内存 `statusRemoveRetries` 移除。重试为最多 5 次、50ms 起步指数退避上限 1s；耗尽后不再丢弃，保留持久标记并等待下次维护/重启补偿。构造器、`resetForNewState` 与每次 `#afterHumanRound` 开始都会恢复并重排清理；`disposeAll` 只清定时器不清持久队列。新进程中若 transient status 已不存在，`message.status.remove` 幂等成功并清除队列。
- **回归**：新增 `exhausted status-removal retries are persisted and cleaned by a new orchestrator`：注入 6 次删除失败，验证状态行与 statusCleanup 标记均保留；再用新 orchestrator 加载绑定文件并成功清理。全量 `npm test` **260/260 通过**；`node scripts/build.mjs` 成功（client 584153 chars，版本 1.2.1）。
