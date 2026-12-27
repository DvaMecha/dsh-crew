# issues/ · 问题与修复记录

<!-- dsh-crew:folder-guide version=1 plugin=1.1.9 -->

## 目的

`issues/` 记录测试、审核或使用中发现的问题、优化与修复过程，支持逐轮修复和子问题状态跟踪。

## 文件格式

文件名使用 `I-xxx-简短标题.md`，每文件一个 issue，frontmatter 至少包含：
- `id`、`title`、`status`、`type`、`severity`；可选 `module`、`files`（涉及文件列表）、`tasks`（关联任务 id 列表）。
- `type`：`bug` / `optimization` / `security` / `performance` / `other`。
- `severity`：`low` / `medium` / `high` / `critical`。
- `status` 只用六种（frontmatter 写英文，界面显示中文）：`open` 待修复、`scheduled` 已排期、`on_hold` 挂起、`fixing` 修复中、`testing` 送测、`fixed` 已修复。新建默认 `open`。

正文写清问题现象、复现与依据；`## 修复记录` 下逐轮追加：

```markdown
### 第 N 轮 · YYYY-MM-DD
- 摘要：本轮修复了什么
- 涉及文件：路径
- 结果：待验证 / 已通过 / 未通过（可附备注）
```

不要覆盖上一轮记录；送测时写本轮摘要并设 `status: testing`；送测未通过把 `status` 改回 `open` 并把上一轮结果记为未通过；通过后设 `fixed`。

## 多问题状态表

一份 issue 包含多个子问题时，在正文加入 `## 问题状态` 表格；每行一个子问题，状态取值为待修复/已排期/挂起/修复中/送测/已修复（也可英文枚举），严重程度为阻断/严重/中等/一般。界面会按行显示分段进度条：已修复格为绿色，未修复按严重程度着色。复查或测试完成后直接改对应行状态，并把 frontmatter 总 `status` 同步为最新状态。

## 审核与关闭

- 代码审核前先看 issue 状态与修复轮次；只审核已经「送测」或「已修复」的本轮修改，尚未开始本轮修改的不要重复审核。
- 测试发现问题时新建 issue，并用 `tasks: [当前任务 id]` 关联任务；任务卡显示关联 issue 状态。
- 任务关联的问题全部关闭后才能完成任务；归档/删除由用户手动操作，已关闭问题保留作审计。旧格式兼容读取；编辑旧 issue 时按本规范升级该文件格式。
