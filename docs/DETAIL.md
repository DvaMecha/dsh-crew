# DSH Crew · 一人公司

把 DeepSeek Harness 变成一个「一人公司」工作台：全局员工库、按任务临时拉起的群聊小组、以及留在项目工作区 `.project/` 里的项目知识。

## 当前版本：E1 持久化 + E2 项目知识 + E3 真实员工 + E4 群聊编排 + E5 长期记忆文件 + E6 自动接棒/压缩/用量 + E6.5 人工询问与权限 + E7 导入导出/RS 旧员工适配（v0.1.0）

- 侧边栏「Crew」入口与主面板：群聊、员工库、项目、用量四个视图。
- Host 持久化：员工、房间、消息、任务卡通过 `/dsh-crew/api/command` 写入 `DSH_HOME/dsh-crew/state.json`（原子写入、串行提交、刷新/重启恢复、损坏自动备份重播种）；顶栏显示 `Host 持久化 · 本地`。Host API 不可用时自动回退到浏览器演示数据，界面不白屏。
- 项目知识（E2）：`Projects` 视图真实读写群聊绑定工作区下的 `.project/`；支持初始化（默认 README 编辑规则 + SUMMARY.md）、编辑文本文件、新建 Issue、追加决策/取代旧决策、新建任务文件、同步摘要；决策正文只追加、SUMMARY.md 工具生成不可手改、路径限制在 `.project/` 内并拒绝符号链接逃逸。演示工作区在隔离的 `$DSH_HOME/crew-workspaces/` 下，不会触碰真实项目。
- 真实员工（E3/E4）：每位员工在每个群聊里有独立 DSH Agent 与持久 Session（重启 resume，同会话延续）；按员工绑定使用 DSH 实时模型目录中的模型，人设/岗位/群规注入专属 system prompt，技能包按员工隔离（关闭全局 `skill`，仅 `crew_skill` 可加载已分配技能包）；模型不在目录或运行时调用故障时头像置灰并提示原因，重试成功/保存后恢复；支持停止本轮工作。
- 群聊：房间列表、新建群聊向导、聊天区（@ 姓名/成员 id/@all，引用块内 @ 不唤起；真实员工回复带「DSH 会话」「工具 ×N」；简洁/标准/详细档位）；同一员工排队串行、不同员工并发；每员工按 cursor 注入房间上下文增量与项目摘要；右侧任务卡/成员/设置。
- 真实工具：`crew_skill`、`crew_list_project`、`crew_read_project`、`crew_init_project`、`crew_update_project_status`、`crew_create_issue`、`crew_append_decision`、`crew_upsert_project_task`、`crew_task_list`、`crew_task_create`、`crew_task_update`；员工可真实维护 `.project/` 与任务卡，工具调用和最终回复落盘；「DSH 会话」链接打开真实 DSH Session 日志轨迹（用户/助手/工具调用与结果）。
- 员工长期记忆（E5）：每位员工一份容量受限的记忆文本/文件（默认 4000 字符，可在编辑抽屉调整 100–200000），不再是条目列表；Host 模式文件位于 `$DSH_HOME/dsh-crew/memories/<employeeId>.md`。员工通过 `crew_memory_read` / `crew_memory_write`（`replace` 全量重写/整理 或 `append` 追加）自主维护，超容量直接拒绝且不截断；记忆全文作为 `dsh-crew:memory` 注入本人 Agent 作用域，其他员工不可见，也不进项目 `.project/`。人工可在员工抽屉查看/编辑文本、调整容量，卡片显示 `记忆 used/capacity 字符`。旧条目数组与旧导出包自动合并迁移。内置技能包带 v1.0.0 版本标识。
- 自动接棒（E6）：员工最终回复中的 `@同事姓名` / `@成员id`（忽略引用块，不响应 `@all`）会自动触发下一位员工；每个用户消息链路有总轮数上限（群设置 1–12，默认 6，含最初点名）、深度上限 4 次接棒，同一员工同一链路只自动接棒一次（防循环），被跳过时写系统事件。群设置可开关自动接棒；聊天头部显示 `自动接棒 · N 轮`。房间增量超预算时自动压缩较早消息为确定性摘要，最近消息完整保留。每次到达模型调用的运行累计 token/耗时到用量统计，「用量」视图展示总览与按员工/群聊明细。
- 人工询问与权限（E6.5）：群设置「人工响应等待（秒）」（默认 120，0–1800，0=一直等待）控制 AI 询问与权限请求等待上限；询问超时以未回答错误返回给模型（不视为同意），权限请求超时按拒绝（fail-closed）处理。权限与 DSH 一致：员工 DSH Session 使用 DSH 原生权限预设（`read-only / workspace-write / danger-full-access`，与 `/permission` 同一套），群设置可指定应用本群员工；Crew 所有写入类工具经 DSH `approval.request` 审批通道，`ask` 时在群聊弹「请求权限」卡片（允许一次 / 拒绝，无总是允许），`never` 时直接拒绝不弹卡，审计写入员工 DSH Session；AI 询问用 `crew_ask_user` 走 DSH `userQuestions.ask` 原生通道并在群聊卡片作答（选项/多选/补充/跳过全部）。挂起请求是进程内状态，重启丢失且不会自动授权；「停止」会取消当前房间的挂起请求。
- 任务卡：创建、分配、状态流转、优先级、关联消息；状态变更写入房间系统消息。
- 导入导出与 RS 旧员工（E7）：员工包/员工库导出为 `dsh-crew.employee/2` / `dsh-crew.library/2`（展示信息、人设、技能、模型绑定、单份记忆文本+容量、头像、可选来源；白名单，不含 id/密钥/会话/项目知识）；导入兼容 v1/v2、数组、单员工与 `ravendell-studio.employees/1` RS bundle，Host 经 `library.preview`（预览）/`library.importPackage`（导入并物化记忆文件），逐项 warnings/skipped、容量不足自动提高不截断、头像白名单≤2MB 字符、同名自动 `（导入）`；`scripts/import-rs.mjs` 从复制的 RS 快照白名单读取 `SOUL.md`/`MEMORY.md`/头像/展示元数据（默认跳过 `default/qingque`、不读配置/凭据/USER.md/技能/会话），RS 模型留空待重新绑定，支持 `--dry-run/--out/--api+--token`。规范见 `docs/E7-IMPORT-EXPORT.md`。
- 员工库：员工卡片、模型不可用置灰、编辑抽屉（人设、模型、技能包、记忆、头像上传）、新建/删除、导入/导出演示。
- 项目：`.project/` 目录概览与编辑规则只读展示。

## 重要限制

- E3/E4 真实模式下会调用 DSH 模型目录里的真实模型并消耗额度；模型目录随页面加载读取，运行时故障以 `state.runtimeFaults` 置灰并在重试成功后清除。**不读写真实用户项目目录**（项目读写仅限隔离 DSH_HOME 内的演示工作区）。
- Host 模式下数据保存在隔离开发实例的 `DSH_HOME/dsh-crew/state.json`；回退演示模式下保存在当前浏览器 origin 的 localStorage。右上角「重置演示数据」可恢复初始种子。
- 旧 Host（无 `/models`）或 Host API 不可用时自动回退 E1/E2 的脚本演示；E3/E4 真实实例不脚本回退。
- E7 导入导出：真实 RS 旧数据的正式导入尚未执行，需单独确认并确保拷贝含 `digital-employees.json`；RS 头像以原始 JPEG base64 存入 state/导出（≤2MB data URL，批量大图受 4MB 请求体限制，未压缩）；RS `USER.md`/技能包/模型凭据明确不迁移；客户端 demo 回退的导入适配是 Host `employee-format.js` 的轻量镜像，需保持同步；UI 目前无批量导入预览弹窗（可用 Host `library.preview` 或 CLI `--dry-run`）。
- `.project/tasks/` 与群聊任务板任务卡仍为两套存储，未自动双向同步。技能包只内置 v1.0.0 版本，外部 SKILL.md 安装/升级暂未实现。
- E6 自动接棒只在一次人类消息链路内生效（受轮数/深度/防循环限制）；不响应 AI 回复中的 `@all`。重启不会恢复未完成的自动接棒队列（消息、绑定、DSH Session 与用量已持久化）。上下文压缩为确定性提取式摘要，不额外调用模型。
- E6.5 挂起的人工询问/权限请求是进程内状态：重启后消失，不会自动授权也不会自动回答；待回答的请求需重新触发。权限请求仅一次性决定（DSH 不提供 Crew 的 always-allow/记住选择），`never` 审批策略下 Crew 写入工具直接拒绝；群权限预设只在员工下一次被唤起时应用到 DSH Session。Crew 员工没有内置 `ask_user_question` 工具，改用 `crew_ask_user` 接入同一个 DSH 询问通道。
- E7 代码审查修复（2026-12-20）：审查报告 R01–R27 共 27 项全部修复，测试 85/85；包括权威项目 ID/不覆盖、记忆追加原子合并与乐观版本、损坏恢复先备份并保护记忆/未知版本/读取失败 fail-closed、重置/卸载 epoch 隔离、持久化 rev、工作区改绑新会话、显式执行模式（/models 失败不再回退脚本）、权限与技能隔离初始化 fail-closed、并发接棒预算、非完成回合不触发接棒、只读轨迹、游标交付时提交、最长 token 提及、轮询断线退避与待答卡恢复、严格导入版本/类型校验、Host 4MB 实际字节上限、空模型目录编辑、发送/保存失败保留草稿、长消息头尾截断语义、历史 memoryUpdatedAt 保留与 Windows junction 拒绝码统一。开发契约见 docs/DEVELOPMENT.md §10 与 docs/E7-IMPORT-EXPORT.md，完整验收记录见仓库外 E:\agentool\dsh-crew-E7-Fix-Report.md；最新干净验收预览 12749。
- 复核修复第二轮（2026-12-20，对照 E:\agentool\dsh-crew-E7-Fix-Verification.md）：首轮复核 18 闭环/7 部分/2 未闭环，随后 9 项边界全部补修：R11 暂存目录改为 v2 marker+外部注册表+精确清单，物理 .dev 拒绝 junction、伪造 marker/未知哨兵不删除；R02 显式 ID trim 归一 + OS 临时目录跨进程文件锁覆盖权威扫描→分配→wx 创建→SUMMARY，创建摘要失败回滚新文件；R03 项目协调器缺失/抛错/非数组时改绑/新建带绑定 503 fail-closed，普通保存仍可用；R04 saveFile/init/sync/modal 捕获发起代次+唯一保存 token，A→B→A 旧回包不作用于新编辑；R05 memoryVersion + 逻辑单调 memoryUpdatedAt，冻结时钟旧替换/旧草稿 409 memory_conflict；R08 无 workspaceKey 旧绑定一律不 resume，新建会话并写可见迁移说明；R09 未知 Host 活动回合可轮询且仍不脚本回复，聊天提示明确“执行方式未知”；R18 applyHostResult 未接受旧低 rev idle 不停止轮询；R24 保存期间新修改保留（记住已创建 id，下次更新同一实体不重复），任务/员工超时读 /state 对账确认已落库后关闭。npm test 90/90；隔离 Edge 复核脚本 review-recheck-r04/r09/r18/r24.mjs 全部通过；最终契约见 docs/DEVELOPMENT.md §10.1。
- 模型目录热刷新（2026-12-20 用户反馈）：独立隔离 profile 登录 DeepSeek 账号后，Host /models 实时返回 deepseek-account 账号模型（deepseek-flash / deepseek-v4-pro）。CrewBootstrap 初始拉取后在面板可见期间每 3 秒轮询 /models，focus/visibility 立即刷新；员工库「刷新模型」与编辑抽屉「刷新模型目录」可手动刷新并 toast 确认。刷新不重置 Crew 状态或编辑草稿；目录为空时打开的新员工抽屉在登录后自动选中首个可用账号模型；已有员工/已保存未绑定员工不会被自动改绑。
- E8 真项目试用与加固（开发阶段完成，未安装进日常 profile）：新增 `scripts/data-backup.mjs`（backup/list/verify/restore/status，SHA-256 清单目录快照；restore 必须 --yes 且保留旧数据为 dsh-crew.pre-restore-*）、`scripts/reset-dev-data.mjs`（仅仓库 .dev 隔离 home，保留 profiles/凭据/备份，拒绝 junction/外部路径）、`Host project.register` + 项目页「添加工作区」（可先登记真实项目目录再初始化 .project/创建群聊，重复路径合并，未登记路径仍 403）；`tests/e8.test.mjs` 4 项，`npm test` 94/94。真实项目副本 dogfood：UI 添加真实项目副本 `crew-dogfood` → 初始化 `.project` → 建群 `E8 真项目小组` → 真实 DSH Agent（deepseek-account，emp-eula）约 3s 回复确认项目名与联调已连通；修复 Windows 路径导致项目 id 被截断为整段路径的缺陷；备份校验 6 文件/63,532 字节通过。详见 `docs/E8-RUNBOOK.md`。

- 团队项目交互升级：独立区域标题「团队项目」；项目行使用 DSH 原生 folder-open/folder-close 图标（蓝色），群聊行使用原生 users 图标（绿色）并按原生树缩进 12px；悬停/聚焦项目行 swap 为原生三角箭头与「…」菜单、「+」新建群聊按钮；支持展开/收起（localStorage 持久化）；菜单含重命名（行内输入，Host project.rename 落库）、在文件夹显示（Host project.reveal 校验已登记路径后调用系统文件管理器，单参数无 shell）、项目资料库（打开 Crew 项目视图并选中该工作区）；「+」打开新建群聊并预选该项目。回归 review-team-projects.mjs 通过，npm test 94/94。
- **目录选择器（2026-12-20 用户反馈）**：团队项目标题右侧新增原生 `project-add` 图标按钮；与项目页「添加工作区」一起改为 DSH 官方 `ctx.uiWorkspace.pickDirectory()` 目录选择（不再手填路径）；选中目录后 `project.register` → 打开项目资料库定位；取消无操作、已有项目合并、无效目录明确错误。浏览器 `review-team-picker.mjs` 通过。

- **群聊 UI 升级（2026-12-20）**：参考 Ravendell Studio 重做群聊 UI（成员头像竖栏、行内头像消息头、马卡蓝/桃气泡与圆角输入卡、马卡龙浅色图标）；用户头像与名称来自 DSH 已登录账号（accountUi）；插件左侧原群聊列表改为成员栏（38px 圆形头像 + 底部虚线「+」），右侧「成员」Tab 与设置里的成员管理移除，添加成员通过弹窗搜索连续添加、成员头像 hover × 可移出。浏览器 review-group-chat.mjs 通过，npm test 94/94。发布前待办见 PLAN。
