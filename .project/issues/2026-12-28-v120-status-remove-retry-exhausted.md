---
id: 2026-12-28-v120-status-remove-retry-exhausted
title: 状态消息删除重试耗尽后永久残留且无持久补偿
status: fixed
type: bug
severity: medium
module: crew-turn-status
files: [src/host/crew-agents.js, tests/agents.test.mjs]
createdAt: 2026-12-28
---

`#removeStatus` 已增加最多 5 次指数退避重试，但 `pending.attempts >= 5` 后只 warning 并停止调度，store 中的 status message 仍然存在，也没有持久化 cleanup queue 或人工修复入口。持续的存储/锁故障会让 thinking/tool 状态永久残留。应持久化待删除任务并在启动/定时任务中继续补偿，或提供明确的清理命令/用户可见失败状态；补重试耗尽后的回归测试。

## 修复记录

- `agent-bindings.json` 新增 `statusCleanup` 数组（旧文件自动补空）；`#removeStatus` 失败、重试失败时把 status id 持久化；删除成功后从队列与内存 Map 移除。
- 5 次指数退避（50ms 起步，上限 1s）耗尽后不再静默丢弃：id 保留在 `bindings.statusCleanup`，日志明确“retained for maintenance/startup cleanup”。构造器启动、`resetForNewState` 和每次群聊维护开始都会恢复/重排待清理项；新进程 delete 对已消失的 transient status 是幂等 no-op，成功后清队列；`disposeAll` 保留持久队列、清定时器。
- 新增集成测试：连续 6 次删除失败（初始 + 5 次重试）后状态行仍在、`agent-bindings.json.statusCleanup` 包含该 id；创建新 orchestrator 后恢复队列并成功删除，状态行与持久标记同时消失。全量 `npm test` **260/260 通过**。
