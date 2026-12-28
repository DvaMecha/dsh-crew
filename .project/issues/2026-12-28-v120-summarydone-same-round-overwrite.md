---
id: 2026-12-28-v120-summarydone-same-round-overwrite
title: room.summaryDone 同轮重复提交可覆盖摘要游标并遗留孤儿
status: fixed
type: bug
severity: medium
module: room-summary-state
files: [src/host/domain.js, tests/room-summary.test.mjs]
createdAt: 2026-12-28
---

`room.summaryDone` 当前只拒绝 `round < summaryAfterRound`，允许 `round === summaryAfterRound` 的重复提交覆盖 `summaryLastMessageId/Path/Title/At`。内部 HTTP 已禁止并不能消除 orchestrator 重试/重复调用场景：第二个同轮摘要可把游标改到另一消息并留下第一个摘要孤儿。应在相同 round 下对相同元数据幂等返回，对不同 path/messageId 拒绝，或直接拒绝 `round <= summaryAfterRound`，并补重复同轮提交回归。

## 修复记录

- `room.summaryDone` 对 `round === summaryAfterRound` 且当前轮次大于 0：`messageId`/`path`/规范化 title 全部一致时幂等返回原游标与 `summaryLastAt`，不修改状态；任一不同抛 409 `summary_already_recorded`，不改游标。新增测试覆盖相同元数据重复提交、同轮不同路径拒绝且游标保持。全量测试 259/259。
