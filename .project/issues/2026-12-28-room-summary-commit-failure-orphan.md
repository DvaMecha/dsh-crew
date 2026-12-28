---
id: 2026-12-28-room-summary-commit-failure-orphan
title: room.summaryDone 提交失败时可能遗留孤儿摘要文件
status: fixed
type: bug
severity: medium
module: room-summary
files: [src/host/crew-agents.js, tests/room-summary.test.mjs]
createdAt: 2026-12-28
---

# Code Review Finding

`#summarizeRoom` 写入 summary 文件后提交 `room.summaryDone` 失败时，当前补偿删除仅在 `!maintenanceActive(token)` 分支执行（约 1413-1419 行）。如果 epoch 仍有效但提交因并发/状态冲突返回 `invalid_summary_round` 等错误，文件已落盘却未登记，`.project/summaries` 会留下孤儿摘要。

建议在 commitErr 分支确认 state 中未登记该 path 后无条件删除，或采用写入与游标提交的事务/暂存方案，并补“文件写成功→summaryDone 提交失败→无孤儿文件”的回归测试。

## 修复记录

### 第 1 轮 · 2026-12-28

- **统一提交失败补偿**：`#summarizeRoom` 的 `summaryDone` catch 不再只在 token 失效时清理。失败后读取最新 state，检查房间的 `summaryLastPath` 是否已登记本次 `saved.path`：未登记则调用 `removeGroupSummary` 删除；若命令实际成功但响应失败（state 已指向该文件）则保留，避免删掉有效归档。
- **行为保持**：token 失效的旧任务清理后静默返回；token 仍有效的提交失败在清理归档后继续抛出原错误，由外层记录并在房间提示失败，不推进游标、不轮换会话。
- **回归**：新增假 Agent 集成测试模拟 `pk.writeGroupSummary` 成功但 `store.command('room.summaryDone')` 抛错，断言 summaries 目录为空、`summaryAfterRound`/`summaryLastPath` 未推进，且群内出现失败提示。全量 `npm test` **243/243 通过**，构建成功（版本 1.2.0）。
