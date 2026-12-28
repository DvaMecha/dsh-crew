---
id: 2026-12-28-T026-summarydone-authorization
title: room.summaryDone 可被通用 Host 命令伪造并写入任意摘要元数据
status: fixed
type: bug
severity: high
module: room-summary
files: [src/host/index.js, src/host/domain.js, src/host/crew-agents.js, tests/room-summary.test.mjs]
createdAt: 2026-12-28
---

# T-026 Code Review：summaryDone 缺少内部授权与路径校验

通用 Host command 路由直接把请求转给 `store.command`。`room.summaryDone` 仅校验 room 存在，允许调用方伪造 round、messageId、path、title 推进 summary cursor，并把 path 指向任意位置。没有校验调用者是内部 orchestrator、summary 文件确实存在且位于当前工作区 `.project/summaries`，也没有校验 messageId 属于该房间。

这会造成房间状态与摘要文件不一致，并可能污染后续 token rollover/会话轮换。建议：将命令限制为内部 orchestrator，或引入一次性 completion token；服务端校验 round/messageId/path/title，path 必须通过安全解析且位于 summaries 目录，文件必须存在。

## 修复记录

### 第 1 轮 · 2026-12-28

- **内部命令隔离**：Host `/dsh-crew/api/command` 在通用分发前拒绝 `room.roundDone` 与 `room.summaryDone`，返回 403 `internal_command_forbidden`；这两条命令只能由 orchestrator 直接调用 `store.command()`。外部 HTTP 请求不能再伪造轮次、游标或归档路径。
- **领域校验**：`roomSummaryDone` 现在要求 `round` 为不超过当前 `humanRounds` 且不回退的整数、`messageId` 是当前群聊中真实存在的非 status 消息、`path` 严格匹配 `summaries/<安全文件名>.md`、`title` 非空，任一失败都在修改状态前抛错。
- **原子维护 fence**：`CrewStore.command` 支持可选的内部 `guard`，在持锁并读取最新状态后、修改前重新检查 `maintenanceEpoch`；`room.roundDone`、`room.summaryDone`、失败提示与轮换提示均带该 guard。摘要归档只会在 `pk.writeGroupSummary` 成功、token 仍有效、且 `summaryDone` guard 通过后提交；由于网络层不可调用、写入路径由 `writeGroupSummary` 的安全解析生成，归档文件存在性由成功写入保证。
- **回归**：`room-summary.test.mjs` 覆盖 Host 路由 403、轮次越界、消息不存在、路径穿越和空标题拒绝；`agents.test.mjs` 覆盖延迟写入期间 reset 的清理和失败流期间 reset 的提示抑制。全量 `npm test` **242/242 通过**，构建成功。
