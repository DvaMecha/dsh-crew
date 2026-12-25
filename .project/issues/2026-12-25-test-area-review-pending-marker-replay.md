---
id: 2026-12-25-test-area-review-pending-marker-replay
title: 测试区 pending handoff marker 可能在新事件后重放旧请求
status: fixed
type: bug
severity: medium
module: client-navigation
files: [src/client/index.js, tests/rooms-ui.test.mjs, tests/support/mini-react.mjs]
createdAt: 2026-12-25
---

# 测试区 Code Review：pending marker 失效竞态

## 问题

`src/client/index.js:199,205,216` 仅在 live 事件 payload 与 pending marker 完全相等时清理 marker。若旧 marker A 尚未消费，随后收到新的 live 事件 B，B 会被正确处理，但 A marker 仍残留；下一次 Crew panel mount 会在 `227-241` 再次消费 A，可能错误打开旧 room/project 或弹出旧建群对话。

## 建议

任何 live `crew-open-room` / `crew-open-project` / `crew-new-room` 事件成功处理后，应无条件清空对应模块 marker，或使用单调递增 seq 使旧 marker 失效。补充 A marker + B event + remount 的负向回归测试。

## 证据

- `src/client/index.js:199,205,216` 条件清理；
- `src/client/index.js:227-241` mount 时消费残留 marker；
- 当前测试覆盖一次性消费，但未覆盖旧 marker 与后续 live event 交错场景。

## 修复记录

### 第 1 轮 · 2026-12-25

- 摘要：侧栏 handoff 改为无条件失效：新增 clearPendingSidebarRequests()，任意 live crew-open-room / crew-open-project / crew-new-room 事件处理时清空三个 pending marker；Crew panel mount 时先捕获三个 pending 值再统一清空并逐个消费，旧 marker 不再残留。mini-react 补充 fakeWindow.dispatchEvent 与 setInterval/clearInterval 支持真实 App 生命周期回归；新增运行时测试：挂起旧 room/project/new-room marker → 收到新的 live room 事件 → 三个 marker 全为 null → 重挂载 App 不再弹旧新建群聊对话框。
- 涉及文件：`src/client/index.js`、`tests/rooms-ui.test.mjs`、`tests/support/mini-react.mjs`
- 结果：已通过 · npm test 全量 201/201 通过；tests/rooms-ui.test.mjs 6/6 通过（包含新回归）。
