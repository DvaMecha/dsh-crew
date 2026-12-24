# 普通 DSH 会话选择 AI 员工（第一阶段）

> 状态：代码已实现并完成自动化测试与隔离实例验证（`crew-verify`，独立 `DSH_HOME` / profile / 端口）。本阶段**没有**写入日常 Desktop profile。普通会话中的个人记忆按已确认范围**只读**。

## 1. 用户可见行为

1. 在 DSH 原生「新会话」页面选好 workspace 后，工作区与模式控件右侧出现「AI员工」头像组，只列出当前 Crew 员工库里的有效员工。
2. 点击员工头像后，界面调用 DSH 官方 `agentPresets.select(sessionId, presetId)`，在**同一个原生空白 Session** 上提交 preset：
   - 原生 preset 标签立即显示「AI员工 · 姓名」；
   - 头像控件显示选中态、`已选：姓名` 和「普通对话」清除按钮；
   - 未发送的草稿、引用和附件留在原 Session，不跳转、不丢稿；
   - 发送过程中控件禁用；首条消息启动后，按 DSH 原生行为 New Session 头像控件收起，会话页头持续显示「AI员工 · 姓名」，Host 侧原生 registry 锁定并拒绝切换（`agent-preset/locked`）。
3. 点击「普通对话」会选回一个健康的普通 preset（优先默认普通模式，否则 `standard` 或第一个可用普通模式），不会误选员工预设。
4. 清空后恢复该原生普通 preset 的完整行为；员工会话不再有员工段落或员工工具。

DSH 原生新会话本身要求先选择 workspace（未选时输入框不可用），因此头像组只在存在已绑定 workspace 的空白 Session 上显示。员工会话在无 workspace 的情况下仍可装配人设、记忆、技能工具并对话（Host/程序化路径）；项目工具会明确报告项目知识不可用。

## 2. Host 装配

实现位于 `src/host/employee-session.js`，由 `src/host/index.js` 在 `agentPresets`、`systemPrompt`、`tools` 可用后安装。

### 2.1 动态原生 preset

- 每次拉取员工列表（`GET /dsh-crew/api/employee-sessions`）会串行刷新原生 `AgentPresetRegistry` 定义。
- preset id 为 `crew-employee-<员工 id 的 UTF-8 hex>-<createdAt>`。`createdAt` 防止删除后用同一 id 重建的员工被旧 Session 静默继承；种子 id 和手工/混合大小写 id 都支持。
- 定义只有显示元信息和 `plugins: []`。不把 Crew 房间、任务、消息、群规或 room workspace 作为 preset 子插件挂载。
- `/employee-sessions` 只返回 `{ presetId, name, title, avatar, color }`，头像经过协议/大小校验，绝不返回 `soul`、`memory`、`skillTags`、模型或凭据；响应为 `Cache-Control: no-store`，仅 GET。
- 未变化的员工不重复注册；姓名/岗位变化会为新会话更新原生定义。运行时保留定义以避免旧 Session 静默换角；员工被删除后旧绑定立即移除人设/工具，`agent/pre-step` 拒绝继续，新绑定也会失败关闭。

### 2.2 精确的 Agent 作用域

- 在 `agent/created`（DSH 串行且等待完成）读取实时状态，为员工 Agent 注册员工段落和四个工具到**该 Agent 自己的** `systemPrompt` / `tools` 作用域，并保存清理 disposer。
- 原生 `agentPresets.select` 可在首轮前重组合并已有空白 Agent；插件监听官方 `agent-preset/selected`，用最近一次 roster 刷新得到的档案快照**同步**安装/移除作用域。头像选择器在提交前会再拉取一次 roster，保证新绑定使用最新档案，也让 `select()` 返回时首条消息所需的人设、记忆、技能工具已经就绪。
- `agent/pre-step` 只作 fail-closed 守卫：AgentLoop 在该事件前就已捕获工具并装配 system prompt，因此当实时组合是员工 preset 但作用域尚未匹配时直接 `reject`，不会在缺少员工身份的情况下继续请求。
- 只认实时 `registry.composedPreset(agent.ctx)`，不拿 Session 上可能滞后的 header/durable projection 决定作用域。`agent/disposed`、切换 preset、员工删除和服务卸载都会移除段落/工具；重复触发用版本令牌防止旧异步安装覆盖新状态。

### 2.3 首轮内容

员工段落在首次绑定/重选时快照以下个人档案：

- 姓名、岗位、人设全文（不插值模板变量）；
- 该员工自己的长期记忆（只读快照）；
- 技能标签与技能工具使用说明；
- 明确声明：这是普通 DSH 对话，不继承任何 Crew 成员、群规、消息、任务卡或房间项目路径。

已绑定且进行中的会话保持快照；工具读取实时校验员工仍存在并绑定正确，`crew_employee_memory_read` 每次从 store 读取最新记忆。档案修改在刷新员工列表并**新建绑定/新建会话**时生效。

### 2.4 工具

| 工具 | 行为 |
| --- | --- |
| `crew_employee_memory_read` | 读取当前所选员工的最新个人长期记忆，只读。 |
| `crew_employee_skill_search` | 合并 DSH 技能目录与 Crew 内置/自定义技能，只保留允许模型调用的条目；按任务关键词及员工岗位/标签排序。用户专属（`modelInvocable !== true`）原生技能会被排除，包括同名覆盖 Crew 技能的情况。 |
| `crew_employee_skill_load` | 按名加载模型可调用的 DSH 技能正文或 Crew 技能正文；用户专属/仅人工技能拒绝加载。 |
| `crew_employee_project_read` | 只读当前 Session 工作区 `.project/` 内相对路径，默认 `SUMMARY.md`，单次正文最多返回 30,000 字符并标注截断。 |

技能查询以当前 Agent 为观察 scope，并使用 DSH 原生技能发现相同的 cwd/host 语义。远程执行主机上的技能仍按其 host 查询；本机项目读取器不冒充远程文件系统。

### 2.5 项目知识边界

- 项目读取不查 `room.workspacePath`，也不使用员工历史项目。
- Session 必须在 header 中显式拥有绝对 `cwd`，才会进入项目读取；workspace 根优先取 `workspaceFiles.scopeOf(agent.id)` 的实时值（可反映 worktree/sandbox root），否则回退 Session header `cwd`。
- 实际读取复用 `ProjectKnowledge.readFile`：只允许 `.project/` 真实目录内的相对普通文件，拒绝绝对路径、`..`、空片段、冒号、链接/目录联接逃逸和超大文件。
- 工作区位于远程执行主机（`workingDirectory.host(session)` 存在）时明确拒绝本地文件读取，不拿本机同名路径冒充远程工作区。
- 无 workspace 或 `.project` 未初始化时返回面向普通对话的说明，仍可继续聊天；项目正文不会写入个人记忆，本阶段也没有员工记忆写入工具。

## 3. 第一阶段范围与已知限制

- **记忆只读**：按已确认的第一阶段范围，共享读取员工个人长期记忆；未添加普通会话的记忆写入。未来若加入写入，必须走 DSH 正常审批/授权与现有 `employee.memory.set` 容量、版本/时间戳乐观并发校验，不能绕过。
- **最小员工组合**：员工 preset 是独立 `plugins: []` 组合，只由 Host 注入个人能力。它不继承 `standard` 的 shell/文件编辑等完整工具链，也不继承 `chat` 的 `complete: true` 人设。隔离实例中实际可见的是四个员工只读工具加 Host 级工具（如当前环境提供的 `cua_run_code`）。没有静默提升为完整编码工具权限。
- **普通会话不创建 Crew Room/Agent**：不调用 `CrewOrchestrator`，不读写群聊/房间上下文，也不改动原群聊员工绑定。
- **原生生命周期**：preset 提交、锁定、恢复仍归 DSH 原生 registry；员工会话使用原生 Session、原生 New Session hero 控件和原生消息界面。
- **未部署到日常 profile**：验证只在隔离实例进行，没有提交、推送、发布或重启日常 DSH 服务。

## 4. 验证

自动化：

```powershell
npm run build
node --test tests/employee-session.test.mjs
npm test
git diff --check
```

`tests/employee-session.test.mjs` 覆盖：

- roster 脱敏/头像颜色校验、种子与混合大小写 id、稳定 key 与改名/删除/重建 fail-closed；
- 首轮人设/记忆/标签/技能工具、错误员工隔离、实时记忆读取与快照语义、用户专属技能排除；
- 原生重组合同步安装/移除、普通模式清理、`agent/pre-step` 不匹配拒绝、销毁清理；
- 当前 workspace `.project` 切换、遍历/绝对路径拒绝、无 workspace、未初始化 `.project`、远程主机 fail-closed 与技能 host 选项；
- GET-only roster 路由；
- 用真实客户端组件逻辑验证同 Session 选择、选中/清除反馈、锁定禁用、删除后拒绝选择、普通模式回退。

隔离真实 DSH（`crew-verify`，端口 12741，独立实例，无外部真实模型调用；首轮请求仅发往本机 `127.0.0.1:18181` 的验证 stub）还验证了：

- 原生 New Session 显示员工头像，点击优菈后原生标签变为「AI员工 · 优菈」、选中态/已选/普通对话出现；
- `crew-verify` 的 Host 实时 Agent 提示装配包含员工人设、岗位、标签、记忆快照与四个工具；工具 schema 已进入渲染工具列表，无任何 Crew 房间/任务工具；
- 实际调用 `crew_employee_memory_read` 得到空记忆；通过 Crew 命令写入隔离实例记忆后，工具立即读到新值，而已有 Agent 的提示仍是旧快照；重新选择后新提示包含更新后的记忆；
- `crew_employee_skill_search` 在真实实例返回 Crew 与 DSH 可模型调用技能，`crew_employee_project_read` 对当前默认工作区未初始化 `.project` 给出明确不可用信息，并拒绝 `../` 遍历；
- 点击「普通对话」后实时 Agent 回到 `standard`，员工段落与四个工具消失；草稿在清除、重选过程中保持不变；同浏览器刷新和隔离服务重启后，已选择员工的 Session 恢复为同一员工与同一作用域。
- 在首轮实际发送 `DRAFT_KEEP_员工测试` 后，stub 捕获的**第一次模型请求**中：system prompt 已包含「你是 AI团队员工「优菈」」、岗位、完整人设、技能标签与更新后的个人记忆标记；模型可见工具恰为四个员工只读工具和 Host 级 `cua_run_code`，没有任何 Crew 群聊/任务工具；助手回复正常显示在原生会话中。
- 该轮完成后，隔离服务重启并由同一浏览器重开该 Session：页头与实时 Agent 仍为优菈，员工段落（含记忆标记）和四个工具均恢复；在隔离探针中再次调用原生 `agentPresets.select(..., "standard")` 返回 `agent-preset/locked`，组合与工具未改变。
