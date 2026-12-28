---
id: 2026-12-28-room-summary-cleanup-uncertain-state
title: 摘要提交补偿清理在状态读取失败时可能误删或无补偿
status: fixed
type: bug
severity: medium
module: room-summary
files: [src/host/crew-agents.js, tests/agents.test.mjs]
createdAt: 2026-12-28
---

# Code Review Finding

当前 `#summarizeRoom` commitErr 补偿逻辑会 snapshot 最新 state 判断 saved.path 是否已登记。若 `room.summaryDone` 实际已经成功，但后续 snapshot 因 IO/锁超时失败，`registered` 保持 false，代码可能调用 `removeGroupSummary` 删除已登记的有效摘要。应将状态未知视为不可安全删除：重试 snapshot、延迟补偿，或保留文件并记录待清理任务。

另外，`removeGroupSummary` 自身失败只记录 warning，没有重试或持久 cleanup queue，仍可能留下孤儿摘要。建议增加 snapshot 失败负控、删除失败重试/持久标记测试，并明确 fail-safe 策略。

## 修复记录

### 第 1 轮 · 2026-12-28

- **未知状态不删文件**：`summaryDone` 提交失败后，`#summaryRegistrationStatus` 最多重试 3 次 `store.snapshot()`（间隔 25/50ms）。只有确认读到 state 且房间的 `summaryLastPath !== saved.path` 时才删除归档；已登记则保留。三次读取仍失败时视为“状态未知”，文件保留，并写入绑定文件 `summaryCleanup` 队列的 `verify:true` 条目，后续先重新读取 state 再决定是否删除，绝不盲目删除可能已登记的摘要。
- **删除失败持久重试**：删除归档失败不再只打 warning；队列在 `agent-bindings.json.summaryCleanup` 持久化，记录 workspacePath/path/roomId/verify/attempts/lastError。启动加载旧绑定文件时补空数组；构造时若有待清理项会安排延迟重试；每次群聊维护开始也先尝试清理。重试按 `verify` 标记先查 state，删除失败保留队列并递增 attempts，自动重试有退避且最多 5 次，后续维护/重启仍可继续尝试。`resetForNewState` 保留待清理队列，`disposeAll` 清理定时器。
- **回归**：新增两个假 Agent 集成测试：① `summaryDone` 提交失败且随后 snapshot 连续失败，断言归档保留、队列为 `verify:true`，恢复 snapshot 后延迟重试重新核对并删除；② 提交失败后首次 `removeGroupSummary` 抛错，断言队列持久化为 `verify:false`，后续重试删除成功。全量 `npm test` **251/251 通过**，构建成功（版本 1.2.0）。
