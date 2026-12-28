---
id: 2026-12-28-room-summary-cross-workspace-cleanup
title: 摘要清理登记判断未绑定 workspace 可能误保留孤儿文件
status: fixed
type: bug
severity: medium
module: room-summary
files: [src/host/crew-agents.js, lib/crew-agents.js, tests/agents.test.mjs]
createdAt: 2026-12-28
---

# Code Review Finding

`#summaryRegistrationStatus` 的登记判断只比较 `summaryLastPath === entry.path`，没有同时比较 room 的 workspace。不同工作区可以拥有相同的 `summaries/foo.md` 相对路径；当 A 工作区的摘要清理任务检查到 B 工作区同名 path 时，可能误判为已登记，跳过删除并丢弃清理队列，留下 A 的孤儿摘要文件。

建议将判断绑定到 `workspaceKeyOf(room.workspacePath) === entry.workspaceKey`（或等价的 canonical workspace identity）和 path 双重匹配，并补充两个工作区相同摘要相对路径的清理回归测试。src/lib 生成产物需同步。

## 修复记录

### 第 1 轮 · 2026-12-28

- **工作区 + 路径双重匹配**：`#summaryRegistrationStatus` 接收当前房间的 workspacePath，登记判断同时比较 `workspaceKeyOf(latestRoom.workspacePath)` 与目标工作区、`summaryLastPath` 与 path；清理队列的 `verify` 路径同样从待清理条目的 `workspacePath` 计算工作区标识，只匹配同一工作区内登记相同相对路径的房间。
- **行为**：B 工作区登记 `summaries/shared.md` 不再阻止 A 工作区同名相对路径孤儿文件的清理；B 的登记本身保持不变。
- **回归**：新增 `pending summary cleanup matches both workspace and relative path, not path alone across workspaces` 集成测试：A 写入 `summaries/shared.md`，B 的房间登记同名 `summaryLastPath`，待清理队列只指向 A；等待延迟核验后断言 A 文件被删除、队列清空、B 登记保持。`node scripts/build.mjs` 成功，`npm test` **252/252 通过**（版本 1.2.0）。
