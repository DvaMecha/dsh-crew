---
id: 2026-12-24-T-007-code-review-stale-crew-sidebar-sessions
title: T-007 清理孤立的旧版 Crew 原生会话归属不完整
status: fixed
type: bug
severity: high
module: crew-agents
files: [src/host/crew-agents.js, tests/agents.test.mjs]
tasks: [T-007]
createdAt: 2026-12-24
---

# T-007 Code Review：清理孤立的旧版 Crew 原生会话归属不完整

## 现象

T-007 要求清理旧版本通过 `attachSession` 挂入原生侧栏的 Crew 员工会话，并保留普通用户会话。

当前 `cleanupNativeSidebar()` 只把当前 `bindings`、`handles` 和 `runsBySession` 中的 session id 放进 `owned` 集合：

```js
const removed = ws.sessionIds.filter(id => owned.has(id))
```

因此，员工被删除、绑定被清除、进程重启后已经不在这些运行时集合中的孤立旧 Crew session 不会被 detach。更进一步，标题为 `… · Crew 员工会话` 的空遗留 workspace 只有在 `removed.length` 非零时才会进入删除判断，所以完全孤立的旧 Crew workspace 也不会被删除。

## 影响

- 旧版遗留的 Crew 会话仍会出现在原生 DSH 左侧栏；
- 不满足“清理旧版本已 attach 的 Crew 会话归属”的验收要求；
- 多次升级/员工删除后会留下无法由当前绑定索引到的孤儿 workspace 和 session。

## 建议修复

清理时应基于 workspace 的 Crew 专属标题/持久化标记识别遗留 Crew workspace，并对其中所有 session id 执行 `detachSession`，而不是只处理当前 `owned` 集合中的 id。普通用户 workspace 必须继续保留；删除空的 Crew-only workspace 前应确认已完成所有 Crew session detach。补充测试：构造没有出现在 `bindings`、`handles`、`runsBySession` 中的孤立旧 Crew session，确认其被 detach 且 Crew-only workspace 被删除，同时普通用户 session 不受影响。

## Code Review 证据

- `src/host/crew-agents.js:1224-1246`：`owned` 仅来自当前运行时记录；`removed` 先按 `owned` 过滤，标题删除逻辑位于 `if (!removed.length) continue` 之后。
- `tests/agents.test.mjs:1406-1429` 只覆盖 session 仍在当前 `handles/bindings` 的情况，未覆盖孤立遗留 session。
- `node --check src/host/crew-agents.js` 通过；完整 `node --test` 在当前 Windows 沙箱因 `spawn EPERM` 无法启动测试子进程。

## 结论

T-007 复核通过，原问题已修复。

## 复核记录

### 第 2 轮 · 2026-12-24

- `cleanupNativeSidebar()` 现在按 `… · Crew 员工会话` 专属 workspace 识别并清理其中全部 session，不再依赖当前 bindings/handles/runsBySession；孤立 session 和空 Crew workspace 均可清理。
- 普通用户 workspace 只处理当前可确认的 Crew session，且不会删除普通 workspace 或用户自己的 session。
- detach 失败时保留剩余 session 和 Crew workspace，并记录告警，避免误删。
- 新增回归覆盖：孤立 Crew session、空 Crew workspace、普通用户 workspace 保留、detach 失败保留。
- 验证：`node tests/agents.test.mjs` **32/32 通过**；`node --check src/host/crew-agents.js`、`src/host/index.js` 通过；`git diff --check` 通过。
- 结论：问题关闭，T-007 可标记完成。

## 修复记录

### 第 1 轮 · 2026-12-24

- 摘要：`cleanupNativeSidebar()` 不再只清理当前 bindings/handles/runsBySession 中的会话，也不再因 `owned` 为空提前返回。对标题以 ` · Crew 员工会话` 结尾的 Crew 专属遗留工作区，直接对其中所有会话（含无当前绑定/句柄的孤立会话）执行 `detachSession`；会话列表已空或 detach 后确认为空时删除该工作区，若任一 detach 失败则保留工作区并记录告警。普通用户工作区仍只 detach 当前可确认的 Crew 会话，不删除工作区、不影响用户自己的会话。
- 涉及文件：`src/host/crew-agents.js`, `tests/agents.test.mjs`, `docs/DEVELOPMENT.md`
- 结果：待验证 · `node --check src/host/crew-agents.js` 通过；`node --test tests/agents.test.mjs` 32/32 通过，新增孤立 Crew 会话清理、空 Crew 工作区删除与 detach 失败保留工作区回归测试
- 备注：全量测试与重新构建已完成，请按「送测」状态复审。
