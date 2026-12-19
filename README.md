# dsh-crew

DeepSeek Harness（DSH）原生的「一人公司」插件：**员工库 + 临时群聊小组 + 项目知识（`.project/`）**。

> 当前版本 `0.1.0`：**UI 交互原型 + E1 Host 持久化**。界面、数据形状和交互流程在真实 DSH Client 中运行；E1 起员工、群聊、消息、任务卡由 Host 持久化到 `DSH_HOME/dsh-crew/state.json`（原子写入、串行提交、重启恢复）。演示回复仍是脚本生成，**不调用模型、不启动员工 Agent、不读写真实项目目录**。

顶栏右侧的模式徽标会告诉你当前数据在哪里：

- `Host 持久化 · 本地`：已连接 Host API（`/dsh-crew/api/state`、`/dsh-crew/api/command`），数据写入隔离开发实例的 `DSH_HOME/dsh-crew/state.json`，刷新/重启仍在。
- `UI 演示 · 本地数据`：Host API 不可用时的自动回退（例如旧的 Host 进程还在跑而客户端已更新），数据存浏览器 `localStorage`。不会白屏。

## 现在能体验什么

- **Crew 入口**：DSH 侧边栏「Crew」→ 主面板，包含 `群聊 / 员工库 / 项目` 三个视图。
- **Host 持久化（E1）**：员工、房间、消息、任务卡的所有增删改都经 Host API 落盘；刷新页面后数据从 `state.json` 恢复；「重置演示数据」会把 Host 存储恢复为初始种子；损坏的状态文件会先备份为 `.corrupt-*.bak` 再重新播种，不影响 Host 启动。
- **群聊**
  - 房间列表、新建群聊向导（主题、绑定项目工作区、群规、显示档位、拉员工并填写群内责任定位）。
  - 聊天区：`@员工` / `@all` 点名、脚本化演示回复（带「演示回复」标记）、思考/调用工具/等待审批状态、系统事件。
  - 显示档位（在群设置里切换，保存后生效）：
    - `简洁`：只显示最终回复 + 「正在输入」提示。
    - `标准`：显示思考/调用工具状态、最终回复与任务卡变更。
    - `详细`：额外显示工具调用摘要与等待审批提示（完整轨迹将在正式版链接到 DSH Session）。
- **任务卡**：房间右侧任务板；创建、编辑、分配负责人、状态（待办/进行中/阻塞/已完成）、优先级；变更会写入房间系统事件，让所有成员下次被唤起时看到。
- **员工库**
  - 员工卡片：头像、姓名、岗位、技能包、模型徽标、记忆条数；模型不可用时头像置灰并显示「离线」与原因。
  - 编辑抽屉：人设/性格（灵魂）、模型绑定（供应商/模型/推理强度）、技能包分配、记忆条目增删改、头像上传/底色选择。
  - 新建/删除员工；导出单个员工数据包、导出全部、从数据包导入（重复姓名自动加「（导入）」）。
- **项目**：只读预览 `.project/` 目录（README 编辑规则、`project.yaml`、`features / issues / plans / decisions / tasks` 示例）以及绑定该项目的群聊。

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
npm test           # 包清单/补丁/构建一致性/主题 token/夹具等结构检查
```

`npm run build` 执行 `node scripts/build.mjs`：把 `src/host/` 下的 Host ESM 模块（`index.js / domain.js / store.js / seed.js / catalog.js`）复制到 `lib/`，并把 `src/client/` 下的 `styles.js / api.js / core.js / rooms.js / people.js / projects.js / index.js` 与生成的 `avatars.generated.js` 串成 DSH Client 模块加载器格式（`window.__ModuleLoader__.load({ id: 'dsh-crew', factory ... })`），无额外打包依赖。

`npm run stage` 会把一份自包含的插件构建到 `.dev/e1-app`（被忽略），用于在独立测试 profile（`crew-e1`、端口 `12742`）里验证 Host 新版本，不干扰正在运行的 12741 开发实例。

UI 交互回归（开发时使用，工具在 `.dev/test-tools`，不随插件发布）：使用真实 Edge headless（Playwright）访问隔离开发实例，覆盖「群聊回复/状态档位、任务卡创建与状态流转、员工置灰恢复、创建/导出/导入员工、新建群聊、项目预览、重置演示数据」，并断言无浏览器控制台错误。最近一次：全部通过，0 console errors。

## 目录

```text
lib/                    构建产物：Host 模块（index/domain/store/seed/catalog）+ DSH Client 模块 client.js
src/host/               Host 源码：领域命令（纯函数）、JSON 持久化、种子、模型目录、HTTP 路由
src/client/             客户端源码（React.createElement，无 JSX/打包依赖）
  api.js                Client ↔ Host API 适配（/dsh-crew/api/state + /command，带超时与错误处理）
  styles.js             仅使用 --dsw-alias-* 主题 token 的组件内样式
  core.js               演示数据、模型目录、纯函数、图标、弹窗等公共组件
  rooms.js              群聊：房间列表、聊天区、任务板、成员、设置、新建群聊/任务卡弹窗
  people.js             员工库与编辑抽屉
  projects.js           项目与 .project/ 只读预览
  index.js              App 状态与动作、第一层错误边界、DSH slots 注册
fixtures/avatars/       4 位演示员工的压缩头像（来自 RS 测试数据）
assets/icon.svg         插件图标
locale/                 中英文插件清单文案
docs/PLAN.md            需求口径、决策与阶段任务列表
docs/DETAIL.md          插件详情页文档
scripts/dev-instance.ps1 隔离开发实例启动脚本
tests/                  结构检查 + Host 领域/存储测试（node --test，19 项）
```

## 数据与隐私（原型阶段）

- 演示数据：Host 模式下在隔离开发实例的 `$DSH_HOME/dsh-crew/state.json`（开发实例是 `dsh-crew/.dev/home/dsh-crew/state.json`）；回退演示模式下在浏览器本地。4 位演示员工（优菈、银狼、派蒙、薇薇安）的人设/记忆仅为精简演示内容，头像为 RS 测试头像压缩副本。
- `fixtures/` 与 `src/` 中**不包含**任何 API 密钥、会话日志、项目知识或 RS 原始记忆全文；原始参考副本只放在被 `.gitignore` 忽略的 `.dev/seed/`。
- 演示回复由脚本生成，不代表真实模型输出；不发起任何网络模型请求。

## 下一步（非本阶段）

E1 Host 领域服务与持久化已完成；下一步是 E2 项目知识协议（`.project/` 真实读写与编辑规则）、E3 真实员工 Agent（模型绑定/人设/技能作用域）、E4 群聊上下文增量注入与任务卡工具、E5 记忆显式晋升、第二版 AI 互 @ 自动接棒与深度上限、RS 旧员工数据导入。详见 [docs/PLAN.md](docs/PLAN.md)。
