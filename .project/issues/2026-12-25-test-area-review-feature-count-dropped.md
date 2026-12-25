---
id: 2026-12-25-test-area-review-feature-count-dropped
title: 功能计数与 SUMMARY 对 dropped 状态口径不一致
status: fixed
type: bug
severity: low
module: project
files: [src/host/project.js, src/host/project-format.js, src/client/project-tree.js, src/client/projects-host.js, tests/feature-block.test.mjs, tests/project-view-render.test.mjs]
createdAt: 2026-12-25
---

# 测试区 Code Review：功能计数口径不一致

`src/host/project.js:369` 的 `counts.features` 只排除 archived，仍会把 `status=dropped` 的功能计入；但 `project-format.js` 的 `activeItems('features')` 只包含 `planned/building/done`，SUMMARY 和功能列表会排除 dropped。

这会导致 overview/API 的功能数量与 SUMMARY/UI 展示不一致。若产品定义 dropped 为已放弃且不属于当前功能统计，应让 counts 与 `activeItems` 使用相同的状态归一化口径，并补充 dropped 状态回归测试。

## 修复记录

### 第 1 轮 · 2026-12-25

- 摘要：统一 active 口径：overview.counts.features 改用 activeItems('features', f)（planned/building/done 且未归档），排除 dropped 与 archived；客户端新增 projectFeatureCurrent 同步用于分类计数、功能页默认列表、模块筛选计数和提示中的「归档或已放弃」；归档开关改为「显示归档/已放弃 (N)」。新增 dropped 功能 host 测试（counts.features=1、SUMMARY 功能（1）不含 dropped、文件索引保留）与 UI 测试（默认隐藏，打开开关显示并标注已放弃）。
- 涉及文件：`src/host/project.js`、`src/host/project-format.js`、`src/client/project-tree.js`、`src/client/projects-host.js`、`tests/feature-block.test.mjs`、`tests/project-view-render.test.mjs`
- 结果：已通过 · npm test 全量 201/201 通过；tests/feature-block.test.mjs、tests/project-view-render.test.mjs 均通过。
