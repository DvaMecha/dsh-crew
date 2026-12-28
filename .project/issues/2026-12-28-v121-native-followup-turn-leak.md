---
id: 2026-12-28-v121-native-followup-turn-leak
title: Crew 首轮无文本时后续原生人工 turn 可能泄漏为群聊回复
status: fixed
type: bug
severity: high
module: crew-turn-isolation
files: [src/host/crew-agents.js, tests/agents.test.mjs]
createdAt: 2026-12-28
---

# Code Review Finding

为支持 child/job 等待，`crew-agents.js:954,1030` 移除了 `run.turnEnded` 接收闸门；但 `#onSessionEvent` 会继续接收同一 session 的后续原生人工 turn，更新 `run.lastText/liveLog`。`#runTurn` 只在 `readEvents` 中按首次 `turn/end` 截断（约 1268-1271），最终却使用 `observedText = lastText || run.lastText`（约 1304）。

当 Crew 首轮没有 assistant 文本（例如只执行工具/子代理），随后用户在同一原生 session 发起人工 turn，后续人工文本可能被当作 Crew 回复发送到群聊，违反 T-031“没有等待时后续轮次隔离”。

建议：仅在明确确认 child/job waiting 状态后接收后续 turn；或最终 observedText 始终从首轮截断事件计算，不使用未截断的 `run.lastText`。补充“首轮无文本 + 后续原生人工 turn”负向回归。

## 修复记录

- 最终回复文本改为只使用 `readEvents` 中按规则截断/接受的事件计算出的 `lastText`，不再回退到 live 镜像 `run.lastText`；没有子代理/后台等待时事件仍截断在首个 `turn/end`。新增 fake `no-text-native-followup` 负向回归：首轮无文本 + 原生人工第二 turn 有文本，群聊只收到“未生成可显示文字”占位，不泄漏第二 turn 文本，也不混入其 usage。全量测试 259/259。
