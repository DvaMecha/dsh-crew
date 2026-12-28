---
id: 2026-12-28-room-summary-invalid-and-delegation-status
title: 群聊总结解析失败与员工子代理值守缺失
status: fixed
type: bug
severity: high
module: room-summary,crew-agents
files: [src/host/room-summary-ai.js, src/host/crew-agents.js, tests/room-summary.test.mjs, tests/agents.test.mjs]
createdAt: 2026-12-28
---

# 用户实测问题

1. 群聊设置开启自动总结后报错「群聊自动总结失败：AI 没有返回可用的群聊总结；未切换员工会话，下一轮会继续尝试」。
2. 员工执行任务后很快结束，似乎委托出去；用户后续澄清这不是群聊自动接棒，而是员工在自己的 DSH 会话里启动了异步子代理/后台任务：本应保持值守，等子代理完成后回收并总结回复，而不是委托出去就结束会话。

## 根因

- 总结输出预算只有 3500 tokens，且 Prompt 未限制数组条数和文本长度，模型展开时容易在 JSON 中途截断；解析器只取首尾花括号且不容忍代码块前后说明/尾随逗号，导致 `parseRoomSummary` 返回 null，且没有重试。
- DSH 的 `subagent` 工具异步返回 `started subagent`，父 Agent 的首个 turn 随即结束；子代理完成后 DSH 会注入完成通知并自动开启新 turn。原 Crew 只等第一次 `whenIdle()` 就结束 run，并在第一个 `turn/end` 截断事件，导致“已委派”半截回复被当成最终结果，子代理完成后的汇总被忽略。
- 相关可见性问题：自动接棒关闭时回复中的 @同事被静默忽略；Crew 内同事自动接棒缺少未完成任务卡的回执机制，Prompt 也没有列出任务卡与明确委托规则。

## 修复

- 总结：8192 token、精简输出 Prompt、健壮 JSON 提取、首次解析失败带修复说明重试一次、日志诊断元数据。
- 子代理/后台任务值守：`#runTurn` 循环等待 `subagents.waitForTreeWork` 与该会话拥有的后台 job；等待期间保持 status 并写入值守 liveLog；实际等待过子代理/后台任务时不截断后续 turn，汇总所有 turn 后取最后一条 assistant 文本作为正式回复；没有等待时仍截断首个 turn，保留原有人工后续轮次隔离。
- 委托可见性：autoHandoff 关闭直接点名给出未唤醒系统提示；Prompt 增加未完成任务卡与更新/接棒规则；记下接棒链发起人，最后一轮成功后且发起人有未完成任务卡时自动回执唤醒一次，更新任务卡（不占接棒额度，防重复）；接棒人接手任务卡时改负责人/状态。

验证：`npm test` 256/256 通过，`node scripts/build.mjs` 成功（版本 1.2.1）。
