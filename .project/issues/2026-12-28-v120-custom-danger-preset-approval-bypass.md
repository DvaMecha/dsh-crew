---
id: 2026-12-28-v120-custom-danger-preset-approval-bypass
title: 自定义 danger-full-access preset 可绕过 Crew HITL approval
status: fixed
type: bug
severity: high
module: crew-permissions
files: [src/host/crew-agents.js, tests/agents.test.mjs]
createdAt: 2026-12-28
---

# Code Review Finding

`#roomHasFullAccess`（`src/host/crew-agents.js:819-833`）只根据 preset 名称或 `pp.resolve(preset).sandbox === 'danger-full-access'` 返回 true；`#requireCrewApproval`（约 846-849）随后直接跳过 `approval.request`。因此自定义 preset `{ sandbox: 'danger-full-access', approval: 'ask'/'required' }` 也会被视为无需审批，Crew 写工具可直接执行。

代码注释和既有测试口径是“完全权限 = sandbox danger-full-access + approval never”。应同时校验 approval 语义为 never（并对解析失败 fail-closed），否则保留 HITL approval。补充自定义 danger sandbox + approval ask 的越权回归测试。

## 修复记录

- `#roomHasFullAccess` 不再按 preset 名称直接跳过；必须 `permissionPresets.resolve(preset)` 成功返回 `sandbox === 'danger-full-access' && approval === 'never'`。没有 resolve、未知 preset、抛错、approval ask/required 都 fail-closed，继续走 Crew HITL approval。
- 测试 fake 补 `resolve` 语义；新增自定义 `custom-danger-ask`（仍审批、拒绝不写）与 `custom-danger-never`（无需审批直接写）回归。全量测试 259/259。
