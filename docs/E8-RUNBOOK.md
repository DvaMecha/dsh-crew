# E8 ～ 真项目试用与加固（运行手册 / 备份恢复与升级 / Dogfood 记录）

> 状态：**E8 开发阶段已完成**（2026-12-20）。已交付备份/校验/恢复/状态检查脚本、隔离开发数据一键重置脚本、真项目工作区接入（`project.register` + 项目页「添加工作区」）、隔离真实项目副本 dogfood。**尚未安装进日常 `desktop` profile**（正式安装是单独一步，须验收后明确同意）；真实模型完整工具/HITL/停止/重置冒烟仍保留为待办。

## 1. 数据边界

一个 Crew Host 的用户数据在 `DSH_HOME/dsh-crew/`：

| 路径 | 内容 | 是否在 Crew 数据备份内 |
|---|---|---|
| `state.json` | 员工、群聊、消息、任务卡、用量、`_rev`、`recovery` 等 | ✅ |
| `memories/<员工id>.md` | 员工独立记忆文件 | ✅ |
| `agent-bindings.json` | Crew 房间/员工 → DSH Session 绑定、游标、workspaceKey | ✅ |
| `state.json.corrupt-*.bak` / `*.pre-restore-*` | 损坏恢复/恢复旧数据备份 | 若位于数据目录内会被一并复制；建议保留 |
| `DSH_HOME/dsh-crew-backups/<时间戳>[-label]/` | `data-backup.mjs` 生成的备份目录（`manifest.json` + 数据文件） | ❌（备份的备份，独立保存） |
| `DSH_HOME/profiles/<profile>/`、`.credentials.yaml` | DSH 插件配置、模型账号/登录凭据 | ❌（由 DSH 自己管理；升级前单独备份 profile） |
| `DSH_HOME/sessions/`、`storages/` 等 | DSH 会话历史/存储 | ❌（DSH 自己管理） |
| 项目工作区里的 `.project/` | 项目知识文件（真实项目目录内） | ❌（应随该项目自身做版本控制/备份） |

**备份不是加密压缩包**：它是带 SHA-256 清单的目录快照；请把备份目录放在受保护位置，不要提交到仓库或发送给不可信对象。

## 2. 备份 / 校验 / 恢复 / 状态脚本

脚本：`scripts/data-backup.mjs`（或 `npm run backup -- <子命令>`）。所有命令在仓库根目录执行。

```powershell
# 备份当前数据；默认写到 <DSH_HOME>/dsh-crew-backups/<UTC时间戳>[-label]/
node scripts/data-backup.mjs backup --home .dev/e8-home --label before-upgrade

# 校验：逐文件核对清单的大小 + SHA-256；缺失、篡改、清单外多余文件全部拒绝
node scripts/data-backup.mjs verify .dev/e8-home/dsh-crew-backups/20261220T121449Z-e8-dogfood

# 列出备份并逐个校验
node scripts/data-backup.mjs list --home .dev/e8-home

# 只读查看当前状态版本/rev/条目/记忆/绑定数
node scripts/data-backup.mjs status --home .dev/e8-home

# 恢复（必须先停止使用该 DSH_HOME 的 DSH 实例；必须显式 --yes）
node scripts/data-backup.mjs restore .dev/e8-home/dsh-crew-backups/20261220T121449Z-e8-dogfood --home .dev/e8-home --yes
```

安全不变量：

- `backup`：源目录 `<home>/dsh-crew` 必须是真实目录；**创建输出目录前按物理路径拒绝 `--out` 等于源目录/其后代/经 junction 别名的后代（`backup_output_inside_source`）**；输出目录用 `mkdtemp` 原子生成唯一临时目录，失败只清理本次创建的 temp，成功 rename 后不清理；同秒/同名并发发布不覆盖（rename 冲突自动 `-2/-3…` 重试）；递归发现符号链接/目录联接/特殊文件直接拒绝，不跟随；写 `manifest.json` 后原子 rename 为备份目录；清单含 `kind/schemaVersion/createdAt/appVersion/sourceHome/label/files[]`。
- `verify`：清单格式/路径合法；清单内文件逐个存在、是普通文件、大小和 SHA-256 与清单一致；备份目录不能有清单外的普通文件；拒绝符号链接/特殊文件。
- `restore`：先完整 `verify`，未 `--yes` 拒绝且不碰数据；复制到 `<home>/.dsh-crew-restore-<ts>-<pid>` 临时目录；现有 `<home>/dsh-crew` 先改名为 `dsh-crew.pre-restore-<ts>-<pid>` **保留而非删除**，再把临时目录切换为 `dsh-crew`；切换失败回滚旧目录。备份的 `manifest.json` 不会复制进运行目录。
- `list` 对每个备份目录校验并显示状态/错误，不修改备份。
- `status` 只读，不初始化/修复状态。

## 3. 升级流程（发布前 / 正式安装）

### 3.1 开发/隔离实例升级（每次代码更新）

```powershell
cd E:\agentool\dsh-crew
npm run build
npm test
node scripts/data-backup.mjs backup --home .dev/review2-home --label before-restage
node scripts/stage-app.mjs --out-dir .dev/review2-app   # 仅 .dev 下带 v2 归属清单/注册表的产物可替换
# 停止旧实例 → 重启隔离实例 → 验证 /state、/models、Crew 页面；失败则 restore
```

- `stage-app.mjs` 的归属保护见 `docs/DEVELOPMENT.md §10.1`（v2 marker + 外部注册表 + 精确清单；`.dev` 为 junction/伪造 marker/未知哨兵会拒绝替换）。
- 开发实例只使用 `.dev` 下的隔离 home/profile/端口；不触碰日常 12740。

### 3.2 日常 `desktop` profile 升级（仅验收后、明确同意后执行）

1. **先备份，不删任何东西**：
   - 备份 profile：复制 `C:\Users\Rolland\.dsh\profiles\desktop` 到带时间戳的备份目录（先确认 DSH 已退出或可停）。
   - 备份 Crew 数据：找到该 profile 的 `DSH_HOME/dsh-crew`，执行 `node scripts/data-backup.mjs backup --home <desktop DSH_HOME> --label before-install`，再 `verify` 一次并记录 `appVersion/createdAt`。
   - 记录当前插件版本/安装来源（便于回滚）。
2. 用 DSH 插件管理（或经确认的安装方式）安装/更新新的 `dsh-crew` 版本；不要手工改数据文件。
3. 启动后只读检查：
   - `node scripts/data-backup.mjs status --home <desktop DSH_HOME>`（state.version/rev/employees/rooms/tasks 符合预期，无 stateError）；
   - Crew `/state` 的 `mode/execution/rev/warning/recovery`；`/models` 能读到当前登录账号/供应商模型；
   - 打开 Crew：员工库、群聊、项目知识、任务卡、左栏项目群聊入口正常；`pageerror` 无；
   - 如遇 `state_version_unsupported`（未来版本）或 `state_unreadable`，不会自动重建，按错误提示处理/回滚。
4. 回滚：
   - 停 DSH → 用 `restore <安装前备份> --home <desktop DSH_HOME> --yes` 恢复 Crew 数据（旧数据保留在 `dsh-crew.pre-restore-*`）；
   - 用 profile 备份/插件管理恢复上一版插件（禁用或卸载新版本）；
   - 启动核对员工/群聊/项目数据/绑定/记忆文件恢复。
5. **本次 E8 没有执行日常安装或修改 `desktop` profile**；正式安装需用户验收后另行确认。

### 3.3 状态版本与兼容策略

- 当前 `STATE_VERSION=2`；仓库内 `normalizeLoaded` 对旧版（v1→v2 已知路径迁移、旧记忆条目→文本、缺失 projects 注册表补 `[]`、默认设置、usage 等）自动向前兼容并随下一次写入落盘。
- 高于当前支持版本的状态文件：`state_version_unsupported` 503，**不重建、不改数据、不降级**；请升级插件或按恢复流程回滚。
- 读取失败（非 ENOENT）：`state_unreadable` 503，原文件和记忆不动。
- 坏 JSON/形状：先成功备份 `.corrupt-<ts>-<pid>.bak` 才恢复种子并 hydrate 种子员工记忆、保留未知记忆文件；备份失败 `state_backup_failed` 503 不改原文件。
- 备份/恢复不会替代并发写入锁：恢复必须在目标 DSH 实例停止后执行。

## 4. 开发数据一键重置（仅隔离 `.dev`）

脚本：`scripts/reset-dev-data.mjs`（或 `npm run reset-dev -- --home ... --yes`）。

```powershell
# 先预览（不删）
node scripts/reset-dev-data.mjs --home .dev/e8-home --dry-run
# 确认后重置（保留 profiles、.credentials.yaml、dsh-crew-backups）
node scripts/reset-dev-data.mjs --home .dev/e8-home --yes
```

- 只允许仓库真实 `.dev/` 下的隔离 home（拒绝仓库根、`.dev` 根、外部路径、`desktop` 日常 DSH_HOME）；`.dev` 为符号链接/目录联接直接拒绝；隔离 home 自身/待删目标为符号链接或目录联接跳过，不跟随递归删除。
- 删除：`dsh-crew/`、`crew-workspaces/`、`sessions/`、`storages/`（若存在）；保留 `profiles/`、`.credentials.yaml`、`dsh-crew-backups/`。
- 不带 `--yes`（且非 `--dry-run`）拒绝执行；重置前请先停止该 home 对应的隔离 DSH 实例。

## 5. 真项目接入：添加项目工作区（E8 新功能）

- **UI**：Crew →「项目」→ 左侧项目工作区列表顶部「添加工作区」→ 输入本机已存在目录的绝对路径 →「添加工作区」。成功后自动选中新项目；未初始化时页面显示「初始化 .project」按钮。
- **Host 命令**：`POST /dsh-crew/api/command` `{ command: 'project.register', payload: { path, name? } }`。Host 用 `ProjectKnowledge.resolveWorkspace` 验证：路径必须是已存在的真实目录（不存在 `workspace_not_found` 404，非目录 `workspace_not_directory` 400）；返回规范化 realpath，重复路径/别名/末尾斜杠合并为同一项目（不新建重复项，可按需更新显式 name）。状态落入 `state.projects: [{id, workspacePath, name, createdAt}]`，旧状态加载自动补 `[]`。
- **登记后可做的事**：`/projects` 在没有群聊时也列出该项目（`rooms: []`, `initialized` 状态）；项目知识 API（overview/read/init/write 等）允许访问已登记项目；`room.create`/`room.update` 的绑定来源校验现在接受已登记项目；未登记的任意路径仍 403 `project_binding_not_allowed`（R03 边界未放宽）。
- **项目 id**：优先沿用同路径已有房间的 `projectId`，否则用目录 basename slug 生成 `proj-<slug>`（Windows 反斜杠路径同样正确；重名自动加序号）。
- **侧栏**：有群聊的项目会在左侧「项目群聊」分区显示；没有群聊的已登记项目不在群聊分区占位，可在「项目」页和新建群聊的项目下拉中选择。

## 6. E8 Dogfood 记录（隔离真实项目副本）

- **环境**：`.dev/e8-app`（由 `stage-app.mjs` v2 生成的隔离构建）、`.dev/e8-home`、profile `crew-e8`、端口 12750、日志 `.dev/logs/e8-instance.out.log`。隔离 home 内复用了本机已登录账号凭据（来自 `.dev/review2-home/.credentials.yaml`，只存在 `.dev`，不进仓库；未触碰日常 12740 的 profile/凭据）。
- **真项目样本**：把当前仓库 `E:\agentool\dsh-crew` 的真实内容（README、docs、src、tests、scripts、package.json、fixtures、assets、locale 等，不含 `.git`/`.dev`/node_modules）复制到隔离工作区 `.dev/e8-home/crew-workspaces/crew-dogfood`。对真实用户项目目录零访问、零写入。
- **实测步骤与结果**（浏览器脚本 `.dev/test-tools/e8-dogfood.mjs`；结果 JSON `.dev/e8-dogfood-result.json`）：
  1. 打开 Crew → 项目 →「添加工作区」填入 `...\crew-dogfood` → 成功登记，`/projects` 立即出现 `proj-crew-dogfood`、`rooms: 0`、`initialized: false`；项目页自动选中。
  2. 点击「初始化 .project」→ 成功生成 `.project/README.md` 等，页面显示 `.project/ 已初始化`。
  3. Host `room.create` 绑定该已登记项目 `{ name: 'E8 真项目小组', workspacePath, projectId: 'proj-crew-dogfood' }` → 成功（R03 来源校验通过）；侧栏自动出现项目分组 `crew-dogfood` 与群聊 `E8 真项目小组`（图标与原生样式一致）。
  4. 发送真实消息：`@优菈 请只根据当前项目上下文，用一句话回答：这个项目叫什么名字？并确认 E8 真项目联调已连通。不要调用工具，不要修改任何文件。`
  5. **真实 DSH Agent 回复（非 demo，来自 `emp-eula`，Session `4544c339-cc92-4321-b298-5372b5cfd362`，约 3.0s）**：
     > 项目叫 crew-dogfood；本轮群聊上下文与项目知识同步已正常送达，没有报错，E8 真项目联调已连通。
  6. `usage.totals.runs` 递增；浏览器 `pageerror` 0；截图 `.dev/screenshots/e8-add-project.png`、`.dev/screenshots/e8-real-dogfood.png`。
  7. 备份脚本对 dogfood 实例实测：`node scripts/data-backup.mjs backup --home .dev/e8-home --label e8-dogfood` → 6 文件 / 63,532 字节；`verify`、`list`、`status` 通过；结果 `.dev/e8-backup-result.json`。
- **Dogfood 发现并修复的问题**：首次运行时 Windows 路径经 `realpath` 后是反斜杠，`projectRegister` 用 `split('/')` 取 basename 得到整段路径，生成项目 id `proj-e-agentool-...-`（截断）。已改为按 `/` 与 `\` 分割，回归断言 `proj-my-real-project`；重置隔离 e8 home 后重跑，得到正确 `proj-crew-dogfood`。新增测试 `tests/e8.test.mjs` 4 项全部通过（备份/校验/恢复/篡改/缺失/额外文件/CLI、重置安全与 junction、project.register 领域+Host+旧状态迁移+未登记仍 403）。
- **未在 Dogfood 中做的事（保留待办/边界）**：
  - 自动化 dogfood 本身只做了 1 轮只读问答；后续**用户已在真实预览中验证群聊真实调用 Godot 并生成可用 demo**（用户通知，2026-12-20），工具/HITL/停止/重置的自动化真实冒烟仍未由脚本覆盖。
  - 两个独立 Host 同时写同一 `state.json` 的并发语义已于后续收口验证并补强（见 `docs/DEVELOPMENT.md §13`、`tests/concurrency.test.mjs`）：跨进程锁 + 锁内重读最新状态 + snapshot 刷新，两个独立 CrewStore 进程与两个独立 HTTP Host 进程并发测试均通过。
  - 未安装进日常 `desktop` profile、未导入真实 RS 数据、未触碰真实用户项目目录。

## 7. E8 验收清单（建议）

- [x] 备份/校验/恢复/状态脚本实现并通过 `tests/e8.test.mjs` + E8 隔离实例实测备份。
- [x] 开发数据一键重置脚本，限制 `.dev`、保留 profile/凭据/备份，拒绝符号链接。
- [x] 项目页可显式添加真实项目工作区；Host 验证真实目录/重复合并；旧状态兼容；已登记项目可初始化并绑定群聊。
- [x] 隔离真实项目副本 dogfood：添加→初始化→建群→真实 DSH Agent 回复成功，dogfood 发现的项目 id 缺陷已修复并回归。
- [x] 左侧项目群聊区域样式与原生工作区列表一致，仅通过图标区分（无文字徽标/品牌色侧条）。
- [ ] 验收人确认后再执行正式安装到日常 `desktop` profile（须单独授权；本阶段未安装）。
- [x] 真实模型链路：用户已验证群聊真实调用 Godot 生成可用 demo（自动化真实工具/HITL 脚本仍未覆盖）。
- [ ] 用户稍后复核代码；独立复核者重跑 `.dev` 浏览器辅助脚本尚未做。
- [x] 双 Host 并发写同一 `state.json` 验证与补强（§13）。
- [x] DEVELOPMENT 历史说明统一整理、E7 示例补 `memoryVersion`（§13）。
- 当前 `npm test` 基线 **101/101**。

## 7.1 代码审查复审修复（2026-12-20 夜间）

- `store.js` 跨进程锁移除 TTL 自动回收，改为 `open("wx")` 锁文件 + pid/token 所有权，慢写入/暂停不转移所有权，释放前校验 token；`tests/concurrency.test.mjs` 4 项（含 15.8s 慢写入保留两提交、token 保护）。
- `data-backup.mjs` 暂存目录使用 `mkdtemp`，仅清理本次创建的 temp；并发同名备份都能发布；`--out` 在源目录/后代/junction 别名内时在 mkdir 前拒绝；`tests/e8.test.mjs` 7 项。当前 `npm test` **101/101**。

## 8. 侧栏「团队项目」升级（2026-12-20 用户反馈）

- 「项目群聊」更名为「团队项目」。项目行/群聊行使用 DSH 原生图标：folder-open/folder-close（蓝色，原生工作区同款）、users-outline（绿色，群聊）；悬停/聚焦 swap 为原生 chevron 并显示「…」菜单与「+」新建群聊按钮；支持展开/收起（localStorage 持久化）；群聊行相对项目行缩进 12px（原生 workspace tree 同款），行高/字号/圆角/选中背景对齐原生。
- 菜单项：
  - **重命名**：行内编辑 Enter 保存/Esc 取消，Host `project.rename` 写入 `state.projects.name`（不重命名磁盘目录/DSH workspace 名）；
  - **在文件夹显示**：Host `project.reveal` 校验已登记/绑定路径后单参数调用 explorer/open/xdg-open，不经 shell；未登记路径 403，不启动进程；
  - **项目资料库**：打开 Crew 主面板的「项目」视图并选中该项目的 .project 资料库/初始化页。
  - **+** 操作按钮：打开新建群聊弹窗并预选当前项目。
- 浏览器回归 `.dev/test-tools/review-team-projects.mjs` 全部通过（样式/图标/缩进 12px/悬停/折叠/重命名落库/项目资料库/在文件夹显示拦截 path/新建群聊预选/原生会话/搜索/新建房间/rail）；截图 `.dev/screenshots/team-projects-*.png`。
- **目录选择器（2026-12-20）**：团队项目标题右侧 `dsw-icon-project-add-outline-regular` 图标按钮与项目页「添加工作区」均改为调用 DSH 官方 `ctx.uiWorkspace.pickDirectory()` 目录选择器（原生文件夹选择或应用内目录浏览），不再手填路径；选中后 `project.register` 建档并定位项目资料库，取消 no-op，无效目录显示明确错误。回归 `review-team-picker.mjs` 通过。

- **群聊 UI / 成员栏 / DSH 头像（2026-12-20 用户反馈）**：参考 Ravendell Studio 重做群聊表面（左侧 82px 圆形成员头像栏+底部虚线「+」、行内头像消息头、柔和马卡蓝/桃气泡、圆角输入卡）；移除旧左侧群聊列表与右侧成员 Tab/设置里的成员管理，添加/移出成员改由成员栏「+」弹窗（可搜索、保持打开连续添加）与头像 hover × 完成；图标采用马卡蓝/薄荷/薰衣草/桃/粉/柠檬浅色区分；客户端 inject 增加 `accountUi`，App 轮询官方账号快照，对话中的用户头像与发送者名使用 DSH 已登录头像/昵称。回归 `review-group-chat.mjs` 通过，当时 npm test 94/94（现行 101/101）；截图 `group-chat-ravendell-1.png`、`group-chat-members-modal.png`。发布前仍需完成真实模型完整工具/HITL 冒烟、独立浏览器复跑、双 Host 并发写验证、文档清理与正式安装备份回滚。
