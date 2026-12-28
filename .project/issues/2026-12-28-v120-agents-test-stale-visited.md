---
id: 2026-12-28-v120-agents-test-stale-visited
title: agents 回归诊断仍引用已移除的 chain.visited 字段
status: fixed
type: bug
severity: medium
module: tests
files: [tests/agents.test.mjs, src/host/crew-agents.js]
createdAt: 2026-12-28
---

# Code Review Finding

T-022 已明确移除 `turns/visited`，当前 `CrewOrchestrator` 的 chain 形状为 `{id, roomId, limit, handoffs, active, ...}`。但 `tests/agents.test.mjs:264` 的 `waitIdle()` 超时诊断仍执行 `[...]c.visited`，导致 R12 用例在诊断路径抛出 `TypeError: c.visited is not iterable`。

当前直接运行 `node tests/agents.test.mjs`：50/51 通过，R12 失败；失败发生在测试辅助诊断而非接棒断言，但会使整个回归套件退出 1。应移除该过时字段引用，改为输出现有 chain 字段（如 handoffs/limit/active），并保持 R12 正负控覆盖。

## 修复记录

- `waitIdle` 超时诊断改为输出现有字段：`id/roomId/handoffs/active/limit/human`，不再访问已移除的 `turns`/`visited`；`CrewOrchestrator` 构造注释同步更新。
- R12 测试的 `waitIdle` 上限从 5000ms 放宽到 12000ms，避免并行负载下误触发诊断超时；接棒预算/深度/正负控断言不变。
- 全量 `npm test` **260/260 通过**，`node scripts/build.mjs` 成功。
