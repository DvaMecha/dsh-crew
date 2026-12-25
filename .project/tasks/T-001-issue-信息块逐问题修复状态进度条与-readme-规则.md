---
id: T-001
title: Issue 信息块逐问题修复状态进度条与 README 规则
status: done
priority: high
assignee: lead
createdAt: 2026-12-24
archived: true
archivedAt: 2026-12-25
---
# Issue 信息块逐问题修复状态进度条与 README 规则

issue 审核文档含多个子问题时，在信息块中显示分格进度条，用颜色区分每个问题的修复状态；readme 说明复查后如何修改状态使显示生效。

- [x] 解析 issue 内多个子问题的状态
- [x] 信息块展示逐问题彩色分格进度条
- [x] README 说明复查后状态更新方法
- [x] 增加回归测试

## Code Review

- 结论：通过，未发现阻塞问题。
- 证据：`node tests/project.test.mjs`、`node tests/project-ui.test.mjs`、`node tests/project-view-render.test.mjs` 均通过；实现覆盖问题状态解析、彩色分格进度条、README 规则与详情展示。
- 备注：完整 `node --test` 受当前 Windows 沙箱 `spawn EPERM` 限制，已改用逐文件直接执行验证。
