---
id: 2026-12-28-v120-delegation-wait-error-finalize
title: 委托等待探测失败可能提前 finalize 父 run
status: fixed
type: bug
severity: medium
module: crew-delegation
files: [src/host/crew-agents.js, tests/agents.test.mjs]
createdAt: 2026-12-28
---

`crew-agents.js:1224-1234` 记录 beforeChildren 并设置 multiTurn，但 `waitForTreeWork` 异常被吞掉；后续 `changed` 只检查 treeWork/activeJobs/status/seq，不包含 beforeChildren 或 wait error。若等待探测失败但子代理仍运行且尚未登记 active job，可能判定 changed=false，直接 break 并 finalize 父 run，违反委托后值守等待，子代理完成通知也可能被排除。

应对 waitForTreeWork 失败 fail-closed：继续轮询、标记 incomplete 或显式保留父 run，不得当作 settled；补等待探测异常与子代理仍运行的回归。

## 修复记录

- 等待循环增加 `waitFailures`/`lastWaitError`：`waitForTreeWork` 抛错时不再当 settled，计入 changed 并延迟 250ms 重试，同时标记 multiTurn/值守提示；连续 5 次失败抛受控错误 `delegation_wait_failed`，走既有失败路径（不发布半截成功回复）。成功探测重置失败计数。现有 fake subagent 值守测试改为首次探测抛错、下一次投递子代理完成并继续汇总，断言只发布最终回复且等待探测被重试。全量测试 259/259。
