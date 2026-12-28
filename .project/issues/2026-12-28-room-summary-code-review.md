---
id: 2026-12-28-room-summary-code-review
title: 群聊阶段总结与固定模型功能代码审核问题
status: fixed
type: bug
severity: high
module: room-summary
files: [src/host/room-summary-ai.js, src/host/domain.js, src/host/crew-agents.js, tests/room-summary.test.mjs]
createdAt: 2026-12-28
---

# 最新功能 Code Review Findings

## High：固定总结模型缺少 fail-closed 的目录/权限校验

`domain.js` 的 `cleanSummaryModel` 只做字符串清洗；`room-summary-ai.js` pinned 分支在没有 `resolveModelInfo` 时可直接使用任意 provider/model，API 可绕过 UI 模型目录写入任意上游路由。即使存在 resolveModelInfo，当前证据也未证明它校验当前 catalog/允许模型。应在持久化和执行两端都 fail-closed 校验 provider/model 属于允许的模型目录，并覆盖未知 provider、未知 model、不可用模型测试。

## High：reset/dispose 与异步阶段总结存在旧状态写入竞态

`crew-agents.js` 的 `resetForNewState` / `disposeAll` 清理 epoch、队列、binding 等状态，但未清理 `roomMaintenance` / `summaryFailureNotified`。`#scheduleRoomMaintenance` 启动的 Promise 在开始时检查 disposed，之后 await store.command 等步骤没有复核 epoch/disposed，旧维护任务可能在 reset 后继续执行 `room.roundDone`、summary 写入新 state。应让维护 job 携带 epoch/token，reset/dispose 清 map/取消任务，并在每个 await 后复核 epoch/disposed。

## Medium：token rollover 估算契约未证实

`latestContextTokens` 只保存最后一条 assistant/message 的 input+output（约 105-123 行）。若 usage.inputTokens 是本次请求增量，阈值会长期不触发；若是累计上下文，则依赖未证明的事件语义。需要明确 usage 契约并用真实事件及变异负控验证。

## Medium：summary cursor 丢失时会重复发送全量历史

`#summarizeRoom` 以 `summaryLastMessageId` 查找增量；若消息已裁剪/迁移导致找不到，start 保持 0，最多再次把 120 条历史送给模型，可能重复总结或混入旧阶段。应在 cursor 不存在时采用明确的最新窗口/fallback marker，并补测试。

## High：未 @ 员工的新阶段消息不会触发总结/换新会话

`CrewOrchestrator.handleUserMessage` 在 `crew-agents.js:310-312` 先因 `targets.length === 0` 返回；而 `domain.js:331-335` 对未 @ 的消息返回空 targets。因此用户单独发送“开始新任务/新阶段”时，不会创建 chain，也不会到达 `#scheduleRoomMaintenance`，不会生成阶段总结或为员工换新会话。即使被 @ 的员工模型不可用，也会走同样的提前返回。若产品要求这类阶段指令对全员生效，应在目标为空但命中阶段触发语义时建立 maintenance chain，并补回归测试。独立探针已复现：`message.send` 对“开始新任务”返回 `targets: []`，随后 `handleUserMessage` 直接返回；与 `rooms.js` 中“用户说新任务会归档并为全部员工换新会话”的文案矛盾。

## High：总结失败路径仍未执行 maintenance epoch fence

`crew-agents.js:1405-1410` 的 `#summarizeRoom` catch 只检查 `!this.disposed`，未检查 maintenance epoch/token。resetForNewState 会递增 epoch 但不设置 disposed；若 reset 期间旧总结 stream 抛错/超时，旧 job 仍可能向新状态写入“群聊自动总结失败”系统消息。

## High：summary 文件写入与 epoch 检查存在不可撤销副作用

`#summarizeRoom` 在 `await pk.writeGroupSummary(...)` 后才检查 epoch（约 1399-1400）。reset 发生在写入期间时，文件可能已经写入 `.project/summaries/`，随后函数返回 null、不执行 summaryDone/rotation，留下孤儿归档。需要在写入前后做 token fence，并设计可清理/延迟提交方案，补 delayed-write reset 回归。

## Medium：missing-cursor 标记未进入实际摘要 prompt

`summaryMessageStart()` 虽返回 `cursorFound:false`，但 `#summarizeRoom` 只解构使用 `start`，没有将缺失游标状态传入 `buildRoomSummaryPrompt` 或摘要正文。若需求要求模型可观测到 cursor 缺失并避免误解当前窗口，现实现仅静默取最近窗口；现有测试只断言返回对象，未验证 prompt 含 marker。

## Medium：固定总结模型未保存/透传 reasoningEffort

`cleanSummaryModel()` 和 pinned model selection 只保留 provider/model，丢弃 `reasoningEffort`；因此固定总结模型无法透传该参数。默认模型路径有测试，但 pinned summaryModel.reasoningEffort 没有覆盖。若 T-026 要求固定模型也支持 reasoningEffort，应保留、校验并透传该字段。

## 测试覆盖缺口

当前测试覆盖正常生成、归档/隐藏、token rollover cursor，但缺少：固定模型 fail-closed、维护任务 reset 竞态、summary cursor 丢失、模型 stream 超时/error/aborted、prompt 截断与 fenced JSON/缺失字段解析边界。

## 修复记录

### 第 1 轮 · 2026-12-28

- **固定总结模型 fail-closed**：`resolveRoomSummaryModel` 的固定模型分支先通过 `modelController.catalog()` 验证 provider + model 同时存在于当前目录，再调用 `resolveModelInfo`；未知 provider/model 均返回 `summary_model_unavailable`。Host `/command` 在保存 `room.create`/`room.update` 的 `summaryModel` 前也按当前 DSH 模型目录校验，非法路由不能持久化。
- **reset/dispose 竞态**：新增 `maintenanceEpoch`，`#scheduleRoomMaintenance` 捕获 token，`#afterHumanRound` / `#summarizeRoom` / `#rotateRoomSessions` 在每个 await 后复核；`resetForNewState` 与 `disposeAll` 递增 epoch 并清空 `roomMaintenance` / `summaryFailureNotified`。测试在总结流未返回时 reset，确认不会写 `summaryDone`、不会归档或换新。
- **token 估算契约**：`contextTokens` 明确为“轮次累计保守上界”——每轮末次请求 usage(input+output) 累加到上次估算，若适配器返回累计值只会更早换新而不会漏触发；阈值是主动安全边界，最终仍由模型响应校验兜底。集成测试覆盖达到阈值触发换新。
- **cursor 丢失**：新增 `summaryMessageStart`；`summaryLastMessageId` 不在当前消息中时只取最近 40 条窗口并返回 `cursorFound:false`，不再从 0 重放全量历史；空 cursor 仍从 0 开始。单测覆盖有效/丢失/空 cursor。
- **未 @ 员工的新任务口令**：`handleUserMessage` 即使 `targets.length === 0`，命中 `isNewTaskMessage` 也会调度维护 chain（记录轮次、总结、为成员写 handoff binding）；集成测试发送无 @ 的“开始新任务”，确认总结归档与成员 handoff 绑定。
- **测试**：新增未知 provider/model、cursor 丢失、无 @ 新任务、reset 竞态覆盖；全量 `npm test` **230/230 通过**，构建成功（1.2.0）。

## 复核补充修复

### 第 2 轮 · 2026-12-28

- **失败路径 epoch fence**：`#summarizeRoom` catch 先检查 `#maintenanceActive(token)`，再写入“群聊自动总结失败”系统消息；`#addSystem` 支持传递内部 guard，避免 reset 与失败提示并发时污染新状态。新增“总结流失败前 reset”回归。
- **归档写入副作用**：新增 `ProjectKnowledge.removeGroupSummary`（仅接受 `summaries/<安全文件名>.md`，经 `#resolveSafe` 与链接/普通文件检查）；`#summarizeRoom` 在 `writeGroupSummary` 返回后复核 token，失效则安全删除刚写入的文件并返回；`summaryDone` 提交失败且 token 已失效时同样清理。新增“写入被延迟期间 reset，不留下孤儿归档”的集成回归。
- **缺失游标标记**：`buildRoomSummaryPrompt` / `generateRoomSummary` 支持 `cursorLost`，实际摘要的 system prompt 明确提醒“较早记录缺失/仅最近窗口”，payload 带 `cursorLost`；`#summarizeRoom` 从 `summaryMessageStart().cursorFound` 传入 `cursorLost: !cursorFound`。单测断言生成请求的 system 与 payload 均包含该标记。
- **固定模型 reasoningEffort**：`cleanSummaryModel` 保留合法 `reasoningEffort`；Host 保存前按实时模型目录校验该强度受支持；`resolveRoomSummaryModel` 同时校验 catalog 与 effort，并返回 `selection.reasoningEffort` 透传到 `llm.stream`；房间设置新增“群聊总结推理强度”选择并在切换固定模型时清除旧强度。
- **summaryDone 加固**：见关联 issue `2026-12-28-T026-summarydone-authorization`，Host 拒绝公共调用、领域校验轮次/消息/路径/标题、store guard 在锁内复核 maintenance token。
- **测试**：新增 Host 403、领域校验、Host 保存时固定模型 effort 目录校验、固定模型 effort 解析/透传/UI 保存、cursorLost prompt、延迟写入清理、失败流 reset fence 等回归；全量 `npm test` **242/242 通过**，构建成功（1.2.0）。
