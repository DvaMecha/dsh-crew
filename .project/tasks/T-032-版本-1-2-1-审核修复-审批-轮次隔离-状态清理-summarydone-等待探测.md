---
id: T-032
title: "版本 1.2.1：审核修复——审批语义、轮次隔离、状态清理、summaryDone 幂等、等待探测"
status: testing
priority: high
assignee: lead
createdAt: 2026-12-28
---

# 版本 1.2.1：审核修复

关联审核 issue：

- 2026-12-28-v120-custom-danger-preset-approval-bypass
- 2026-12-28-v121-native-followup-turn-leak
- 2026-12-28-v120-status-remove-failure
- 2026-12-28-v120-summarydone-same-round-overwrite
- 2026-12-28-v120-delegation-wait-error-finalize

修复：

- `#roomHasFullAccess` 仅认可 resolve 后 sandbox=danger-full-access 且 approval=never，其他 fail-closed；fake permissionPresets 支持 resolve，新增 custom danger ask/never 回归。
- `observedText` 只从接受的事件切片取 `lastText`，不使用 live `run.lastText`；新增首轮无文本 + 后续原生人工 turn 负向回归。
- `#removeStatus` 删除成功才清空 statusId，失败保留并指数退避重试最多 5 次，reset/dispose 清理定时器；新增失败注入回归。
- `room.summaryDone` 同轮相同元数据幂等，不同元数据 409 `summary_already_recorded` 不覆盖；新增回归。
- `waitForTreeWork` 异常 fail-closed：计入 changed、延迟重试，5 次后抛 `delegation_wait_failed`，成功探测重置；fake subagent 回归验证首次异常后继续值守并正确汇总。

验证：`node scripts/build.mjs` 成功；`npm test` 259/259 通过。
