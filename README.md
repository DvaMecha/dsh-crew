# dsh-crew

DeepSeek Harness（DSH）原生的「一人公司」插件：**员工库 + 临时群聊小组 + 项目知识（`.project/`）**。

> 当前版本 `0.1.0`：**UI + E1 Host 持久化 + E2 项目知识协议 + E3 真实员工执行 + E4 群聊编排 + E5 员工长期记忆文件 + E6 自动接棒/上下文压缩/用量统计 + E6.5 人工询问与权限请求 + E7 导入导出与 RS 旧员工适配 + E7 代码审查修复（27/27 项 + 复核报告 9 项边界补修）+ E8 真项目试用与加固（备份/恢复/升级、项目接入、真实项目副本 dogfood）+ 左侧工作区「团队项目」入口（原生风格图标/折叠/菜单/操作；目录选择器新建项目）+ Ravendell Studio 风格群聊 UI（成员头像栏、DSH 登录头像、马卡龙图标色、成员栏添加/移出成员），101/101 测试**。界面在真实 DSH Client 中运行；员工、群聊、消息、任务卡由 Host 持久化到 `DSH_HOME/dsh-crew/state.json`；`Projects` 真实读写群聊绑定项目的 `.project/`（演示工作区在隔离的 `$DSH_HOME/crew-workspaces/` 下）。E3/E4 起，员工回复由**独立的真实 DSH Agent**生成：每位员工按自己的模型绑定调用 DSH 当前模型目录里的真实模型，带自己的人设、技能包作用域、DSH Session 持久化与 Crew 工具。E5 起员工长期记忆是一份**容量受限的单文件文本**（默认 4000 字符，员工通过工具自己维护），不再是条目列表。E6 起员工最终回复里的 @同事 会自动触发下一位员工（有轮数/深度/防循环上限，可在群设置开关），并提供房间上下文自动压缩与用量统计。E6.5 起 AI 的询问与权限请求统一走 DSH 原生询问/审批通道，在群聊里以卡片等待你回答或允许一次，等待时长与超时策略可配置、权限策略与 DSH 的权限预设一致。E7 起员工包/员工库导出为 v2 格式并兼容导入 v1 与 Ravendell Studio 旧员工快照（白名单适配，不迁移凭据/配置/用户画像）。E7 后按独立代码审查报告逐一修复 R01–R27（数据覆盖/跨项目错写/并发记忆/恢复清理/重置回写/接棒并发/权限初始化/导入校验/草稿丢失等），并按独立复核报告补修 9 项边界（R11/R02/R03/R04/R05/R08/R09/R18/R24）；另新增 DSH 左侧工作区「项目群聊」入口（[docs/DEVELOPMENT.md §11](docs/DEVELOPMENT.md)）；E8 新增备份/校验/恢复/状态脚本、隔离开发数据重置脚本、项目页「添加工作区」接入真实项目，并完成真实项目副本+真实模型 dogfood（[docs/E8-RUNBOOK.md](docs/E8-RUNBOOK.md)）；修复报告见 `E:\agentool\dsh-crew-E7-Fix-Report.md`，契约变更见 [docs/DEVELOPMENT.md §10/§10.1](docs/DEVELOPMENT.md)。

**开发文档 / 代码审查入口**：[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)（架构、状态/API/DSH 集成约定、测试地图、已知限制、审查清单）与 [docs/E7-IMPORT-EXPORT.md](docs/E7-IMPORT-EXPORT.md)（v2 格式、RS 映射规则、CLI 与安全不变量）。

顶栏右侧的模式徽标会告诉你当前数据在哪里：

- `真实员工 · DSH Agent`：已连接带 E3/E4 编排的 Host，且 `/dsh-crew/api/models` 可用；回复由真实 DSH Agent 生成（模型调用），员工头像的置灰依据 DSH 实时模型目录与运行时故障。
- `Host 持久化 · 本地`：已连接旧 E1/E2 Host（无 `/models` 或 `agents` 能力），回复仍是脚本演示；数据写入 `DSH_HOME/dsh-crew/state.json`。
- `UI 演示 · 本地数据`：Host API 不可用时的自动回退（例如旧的 Host 进程还在跑而客户端已更新），数据存浏览器 `localStorage`。不会白屏。

## 现在能体验什么

- **Crew 入口**：DSH 侧边栏「Crew」→ 主面板，包含 `群聊 / 员工库 / 项目 / 用量` 四个视图。
- **Host 持久化（E1）**：员工、房间、消息、任务卡的所有增删改都经 Host API 落盘；刷新页面后数据从 `state.json` 恢复；「重置演示数据」会把 Host 存储恢复为初始种子；损坏的状态文件会先备份为 `.corrupt-*.bak` 再重新播种，不影响 Host 启动。
- **项目知识协议（E2）**
  - `.project/` 真实读写：`project.yaml / README.md / SUMMARY.md` 与 `features / issues / plans / decisions / tasks`。
  - 默认编辑规则写入 `.project/README.md`：员工与人共同维护；issue 修好改 `status: fixed` 不删文件；方案失效改 `dropped`；**决策只追加**（已有决策正文不可改，新增决策可取代旧决策并把旧条目标 `superseded`）；`SUMMARY.md` 由工具生成、不可手改；路径不越界。
  - `SUMMARY.md` 是派生摘要/索引（`CREW:SUMMARY` 标记块），由 Host 在初始化或每次写入后自动重建。
  - Projects 视图：读取真实 `.project/` 文件与项目清单，支持编辑保存普通文本文件、`初始化 .project`、新建 Issue、追加决策（可取代旧决策）、新建任务文件、同步摘要；`SUMMARY.md` 只读。
  - 结构化 Host API：`project.init / overview / write / status / createIssue / appendDecision / upsertTask / syncSummary`。
  - 安全边界：只允许访问被某个群聊绑定的工作区；所有文件路径限定在该工作区真实 `.project/` 内，拒绝 `..`、绝对路径、符号链接逃逸、`.project` 本身为符号链接；只允许文本/文档类扩展名并限制读写大小。
- **真实员工 Agent（E3）**
  - 每个「群聊 × 员工」有独立 DSH Agent 与持久 Session：创建会话用 `ctx.agents.create`，重启后用 `ctx.agents.resume` 接着同一会话聊；绑定关系保存在 `$DSH_HOME/dsh-crew/agent-bindings.json`。会话同时挂进 DSH 工作区侧栏（`workspaceRegistry.create` + `attachSession`）。
  - 模型绑定：`GET /dsh-crew/api/models` 读取 DSH 实时 `modelController.catalog()`；员工编辑器里的供应商/模型选项来自真实目录。绑定不在目录中的员工（种子薇薇安）头像置灰、显示「离线」、提及不可唤起；运行时调用故障也置灰（`state.runtimeFaults` + 原因），再次 @ 重试成功或保存员工后恢复。
  - 人设与技能作用域：`setup(agentCtx, agent)` 为每个 Agent 注册专属 system prompt 段（人设/岗位/群聊定位/群规，`dsh-crew:identity`）、专属技能包说明（`dsh-crew:skills`）；`tools.restrict({deny:['skill']})` 关闭全局内置 skill 工具，只注册读取自己技能包的 `crew_skill`（每次调用复核分配，未分配直接拒绝）。
  - 取消与错误：聊天头部在真实运行中出现「停止」按钮（`agent.cancel`），取消当前房间运行中与排队任务并写入「已停止 X 的本轮工作」系统事件；模型调用失败写入「⚠ X 调用失败：…」并标 runtime fault（可重试恢复）。
- **群聊编排（E4）**
  - 点名路由：`@员工姓名`、`@成员id`、`@all`；**引用块（`> …` 开头的行）里的 @ 不会唤起任何人**；Host 用实时模型目录计算可唤起员工，离线/不可用成员跳过并提示。
  - 并发与顺序：同一员工连续被 @ 时串行排队（第一轮进行中、第二轮 queued），不同员工并发执行；房间消息日志按提交顺序持久化。
  - 每员工上下文增量：绑定里保存 `cursorMessageId`，每次唤起把该员工上次同步后房间里的新用户消息、其他员工的真实回复、系统事件/任务卡变更整理成【Crew 群聊上下文同步】注入；同时附带项目 `.project` 摘要（细节按需读取），员工自己的旧回复不重复注入。
  - Crew 工具：`crew_skill`、`crew_memory_read`、`crew_memory_write`、`crew_ask_user`、`crew_list_project`、`crew_read_project`、`crew_init_project`、`crew_update_project_status`、`crew_create_issue`、`crew_append_decision`、`crew_upsert_project_task`、`crew_task_list`、`crew_task_create`、`crew_task_update`；真实员工可读/维护个人记忆、项目知识与任务卡，也可通过 DSH 询问通道向用户提问；工具调用与最终回复写入房间消息（`demo:false`、`sessionId`、`trace`）。
  - 工具轨迹：真实回复上的「DSH 会话」链接打开「DSH 会话轨迹」弹窗（`GET /dsh-crew/api/session-trace?sessionId=…`），展示从真实 DSH Session 日志读出的事件（用户上下文、助手回复、工具调用/结果），不是 Crew 自存副本。
- **员工长期记忆文件（E5）**
  - 每位员工只有**一份**个人长期记忆（不再是「一条一条」的条目列表）。员工记录持有 `memoryCapacity`（默认 `4000` 字符，可在编辑抽屉调整，范围 `100–200000`）与记忆正文镜像；Host 模式下真实文件位于 `$DSH_HOME/dsh-crew/memories/<employeeId>.md`，每次保存/导入/重置/员工工具写入都会原子同步。
  - 员工自己维护：`crew_memory_read` 读取记忆全文与已用/剩余字符数；`crew_memory_write` 支持 `mode=replace`（默认，全量重写/整理压缩）或 `mode=append`（追加）。写入后总字符数超过容量会被拒绝并返回「已用/容量/超出」原因，文件与状态都不改动，**不会静默截断**；字符按 Unicode 字符计数（中文/emoji 各算 1）。
  - 注入与隔离：每次员工被唤起时，记忆全文与容量作为 `dsh-crew:memory` 专属 system prompt 段注入该员工 Agent；员工通过工具或人工修改记忆后，下一轮自动刷新该作用域（同一 DSH Session resume）。记忆只属于该员工，不注入其他员工，也不写入项目 `.project/`。
  - 人工入口：员工编辑抽屉变为「容量（字符）+ 单份记忆文件 textarea + 实时 `已用 / 容量` 计数 + 超限警告」；保存时客户端与 Host 双重校验，容量调低到当前用量以下会被拒绝。员工卡片显示 `记忆 used/capacity 字符`。旧版条目数组与旧导出包在加载/导入时自动合并为多行文本（容量默认 4000）。
  - 技能包：内置技能包带版本号（v1.0.0），技能说明与 `crew_skill` 返回内容带版本；技能包分配与作用域沿用 E3。
- **第二版 AI 互 @ 自动接棒（E6）**
  - 员工成功回复后，系统解析最终回复正文里的 `@同事姓名` / `@成员id`（忽略引用块 `> …`，**不响应 `@all`**），按实时模型目录过滤后自动把接力棒交给对方；生成系统事件「自动接棒：优菈 → 银狼（第 2/6 轮，深度 1）」。下一位员工的房间上下文增量里会包含上一位的真实回复与自动接棒事件。
  - 群设置新增「AI 自动接棒」开关与「自动接棒上限（轮）」（1–12，默认 6；包含最初人类点名）。链路的硬深度上限为 4 次接棒；同一员工在同一人类消息链路中只自动接棒一次（防循环），被重复点名时写「防循环：@优菈 在本轮已自动接棒过，未重复唤起」；超限/不可用被跳过时写清原因，不会继续唤起。聊天头部显示「自动接棒 · N 轮」。
  - 房间上下文压缩：每个员工的增量超出预算（24 条或 12000 字符）时，较早的消息会确定性压缩成摘要（不额外调用模型），最近的消息完整保留，最新消息始终保留；系统提示/完整房间日志不受影响。员工可在自己的 DSH 会话轨迹里看到压缩摘要。
- 用量统计：从真实 DSH `assistant/message` 事件读取 token usage（输入/输出/总量/缓存读取/缓存写入/推理）与耗时，每次到达模型调用的运行（含模型失败或取消）累计进 `state.usage`（总计、按员工、按群聊）；顶栏新增「用量」视图展示总 Token、运行次数、平均耗时、缓存、推理与按员工/群聊明细。历史在「重置演示数据」时清零。
- **人工询问与权限请求（E6.5）**
  - 等待时长可设置：群设置「人工响应等待 → 超时（秒）」默认 120 秒，范围 0–1800；0 表示一直等待（直到回答或停止本轮）。AI 询问与权限请求共用这个等待上限，按群聊配置。
  - 超时如何处理：
    - **AI 询问超时**：返回明确的未回答错误给模型（“等待你的回答超时…不要假设用户已回答或同意”），不伪造答案、不视为同意；模型可说明当前假设或把需要决定的事项写入最终回复；卡片消失并记录系统事件。
    - **权限请求超时**：按**拒绝**处理（fail-closed / `rejected`），绝不默认授权；卡片消失并记录系统事件，写入类工具不会执行。
  - 权限与 DSH 保持一致：不另建权限体系。每个员工会话使用 DSH 原生 **权限预设**（沙箱模式 + 审批策略 ask/never），群设置「权限预设（DSH 原生）」列出当前 DSH 的 `read-only / workspace-write / danger-full-access` 等实时目录（与 DSH `/permission` 同一套 preset），选中后对本群员工下一次被唤起时应用到其 DSH Session；空值表示不覆盖，沿用各会话自己的 DSH 预设。
  - Crew 的写入类工具（`crew_memory_write`、`crew_init_project`、`crew_update_project_status`、`crew_create_issue`、`crew_append_decision`、`crew_upsert_project_task`、`crew_task_create`、`crew_task_update`）都经 DSH 的 `approval.request` 审批通道与 `ask/never` 策略：`ask` 时暂停并弹出「请求权限」卡片（允许一次 / 拒绝；仅本次、无“总是允许”），`never` 时 DSH 直接拒绝、不弹卡片；审计事件写入员工 DSH Session 日志。只读工具不需要审批。
  - AI 询问：新增 Crew 作用域工具 `crew_ask_user`，内部调用 DSH `userQuestions.ask` 原生询问通道；Host 注册 Crew 专属 answerer（仅接管 Crew 员工会话，其他 DSH 会话交还原生 answerer）。群聊卡片支持单选/多选/补充文字/跳过全部，回答后以结构化 JSON 返回模型；等待中可被取消。
- 状态与清理：待回答/待审批请求是进程内挂起项（不持久化，重启丢失、不会自动授权，与 DSH pending 语义一致）；房间「停止」或插件卸载会取消挂起项并清卡片。系统事件记录请求权限、允许一次/拒绝、超时、询问与回复（标准/详细档位可见）。
- **导入导出与 RS 旧员工适配（E7）**
  - 员工包/员工库导出升级为 `dsh-crew.employee/2` / `dsh-crew.library/2`：包含展示信息、人设、技能包、模型绑定、单份长期记忆（文本 + `memoryCapacity`）、头像与可选来源信息；白名单字段，**不含 id、密钥、会话、项目知识**。员工库「导出」「导出全部」即产出 v2 文件。
  - 导入兼容 v1/v2/纯数组/单员工对象与 RS bundle：Host 统一走 `library.importPackage`（`employee-format.js` 纯函数规范化）→ `library.import` → `MemoryStore.syncFromState` 物化记忆文件；同名自动 `（导入）` 不覆盖；逐项 `skipped` + `warnings`；记忆超声明容量自动扩容保留全部内容（≤200000，不截断），头像仅接受 `png/jpeg/webp/gif` base64 且 ≤2MB 字符；`library.preview` 可无副作用预览。
  - RS 旧员工适配：`scripts/import-rs.mjs` 只读取拷贝里的 `SOUL.md`、`MEMORY.md`/`memories/MEMORY.md`、一张 `avatar.(bin|png|jpg|webp)` 与 `digital-employees.json` 展示元数据；**不读** `config.yaml/auth.json/.env/USER.md/skills/sessions`；默认跳过 RS 锁定系统员工 `default/qingque`；RS 模型绑定留空（不迁移凭据，导入后灰显，需在员工库重新选择 DSH 模型）；`--dry-run` 预览、`--out` 生成可审查 bundle、`--api/--token` 可直接导入隔离 Host。详见 [docs/E7-IMPORT-EXPORT.md](docs/E7-IMPORT-EXPORT.md)。
  - 边界：真实 RS 数据只在本地 `.dev/seed` 拷贝上测试；仓库仅含合成夹具 `fixtures/rs-legacy-sample`；正式导入真实旧数据是后续/需确认动作。
- **群聊**
  - 房间列表、新建群聊向导（主题、绑定项目工作区、群规、显示档位、拉员工并填写群内责任定位）。
  - 聊天区：`@员工` / `@all` 点名；E3/E4 真实员工模式下回复由 DSH Agent 生成并带「DSH 会话」「工具 ×N」标记（E1 脚本回退模式仍带「演示回复」标记）；显示真实思考/工具调用状态与系统事件。
  - 显示档位（在群设置里切换，保存后生效）：
    - `简洁`：只显示最终回复 + 「正在输入」提示。
    - `标准`：显示思考/调用工具状态、最终回复与任务卡变更。
    - `详细`：额外显示真实工具调用摘要（如 `crew_list_project`）与等待审批提示；完整轨迹通过回复上的「DSH 会话」链接查看。
- **任务卡**：房间右侧任务板；创建、编辑、分配负责人、状态（待办/进行中/阻塞/已完成）、优先级；变更会写入房间系统事件，让所有成员下次被唤起时看到。
- **员工库**
- 员工卡片：头像、姓名、岗位、技能包、模型徽标、`记忆 used/capacity 字符`；模型不可用时头像置灰并显示「离线」与原因。
- 编辑抽屉：人设/性格（灵魂）、模型绑定（供应商/模型/推理强度）、技能包分配（带版本）、长期记忆文件（容量 + 单份文本 + 字符计数）、头像上传/底色选择。
  - 新建/删除员工；导出单个员工数据包、导出全部、从数据包导入（重复姓名自动加「（导入）」）。
- **项目**：E2/E3 Host 上显示真实 `.project/` 文件与群聊绑定（旧 Host 回退静态示例）。

## 安全测试方式（不碰日常 DSH）

开发实例与日常 DSH **完全隔离**：独立的 `DSH_HOME`（`dsh-crew/.dev/home`）、专用 profile（`crew-dev`）、独立端口（默认 `12741`）。不会修改 `C:\Users\Rolland\.dsh` 或正在运行的日常 DSH（`12740`）。

```powershell
cd E:\agentool\dsh-crew
npm run dev                 # 等价于 pwsh -NoProfile -File scripts\dev-instance.ps1 -Port 12741
# 或者直接：
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts\dev-instance.ps1 -Port 12741
```

脚本会：

1. 在 `.dev/home` 初始化/复用隔离 profile `crew-dev`（首次从 DSH 自带 web 模板创建）。
2. 把本仓库 `link:` 进开发 profile（只在开发 profile，不装进日常 profile）。
3. 构建 `lib/client.js`，然后启动隔离的 DSH Web 实例（`--no-open`）。
4. 在终端打印带令牌的地址，形如：

```text
dsh web: http://127.0.0.1:12741/?token=...
```

把这一整行地址复制到浏览器打开即可。首次打开隔离 profile 时，DSH 自己可能弹出「预览版说明」或「开始使用（登录/添加 API Key）」对话框，点「继续」或右上角关闭即可——这是 DSH 对空白 profile 的首次提示，与本插件无关；关闭后点击左侧 **Crew**。

停止：在运行脚本的终端按 `Ctrl+C`。开发数据重置：点 Crew 右上角「重置演示数据」（Host 模式下重置隔离开发实例的 `state.json`；演示模式下只重置当前浏览器数据）。

> 如果你打开页面时看到的是 `UI 演示 · 本地数据` 而想体验 Host 持久化：说明 12741 上跑的还是旧版 Host 进程，执行 `scripts\dev-instance.ps1 -Port 12741 -Restart` 重启开发实例即可（只影响隔离开发实例，不动日常 DSH）。

重复运行是安全的：

- 如果 `12741` 上已经有一个 Crew 开发实例在运行，脚本**会直接打印它的访问地址并退出（exit 0）**，不会再启动第二个进程抢占端口。
- 改了代码/想重启旧实例：加 `-Restart`（只停止命令行匹配 `--profile crew-dev --port <端口>` 的 Crew 开发进程；不会碰日常 `desktop` profile 的 DSH）。
- 如果目标端口被**其他**程序占用：脚本不会动它，会自动顺延选择一个空闲端口启动（日志名相应为 `dev-instance-<端口>.out.log`）。

脚本参数：`-Port 12742` 换端口；`-Restart` 重启已有 Crew 开发实例；`-Reinstall` 重新链接本仓库；`-SkipBuild` 跳过重新构建（改了 `src/client/` 后不要加，需重新构建并带 `-Restart` 启动）。

## 开发与验证

```powershell
npm run build      # 生成 src/client/avatars.generated.js（首次需要）+ lib/client.js
npm run backup -- backup --home .dev/e8-home --label before-upgrade  # E8 备份（list/verify/restore/status 见 docs/E8-RUNBOOK.md）
npm run reset-dev -- --home .dev/e8-home --dry-run   # E8 仅 .dev 隔离数据重置预览（--yes 才删除；保留 profiles/凭据/备份）
npm test           # 包清单/补丁/构建一致性/主题 token/夹具 + Host 领域/存储 + E2–E8 测试 + 审查修复与复核回归（101 项）
```

`npm run build` 执行 `node scripts/build.mjs`：把 `src/host/` 下的 Host ESM 模块（`index.js / domain.js / store.js / seed.js / catalog.js / project-format.js / project.js / workspaces.js / demo-workspaces.js / skills.js / memory.js / handoff.js / context.js / hitl.js / employee-format.js / crew-agents.js`）复制到 `lib/`，并把 `src/client/` 下的 `styles.js / api.js / core.js / rooms.js / people.js / projects.js / projects-host.js / usage.js / index.js` 与生成的 `avatars.generated.js` 串成 DSH Client 模块加载器格式（`window.__ModuleLoader__.load({ id: 'dsh-crew', factory ... })`），无额外打包依赖。

`npm run stage` 会把一份自包含的插件构建到 `.dev/e1-app`（被忽略）；也可以用 `node scripts/stage-app.mjs --out-dir .dev/e3-app` 构建独立测试包，在独立测试 profile/home/端口里验证，不干扰正在运行的开发实例/旧预览。

UI 交互回归（开发时使用，工具在 `.dev/test-tools`，不随插件发布）：使用真实 Edge headless（Playwright）访问隔离开发实例，覆盖「群聊回复/状态档位、任务卡创建与状态流转、员工置灰恢复、创建/导出/导入员工、新建群聊、项目预览、重置演示数据」，并断言无浏览器控制台错误。E3/E4 真实模式用 `e3-ui-check.mjs` 验证：真实员工回复带「DSH 会话」、工具轨迹弹窗、详细模式实时工具状态、live 模型目录下拉、offline 员工置灰、运行故障置灰与恢复；均 0 console errors。真实模型 API 走查脚本：`e3-turn.mjs`（单轮/工具调用）、`e3-all.mjs`（@all 并发 + 上下文）、`e3-queue.mjs`（同员工排队）、`e3-cancel.mjs`（取消 + 恢复）、`e3-models.mjs`（live 目录）。

真实模型配置说明：E3/E4 测试实例 `.dev/e3-home`、profile `crew-e3`、端口 `12744`（`.dev/start-e3.ps1`）使用本机 DSH 已配置的模型供应商/凭据，用来跑真实员工；模型目录在页面加载时从 `/dsh-crew/api/models` 读取。普通开发实例若没有配置可用模型，员工会全部置灰（这是真实的模型可用性反馈，不会回退到假回复——只有旧 E2 Host 才回退脚本演示）。

## 目录

```text
lib/                    构建产物：Host 模块（index/domain/store/seed/catalog/project*/workspaces/demo-workspaces/skills/memory/handoff/context/hitl/employee-format/crew-agents）+ DSH Client 模块 client.js
src/host/               Host 源码：领域命令、JSON 持久化、种子、模型目录、HTTP 路由
  project-format.js     YAML 子集/frontmatter 解析、默认 README、SUMMARY 生成
  project.js            ProjectKnowledge：安全路径解析、读写、结构化操作、规则校验
  workspaces.js / demo-workspaces.js  隔离演示工作区根与 fixtures 复制（不覆盖已有文件）
  skills.js             内置演示技能包正文（E3 专属按员工分配；由 crew_skill 加载）
  memory.js             E5 员工长期记忆：字符计数/容量校验、每员工一份 Markdown 记忆文件、状态镜像与清理
  handoff.js            E6 自动接棒常量、轮数/深度上限、AI 回复 @提及解析（忽略引用块与 @all）
  context.js            E6 房间增量格式化与确定性上下文压缩（摘要 + 最近消息保留预算）
hitl.js               E6.5 人工响应等待/超时助手、问题回答规范化（过滤选项/补充文字）
employee-format.js    E7 员工包 v2 构建/兼容解析/RS 适配/预览（Host 与 CLI 共用的纯函数）
  crew-agents.js        E3/E4 编排：DSH Agent 创建/恢复、人设/技能/工具作用域、实时模型目录、队列/取消、上下文增量、Crew 工具、DSH 会话轨迹
  index.js              可选注入 webServer 注册 /dsh-crew/api/*（state/models/command/projects/project/project/file/session-trace）
src/client/             客户端源码（React.createElement，无 JSX/打包依赖）
  api.js                Client ↔ Host API 适配（/state、/models、/command、/session-trace 等，带超时与错误处理）
  styles.js             仅使用 --dsw-alias-* 主题 token 的组件内样式
  core.js               演示数据、模型目录、纯函数、图标、弹窗等公共组件
  rooms.js              群聊：房间列表、聊天区（真实状态/停止/DSH 会话链接）、任务板、成员、设置、新建群聊/任务卡弹窗、DSH 会话轨迹弹窗
  people.js             员工库与编辑抽屉
  projects.js           项目与 .project/ 只读预览
  projects-host.js      E2 Projects 视图：真实 .project 读写、初始化、结构化操作弹窗
  usage.js              E6 用量统计视图（总览 + 按员工 / 按群聊）
  index.js              App 状态与动作（实时模式轮询、取消、轨迹弹窗、live catalog 启动注入）、第一层错误边界、DSH slots 注册
fixtures/avatars/       4 位演示员工的压缩头像（来自 RS 测试数据）
fixtures/demo-projects/ 两个演示项目的 .project/ 初始文档（首次启动复制到隔离 crew-workspaces）
fixtures/rs-legacy-sample/ 合成 RS 旧员工夹具（无真实个人数据）
assets/icon.svg         插件图标
locale/                 中英文插件清单文案
docs/PLAN.md            需求口径、决策与阶段任务列表
docs/DETAIL.md          插件详情页文档
docs/DEVELOPMENT.md     架构、API/数据/DSH 集成约定、测试地图、已知限制、代码审查清单
docs/E7-IMPORT-EXPORT.md  E7 v2 包格式/RS 映射/CLI/安全不变量
docs/E8-RUNBOOK.md       E8 备份/恢复/升级/开发数据重置/真项目接入与 dogfood 记录
scripts/dev-instance.ps1 隔离开发实例启动脚本
scripts/import-rs.mjs    E7 RS 旧员工快照白名单读取/预览/转 bundle/导入 Host
scripts/data-backup.mjs  E8 备份/校验/恢复/状态（带 SHA-256 清单的目录快照）
scripts/reset-dev-data.mjs E8 仅限 .dev 的隔离数据一键重置（保留 profiles/凭据/备份）
tests/                  结构检查 + Host 领域/存储 + E2 项目知识/安全/结构化操作 + E3/E4 编排测试 + E5 记忆容量/文件/隔离/迁移测试 + E6 自动接棒/压缩/用量测试 + E6.5 HITL/权限/超时测试 + E7 导入导出/RS 适配/CLI 安全测试 + 审查修复/复核回归 review-batch1..5 与 E8 备份/重置/项目接入测试（node --test，101 项）
```

## 数据与隐私（原型阶段）

- 演示数据：Host 模式下在隔离开发实例的 `$DSH_HOME/dsh-crew/state.json`；员工长期记忆文件在 `$DSH_HOME/dsh-crew/memories/<employeeId>.md`；项目知识文件在 `$DSH_HOME/crew-workspaces/<项目>/.project/`（开发实例都位于 `dsh-crew/.dev/<home>/` 下）；回退演示模式下在浏览器本地。4 位演示员工（优菈、银狼、派蒙、薇薇安）的人设/记忆仅为精简演示内容，头像为 RS 测试头像压缩副本。**不会读写 D:\workspaces 等真实项目目录。**
- `fixtures/` 与 `src/` 中**不包含**任何 API 密钥、会话日志、项目知识或 RS 原始记忆全文；原始参考副本只放在被 `.gitignore` 忽略的 `.dev/seed/`。
- E3/E4 真实模式下，员工回复/工具调用由真实 DSH Agent 调用员工绑定模型生成；模型/工具/会话绑定数据在隔离 `$DSH_HOME/dsh-crew/` 下（12744 预览用 `.dev/e3-home`，整个 `.dev/` 被 `.gitignore` 忽略）。E1 回退模式的演示回复仍由脚本生成。向模型发出的内容包括：该员工人设、已分配技能、房间规则/成员、房间增量消息、项目摘要，以及模型调用工具时的参数；不会把密钥发送给模型。
- 模型调用会消耗你在本机 DSH 中配置的模型额度（真实测试轮次均有记录），可在不使用最新预览时停止对应后台实例；不影响日常 12740。当前干净验收预览在 **12749**（`.dev/review2-app` / `.dev/review2-home` / `crew-review2`，日志 `.dev/logs/review2-instance.out.log`，已重置种子并含「团队项目」侧栏）；E8 真项目 dogfood 预览在 **12750**（`.dev/e8-app` / `.dev/e8-home` / `crew-e8`，日志 `.dev/logs/e8-instance.out.log`，保留真实项目副本对话与已校验备份）。审查修复与 E8 只使用隔离 `.dev`，未触碰真实 RS 数据、真实用户项目和日常 12740。

## 下一步（非本阶段）

E1 至 E8 开发阶段均已完成：E7 代码审查 27 项及复核报告 9 项边界全部修复；E8 完成备份/恢复/升级/重置脚本、项目工作区接入与真实项目副本 dogfood；左侧工作区新增原生风格「团队项目」入口与目录选择器，群聊 UI 参考 Ravendell Studio（成员栏、DSH 登录头像、马卡龙图标色）。用户已确认群聊真实调用 Godot 生成可用 demo，并将复核代码后执行正式安装与回滚验证；双 Host 并发写 state.json 已验证（`tests/concurrency.test.mjs`，`npm test` 101/101；代码审查复审的慢写入锁所有权、备份并发清理与 outDir 源内拒绝修复及回归均已补齐），发布前文档与 `memoryVersion` 示例已统一。当前仍未安装进日常 `desktop` profile，未触碰日常 12740。详见 [docs/PLAN.md](docs/PLAN.md)、[docs/E8-RUNBOOK.md](docs/E8-RUNBOOK.md) 与 `E:\agentool\dsh-crew-E7-Fix-Report.md`。
