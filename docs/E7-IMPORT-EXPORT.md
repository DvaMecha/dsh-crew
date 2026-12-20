# E7 导入导出与 RS 旧员工接入规范

> 状态：已实现并验证（E7）；2026-12-20 已按审查报告修复 R01/R21/R22/R26（严格版本/字段校验、Host 4MB 实际字节上限、历史 memoryUpdatedAt 保留、CLI dry-run 零副作用），细节见 `E:\agentool\dsh-crew-E7-Fix-Report.md` 与 [DEVELOPMENT.md §10](DEVELOPMENT.md)。本文是员工数据包/员工库数据包的格式规范、RS（Ravendell Studio）旧员工适配规则、CLI 用法与安全边界。面向用户的操作入口见 [README.md](../README.md)，整体架构与审查清单见 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 1. 目标与原则

- 员工数据包必须**可携带、可版本化、可回环**：导出后再导入（同名自动重命名）保持展示信息、人设、技能包、模型绑定、长期记忆（含容量）和头像一致。
- **导出白名单**：只导出员工配置数据；永不导出 API 密钥、凭据、会话日志、DSH Session ID、项目知识、运行状态/故障/用量。
- **导入不静默丢数据**：无法导入的条目进入 `skipped`，容量提升/头像忽略/模型未绑定等进入 `warnings`，每条都带可读原因。
- **RS 旧员工仅迁移员工自身数据**：只读白名单文件（人设/记忆/一张头像/展示元数据），不读 RS 的配置、凭据、用户画像、技能、会话；默认跳过 RS 锁定系统员工。
- **真实旧数据正式导入是单独的、需用户确认的动作**：开发/测试只用 `.dev/seed` 里的 RS 数据拷贝与仓库合成夹具 `fixtures/rs-legacy-sample`；不把真实 RS 数据或凭据写入 tracked 文件、测试日志或日常 12740 profile。
- **当前原型接受头像 data URL 存 state**（≤2,000,000 字符/头像；整个 `/command` 请求 ≤4MB）。批量大图可能迫使拆包导入，工业级应改为文件引用/压缩（见 DEVELOPMENT §7）。

## 2. 格式一览

| 格式标识 | 用途 | 当前读写 |
|---|---|---|
| `dsh-crew.employee/2` | 单员工包（导出默认） | 导出、导入（规范） |
| `dsh-crew.library/2` | 员工库包（导出全部默认） | 导出、导入（规范） |
| `dsh-crew.employee/1` | E1–E6 旧单员工包 | 导入兼容（`memory` 可能是条目数组） |
| `dsh-crew.library/1` | E1–E6 旧员工库包 | 导入兼容 |
| `ravendell-studio.employees/1` | RS 员工快照包（`scripts/import-rs.mjs` 产出 / 可手动上传） | 导入适配 |
| `ravendell-studio.employee/1` | RS 单员工记录（可选） | 导入适配（如按单条投喂） |
| 任意对象数组 / 单员工对象 | 兼容旧调用/直接导入 | 规范化导入；缺 name 跳过 |

`format` 缺失但结构可识别（`employee` / `employees` / `name`）时会按形状推断；未知/畸形输入返回 `empty_import` 或逐项 `skipped`。

## 3. Crew 员工数据包 v2

### 3.1 单员工包示例

```json
{
  "format": "dsh-crew.employee/2",
  "schemaVersion": 2,
  "exportedAt": "2026-12-19T15:30:00.000Z",
  "source": { "app": "dsh-crew", "version": "0.1.0" },
  "note": "…不含密钥、会话日志、项目知识…",
  "employee": {
    "name": "优菈",
    "title": "前端工程师 · 需求分析",
    "color": "#3b82f6",
    "avatar": "data:image/jpeg;base64,/9j/4AAQ…",
    "soul": "你是优菈……",
    "skills": ["software-development", "research", "pmaster"],
    "model": { "provider": "deepseek-account", "model": "deepseek-flash", "reasoningEffort": "medium" },
    "memory": "- 用户希望用中文沟通……\n- 项目事实写在 .project/……",
    "memoryCapacity": 4000,
    "memoryUpdatedAt": 1797690000000,
    "memoryVersion": 3,
    "handle": "eula",
    "importedFrom": { "kind": "ravendell-studio", "profile": "eula", "importedAt": 1797695045394 }
  }
}
```

`handle` 与 `importedFrom` 可选；仅当原员工有值时导出。`id/createdAt/updatedAt` 永不导出（导入时由 Host 重新生成）。`memoryVersion` 是记忆文本的乐观并发版本（从 0 开始的非负整数）：导出时始终带当前值；导入/规范化时保留合法非负整数，缺失、非整数或负数回退为 `0`（不会因此跳过条目）；旧 v1/RS 包没有该字段时同样按 0 处理。库包为 `{format:'dsh-crew.library/2',schemaVersion:2,exportedAt,source,note,employees:[…上述 employee…]}`，每个 employee 同样包含 `memoryVersion`。

### 3.2 字段语义与限制

| 字段 | 规则 |
|---|---|
| `name` | trim ≤80 字符；必填（缺失条目跳过 `missing_name`） |
| `title` | trim ≤80；空则「团队成员」 |
| `color` | 仅 `#rgb/#rrggbb/#rrggbbaa` 等十六进制；非法回退调色板 |
| `avatar` | 仅 `data:image/(png|jpeg|jpg|webp|gif);base64,…`，去空白后 ≤2,000,000 字符；非法/超限忽略并 warning |
| `soul` | 字符串 trim；≤100,000 字符（超出截断并 warning） |
| `skills` | 字符串数组，去重、trim、≤60 字符/项、最多 40 个 |
| `model` | `{provider,model,reasoningEffort}`，分别 clip 80/160/32；导入后仍可能因不在 DSH 实时目录而灰显 |
| `memory` | 单份文本（`normalizeMemoryText`：数组会合并为多行文本，CRLF 归一，去首尾空白）；不是条目列表。**v2 严格**：必须是字符串（空串允许）；缺失报 `missing_memory`，对象/数组等类型错报 `invalid_memory_type`；旧 v1/raw 数组仍兼容，坏项报 `invalid_memory_entry_type` |
| `memoryCapacity` | 整数 100–200000；缺省/非法取 4000（导入解析用默认值；后续编辑校验严格） |
| 导入时记忆 > 容量 | **自动把容量提高到实际字符数**（≤200000）并写 warning，**不截断**；>200000 字符该条跳过 `memory_too_long:<n>` |
| `memoryUpdatedAt` | 数字时间戳；有效历史值在导出、规范化、Host 导入、客户端回导中**原样保留**；缺失才用导入时间（非法类型在 v2 报 `invalid_memory_updated_at_type`）；普通岗位编辑不改变该时间戳，仅记忆文本实际变化时更新 |
| `memoryVersion` | 非负整数（>=0）；导出白名单包含当前值，导入/规范化保留合法值，缺失/非法/负数回退 `0`（不报 skipped）。用于记忆写入并发控制：`employee.memory.set` 可带 `expectedMemoryVersion` 校验，每次记忆实际变更（含 append 合并）使 `memoryVersion + 1`，普通岗位/非记忆字段编辑不变；旧 v1/RS 导入初始为 0。示例见 §3.1 |
| `handle` | RS profile slug 或导入保留的来源标识；≤64 字符 |
| `importedFrom` | `{kind, profile?, importedAt}`；RS 为 `{kind:'ravendell-studio',profile,importedAt}`；导出保留以保持溯源 |

字符计数按 Unicode 码点（中文/emoji 各 1）；记忆文件/容量语义见 [DEVELOPMENT.md §3.5](DEVELOPMENT.md#35-项目知识e2与记忆e5)。

### 3.3 导出入口

- UI：员工库 → 单员工卡片「编辑」抽屉底部「导出」；员工库右上「导出全部」。
- 单员工文件名 `<员工名>.dsh-crew.json`；全部为 `dsh-crew-library-<YYYY-MM-DD>.json`。
- Host 没有导出 API：导出在浏览器由 `buildEmployeePackageClient / buildLibraryPackageClient` 构造（规范在 Host `employee-format.js`；两边字段规则一致，见 DEVELOPMENT §7 技术债）。

## 4. 导入解析与 Host 行为

### 4.1 入口

- UI：员工库 →「导入」→ 选择 `.json` 文件；Host 模式发送 `POST /command {command:'library.importPackage',payload:{payload:<parsed JSON>}}`。
- 无副作用预览：`POST /command {command:'library.preview',payload:{payload:<parsed JSON>}}` → `{ok:true,mode:'host',preview:{format,count,rawCount,items:[{name,title,handle,memoryUsed,memoryCapacity,hasAvatar,modelBound,source}],warnings,skipped}}`。
- 直接命令行：`node scripts/import-rs.mjs --input <copy> --out <bundle.json>` 生成 bundle，然后在 UI 导入；或 `--api/--token` 直接导入 Host。
- 旧调用 `library.import {items:[...]}` 仍兼容（直接给规范化后的员工字段；Host 领域层仍校验）。

### 4.2 Host 命令流程

1. `createApiHandler` 收到 `library.importPackage`：取 `payload.payload ?? payload`。
2. `normalizeImportPayload(raw)` 识别格式并逐项转换（纯函数，无 IO）。
3. 若 `items` 为空：抛 `empty_import`（消息带首个 skipped 原因）。
4. `store.command('library.import',{items})`：domain 校验并追加员工（同名自动 `（导入）`、`（导入 2）`… 永不覆盖已有）；新 id 随机生成；写入 `createdAt/updatedAt`。
5. `memory.syncFromState(out.state)`：为每位新员工物化 `<dataDir>/memories/<id>.md`。
6. 返回 `{ok,mode:'host',rev,state,result:{imported,names,warnings,skipped,format},activeTurns,pendingRequests}`。

UI 侧对 `warnings` 弹 info 提示、对 `skipped` 弹 error 提示（仅显示首条摘要+数量，完整预览可用 `library.preview` 或 CLI `--dry-run`）。demo（无 Host）模式由 `core.js` 内的轻量镜像 `normalizeClientImportPayload` 完成同样的基础转换后写入 localStorage。

### 4.3 冲突与错误

- 同名员工不合并、不覆盖：按 `名字（导入）`、`名字（导入 2）` 重命名（domain `libraryImport`）。
- 验证失败按条目跳过（`#n <name>: <reason>`），有效条目仍导入；若全部无效 → `empty_import` 400。
- 批量中一项的异常不会导致部分状态写入失败；`store.command` 返回的新 state 是完整提交结果。
- **R21 严格校验**：只接受 `dsh-crew.employee/1,2`、`dsh-crew.library/1,2`、`ravendell-studio.employee(s)/1` 及无 format 的推断形状；显式未知 format（如 `/3`）或 `schemaVersion` 超出上限（Crew 2 / RS 1）或非法版本 → 整体不产出条目，`skipped` 写 `unsupported_format` / `unsupported_schema_version` / `invalid_schema_version`，`library.preview` 同样返回 0 项（拒绝落库）。v2 缺少 `memory`/`memoryCapacity` 分别报 `missing_memory`/`missing_memory_capacity`，类型错报对应 `invalid_*_type`；v1/raw 缺 memory 允许并写 warning；RS 顶层 `memory`/`soul` 非字符串直接跳过（`invalid_memory_type`/`invalid_soul_type`），**不会**回退到 `files`；顶层缺失/null 才读 files；人设与记忆都空（纯元数据）→ `missing_employee_content`。
- **客户端大小限制（R22）**：Host 模式文件选择器按实际 `POST /command` JSON `{command:'library.importPackage',payload:{payload:parsed}}` 的 UTF-8 字节数判断，**上限 4MB（4,194,304 字节）**，超过在提交前提示「导入包过大…4MB」；原始文件 >8MB 直接提前拒绝；不再套用演示 2MB 文件上限。demo 模式保留独立 2MB 限制并在提示中说明。若修改 Host `MAX_BODY_BYTES`，同步 `people.js HOST_IMPORT_BODY_MAX` 与本文。

## 5. Ravendell Studio（RS）旧员工适配

### 5.1 RS 磁盘布局（只读白名单）

脚本 `scripts/import-rs.mjs` 支持三种输入（`--input`）：

1. **快照根** `<root>/employees/<profile>/`（`.dev/seed/employees` 及仓库合成夹具是这种）；
2. **RS data home** `<root>/profiles/<profile>/`；
3. **单个 profile 目录**（自身含 `SOUL.md`，slug=目录名）。

每个 profile 目录只读取：

| 来源（RS） | 映射到 Crew | 规则 |
|---|---|---|
| `SOUL.md` | `soul` | 必需；去 BOM、trim；≤100000 字符；否则该 profile 跳过 |
| `MEMORY.md`（优先）或 `memories/MEMORY.md` | `memory` | 单份文本；归一换行/trim；容量规则见 §3.2；无文件则空记忆 |
| `avatar.bin` / `avatar.jpg` / `avatar.jpeg` / `avatar.png` / `avatar.webp` | `avatar` data URL | 只取一张；MIME 按 magic 识别；原始 ≤1,450,000 bytes（data URL ≤2,000,000 字符）；超限/非图片跳过并 `skipped` 警告 |
| `digital-employees.json` 中该 profile 的 `displayName/title/accent/styleSummary`（按 root/employees/profiles/parent 顺序找） | `name` / `title` / `color` /（`styleSummary` 仅当 `title` 缺失时作 title 回退） | 只用于展示；`displayName` 缺失回退 slug；`title` 缺失回退 `styleSummary` 或「旧员工（RS）」；`accent` 非法回退调色板 |

**永不读取/永不写入 bundle**：`config.yaml`、`auth.json`、`.env`、其它凭据文件、`memories/USER.md`、`skills/`、`sessions/`、cron/日志/项目知识。`USER.md` 属于 RS 共享用户画像，不合并进员工个人记忆。

### 5.2 显式不迁移 / 默认值

| 项 | 规则 | 原因 |
|---|---|---|
| RS 系统员工 `default`(管家)、`qingque`(会议记录) | 默认跳过（`RS system profile skipped`）；`--include-system` 可覆盖 CLI 过滤，但适配器 `rsRecordToCrewDraft` 仍跳过 `default/qingque`（双重保护，不导出系统员工） | RS 锁定系统员工，不是用户自己的员工；改动/导入无意义 |
| 模型绑定 | 强制 `{provider:'',model:'',reasoningEffort:''}` + warning「RS 旧员工未绑定 DSH 模型…」 | RS provider/凭据标识不可移植到 DSH；不复制 API 密钥/模型配置；导入后头像置灰，需在员工库重新选择 DSH 模型 |
| 技能包 | 默认 `[]`；仅当 RS 包记录显式带 `skills` 字符串数组时保留 | 不假设/不导入 RS `skills/` 目录或 Hermes 技能 |
| `handle` | 设为 RS profile slug | 溯源用（员工卡片/导出保留）；同名导入仍重命名为 `（导入）` |
| `importedFrom` | `{kind:'ravendell-studio',profile:<slug>,importedAt}` | 方便审查/UI 区分旧员工与新建员工；导出保留 |
| 记忆容量 | `max(4000, 实际字符数, 声明容量)`；若实际 >4000 warning「已把容量提高到 N 保留全部内容（未截断）」；>200000 该 profile 跳过 `memory_too_long:<n>` | 保留旧记忆不截断，同时后续仍受容量上限约束 |

### 5.3 RS bundle 格式（`ravendell-studio.employees/1`）

`scripts/import-rs.mjs` 产出（`--out`）与 Host 接受：

```json
{
  "format": "ravendell-studio.employees/1",
  "schemaVersion": 1,
  "exportedAt": "2026-12-19T15:40:00.000Z",
  "source": { "app": "ravendell-studio", "adapter": "dsh-crew/import-rs" },
  "employees": [
    {
      "profile": "eula",
      "displayName": "优菈",
      "title": "前端工程师",
      "accent": "#3b82f6",
      "styleSummary": "…",
      "soul": "…SOUL.md 文本…",
      "memory": "…MEMORY.md 文本…",
      "avatarDataUrl": "data:image/jpeg;base64,…"
    }
  ]
}
```

`avatarDataUrl` 可选；`soul`/`memory` 也支持嵌套在 `files:{'SOUL.md':…,'MEMORY.md':…}`（适配器兼容）；也可传单条 `{format:'ravendell-studio.employee/1',profile,…}`。`employees` 也接受上面映射后的对象列表（含 `name/soul/memory`）。

### 5.4 CLI 用法

```powershell
# 1) 先对 RS 数据的【拷贝】做白名单读取/预览（不写任何东西）
node scripts/import-rs.mjs --input .dev\seed\employees --dry-run

# 2) 产出一个可审查/可上传的 bundle（不含配置/凭据/USER.md/技能/系统员工）
node scripts/import-rs.mjs --input .dev\seed\employees --out .dev\exports\rs-legacy-bundle.json
# 然后在 Crew UI 员工库 → 导入 选择该 JSON；
# 或直接导入到隔离 Host（--token 是预览 URL 的 ?token= 部分）：
node scripts/import-rs.mjs --input .dev\seed\employees --api http://127.0.0.1:12748 --token <web-token>

# 选项：--include-system（CLI 发现层包含 default/qingque，但适配器仍拒绝系统员工）
#       --no-avatars（不读取头像，bundle 更小）
# 仓库合成夹具：node scripts/import-rs.mjs --input fixtures\rs-legacy-sample --dry-run
```

> **R01 参数契约**：`--dry-run` 严格只读，与 `--out`/`--api` 互斥（同时给出直接报错，不读快照、不写文件、不发请求）；`--api` 必须配 `--token`（缺失在写 `--out` 前报错）；仅显式 `--out` 写 bundle，仅非 dry-run 的 `--api` 才 POST Host；`--out` 与 `--api` 同时显式给出时先写文件再导入。

> `.dev/seed/employees` 是真实 RS 拷贝的本地参考（gitignored），且它当前没有 `digital-employees.json`，所以用该拷贝预览时 name 会回退为 slug（eula/paimon/silverwolf/vivian）、title 回退「旧员工（RS）」。真实 RS 数据 home 的 `digital-employees.json` 存在时会自动映射显示名/岗位/强调色；**正式导入真实 RS 数据前请确认拷贝中包含该元数据文件**。CLI 输出/日志不会带凭据或未读文件内容。

### 5.5 输出/warnings 示例（对 `.dev/seed/employees` 拷贝）

```text
format: ravendell-studio.employees/1 · employees: 4/4
  1. eula (eula) · 旧员工（RS） · 记忆 2103/4000 字符 · 头像 有 · 模型 未绑定
  2. paimon (paimon) · 旧员工（RS） · 记忆 763/4000 字符 · 头像 有 · 模型 未绑定
  3. silverwolf (silverwolf) · 旧员工（RS） · 记忆 1639/4000 字符 · 头像 有 · 模型 未绑定
  4. vivian (vivian) · 旧员工（RS） · 记忆 0/4000 字符 · 头像 有 · 模型 未绑定
提醒（4）：…未绑定 DSH 模型：导入后头像置灰，请在员工库重新选择 DSH 模型
```

导入后每个员工生成一条 Host state 记录（随机新 id）、一个记忆文件 `memories/<new-id>.md`；头像保留原 RS 字节；模型为空→离线灰显；可在员工抽屉→模型绑定选择任意 DSH 当前模型后恢复可用（人设/记忆/技能作用域/真实 Agent 正常使用）。

## 6. 安全与隐私不变量（E7）

1. **Export whitelist**：`exportEmployeeObject` 的字段集合是白名单；即使输入对象带 `apiKey/sessionId/projects/createdAt/id` 也不会出现在导出。
2. **RS reader whitelist**：`scripts/import-rs.mjs` 只按固定文件名读取 `SOUL.md`、`MEMORY.md`/`memories/MEMORY.md`、一张 `avatar.*`、`digital-employees.json`；**不递归遍历读取内容**（仅 `readdirSync` 发现目录名）；不跟随/读取 `.env/config.yaml/auth.json/USER.md/skills`。合成/临时目录测试用 `SECRET_*` 字符串验证这些文件不会出现在 bundle。
3. **System staff protection**：RS `default`/`qingque` 在 CLI 与适配器两层被跳过（`--include-system` 也不能让 `rsRecordToCrewDraft` 接受它们）。
4. **No secrets transfer**：RS 模型/凭据/API key 不迁移；`model` 重置为空；导入不请求模型；不会自动把 RS 凭据写入 DSH。
5. **No silent truncation**：记忆超声明容量自动扩容并 warning；超过 200000 硬上限跳过；头像超限/格式不符忽略并 warning；没有把长文本悄悄截掉的代码路径。人设 >100000 会截断并明确 warning。
6. **No overwrite**：同名导入按 `（导入）` 重命名；原有员工/记忆文件不动（新 id/新文件）。
7. **Fail-closed on unexpected shapes**：`normalizeImportPayload` 返回 skipped 而不是抛内部错误；空有效条目 Host 抛 `empty_import`；`library.preview` 不写 state。
8. **Request limits**：`/command` JSON 体 ≤4MB（`MAX_BODY_BYTES`）；单头像 data URL ≤2,000,000 字符；记忆容量 ≤200,000 字符；避免超大 state/资源滥用。

## 7. 测试覆盖与本地验证记录

- `tests/e7.test.mjs`（5 项）：
  1. v2 单员工/员工库导出白名单与回环（不泄露 `SECRET_*`/id/session；capacity/memory/handle/importedFrom 保留）；
  2. v1 兼容（记忆条目数组合并）、超声明容量自动提高不截断、>200000 跳过、无效头像忽略；
  3. RS 适配映射/系统员工跳过/模型留空/容量提高/头像忽略/预览 source；
  4. CLI 读取器与脚本安全：临时 RS 目录含 `SECRET_CONFIG/SECRET_AUTH/SECRET_ENV/SECRET_USER_PROFILE/SECRET_SKILL_BODY` 与系统 `default/SOUL.md`；`--out` bundle 与 stdout 不含任何 secret、不含系统员工、名称元数据正确；合成夹具可读；
  5. Host `library.import` + `MemoryStore`：导入后员工字段/容量/来源正确、记忆文件物化、重复导入自动重命名。
- 合成夹具：`fixtures/rs-legacy-sample/`（`digital-employees.json` + `employees/sample-rs/{SOUL.md,MEMORY.md}`，无真实个人数据）。
- **审查修复回归（2026-12-20）**：当时 `npm test` **90/90**（历史基线；当前 101/101，见 DEVELOPMENT §5/§13）；其中 `tests/review-batch1.test.mjs` 验证 R01 dry-run 零文件/零请求与 R11（第二轮已加 v2 外部注册表/伪造 marker/.dev junction 负控）；`tests/review-batch5.test.mjs` 验证 R21（未知版本/缺字段/类型错/旧 v1 数组/RS 顶层坏字段）、R26（历史时间戳回导/普通编辑保留）；`tests/review-batch3.test.mjs` 验证记忆并发/冻结时钟乐观版本/恢复时间戳。v2 包新增可选的 `memoryVersion`（非负整数，用于乐观并发版本；历史包缺失按 0 处理）。浏览器 R22：2,161,273 字节的 4×180,000 汉字 v2 包通过真实 UI→Host 导入且正文逐字一致，4,802,397 字节包在提交前被 4MB 提示拦截（0 请求/0 状态变化）。详见 `E:\agentool\dsh-crew-E7-Fix-Report.md` 与第二轮复核修复记录。
- 隔离 12748 实测（本次开发）：
  - CLI `--input fixtures/rs-legacy-sample --api ...` 导入 1 人（旧同事·样本，60/4000，无头像，模型空）；
  - CLI `--input .dev/seed/employees --api ...` 导入 RS 拷贝 4 人（eula 2103/4000、paimon 763/4000、silverwolf 1639/4000、vivian 0/4000，均有头像，模型空，记忆文件均生成）；总员工 9；
  - Edge UI：员工卡片显示 9 人/6 离线、导入的 eula 显示 `2103/4000 字符`；「导出全部」产出 `dsh-crew.library/2`（9 人、1.95MB、无 id/session/secret 字段，记忆/头像/来源保留）；把导出包再经 UI 导入 → 重命名新增 9 人至 18 人，18 个记忆文件；0 console errors。

## 8. 尚未做 / 后续（E8+）

- 真实 RS 数据正式导入：需用户确认输入拷贝与 `digital-employees.json` 存在；本次仅用拷贝测试，未动真实 RS home/凭据。
- 头像压缩/缩放（当前原图 base64；大图会推高 state/请求体）；可选在 `import-rs.mjs` 引入图像处理或改文件引用。
- RS 技能包/记忆 USER.md 的映射策略（当前明确不导入）；如需迁移 RS 自定义技能，应先做技能包格式/版本规范。
- 批量导入预览 UI（当前有 Host `library.preview` 与 CLI `--dry-run`，但 UI 仍是一键导入并弹 summary toast）；可加确认弹窗展示每人记忆已用/容量、头像、模型未绑定提醒。
- 超大数据分片/压缩包导入（当前单个 JSON，≤4MB 请求体）。
