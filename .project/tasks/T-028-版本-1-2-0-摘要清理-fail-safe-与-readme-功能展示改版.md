---
id: T-028
title: "版本 1.2.0：摘要清理 fail-safe 与 README 功能展示改版"
status: testing
priority: medium
assignee: lead
createdAt: 2026-12-28
---

# 版本 1.2.0：摘要清理 fail-safe 与 README 功能展示改版

用户反馈：

- 修复遗留审核问题：`summaryDone` 提交失败补偿在读取 state 失败时可能误删已登记归档；`removeGroupSummary` 失败只有 warning、无持久重试。
- 更新项目 README，最近新增了不少功能；README 以功能展示为主，不是开发文档。

已完成：

- 状态确认最多重试 3 次；状态未知时保留文件并写入 `agent-bindings.json.summaryCleanup` 的 `verify:true` 条目；已确认未登记才删除。
- 删除失败持久化队列并延迟重试；每次群聊维护开始先重试；`verify:true` 删除前重新读取 state；`resetForNewState` 保留队列，`disposeAll` 清理定时器。
- 新增 snapshot 失败负控与删除失败重试两项集成测试。
- 重写根 README：突出功能与使用场景，新增“最近更新”展示长群聊续航、自动总结、百分比阈值、上下文超限救援、消息引用/反馈/分支、滚动保护、记忆技能等；开发细节移至 docs/DEVELOPMENT.md 与 docs/DETAIL.md。

验证：`node scripts/build.mjs` 成功；`npm test` 252/252 通过（含清理登记跨工作区双重匹配回归）。
