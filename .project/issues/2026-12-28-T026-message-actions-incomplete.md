---
id: 2026-12-28-T026-message-actions-incomplete
title: T-026 声称的撤回编辑复制消息操作未实现
status: fixed
type: bug
severity: high
module: rooms-ui
files: [src/client/rooms.js, src/client/index.js, src/host/domain.js, tests/room-message-actions.test.mjs]
createdAt: 2026-12-28
---

# T-026 Code Review：消息操作交付不完整

任务要求/用户描述包含消息撤回、编辑、复制，但当前实现和测试只提供：引用、点赞/反馈、标记有问题、从消息新建分支。

证据：

- `MessageRow` 仅渲染 quote/feedback/problem/branch 操作；
- Host command/domain 没有 `message.retract`、`message.edit`、`message.copy`；
- App 没有相应命令接线；
- `tests/room-message-actions.test.mjs` 只覆盖 feedback 和 branch。

若本任务范围确实要求四项消息操作，这是 High 级功能缺失，不能以现有 2/2 测试通过作为完整交付证据。应实现并测试撤回、编辑、复制的权限、消息类型、跨房间及失败场景，或明确从验收范围删除这三项。

## 核查结论

### 第 1 轮 · 2026-12-28

- **用户原话**：本轮原始请求为“群聊中的内容没法像普通对话中进行点赞，点有问题的回答，从对话新建分支等操作，也没有引用；需要加上，这样隔了几个回答之后，可以针对之前某条对话进行继续”。其中没有撤回、编辑、复制。
- **T-026 任务卡**：验收范围明确为引用、点赞、标记有问题、从消息新建分支，以及滚动修复与总结 AI 边界测试；任务卡和仓库内均没有“撤回/编辑/复制”要求或实现声明（本次复核用 `rg` 检查）。
- **结论**：此条 finding 前提不成立，这三项不纳入 T-026 验收范围，不实现为隐藏扩 scope；如后续需要，应另开需求任务。
- **范围文档**：已在 T-026 任务卡中明确将“消息撤回、编辑、复制”列为非目标。
