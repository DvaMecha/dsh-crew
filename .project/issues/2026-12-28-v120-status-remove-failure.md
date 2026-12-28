---
id: 2026-12-28-v120-status-remove-failure
title: message.status.remove 失败后 statusId 被清空且无重试
status: fixed
type: bug
severity: medium
module: crew-turn-status
files: [src/host/crew-agents.js, tests/agents.test.mjs]
createdAt: 2026-12-28
---

`#removeStatus` 先将 `run.statusId=null`，再执行 `store.command('message.status.remove')` 并吞掉错误。若持久化删除失败，后续没有 statusId 可重试，状态消息会永久残留，UI 可能一直显示 thinking/tool 状态。该函数被完成、取消和异常路径复用。应保留待删除 id，加入重试/持久 cleanup queue，或在确认删除成功后再清空，并补失败注入测试。

## 修复记录

- `#removeStatus` 现在只有 `message.status.remove` 成功后才清空 `run.statusId`；失败时保留 id，并在 `statusRemoveRetries` Map 中保存 run/timer，按 250ms 起步指数退避（上限 5s）最多自动重试 5 次；成功清理定时器和队列。`disposeAll`/`resetForNewState` 清理 timer。新增 store 命令单次失败注入测试：状态行先保留，重试后自动消失。全量测试 259/259。
