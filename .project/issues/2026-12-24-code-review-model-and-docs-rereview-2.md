---
id: 2026-12-24-code-review-model-and-docs-rereview-2
title: Code Review 复核问题列表（第 2 轮）
status: fixed
type: bug
severity: high
module: crew
files: [src/client/core.js, src/client/people.js, src/client/employee-templates.js, src/host/project.js, src/host/project-format.js, tests/agents.test.mjs, tests/employee-create.test.mjs, tests/project.test.mjs, tests/bundle.test.mjs]
createdAt: 2026-12-24
archived: true
archivedAt: 2026-12-24
---

# Code Review 复核问题列表（第 2 轮）

- 复核日期：2026-12-24
- 复核范围：当前工作区相对暂存区的最新修复，以及关联原问题
- 结论：本轮未发现新的可复现问题；原 P1/P2 与关联回归均已关闭

## 复核结论

### 原 P1：实时模型目录丢失推理强度信息

已关闭。客户端保留并复制实时目录中的 `reasoning.efforts` / `defaultEffort`，编辑器按当前模型能力展示选项，并在模型切换或保存时清理不支持的档位。

### 原 P2：`docs` 状态更新抛出 TypeError

已关闭。`docs` 状态更新在工作区解析前返回受控的 `status_not_supported`（400），不会泄漏 TypeError，也不会修改文档或 SUMMARY。

### 上一轮关联回归：快速创建硬编码 `medium` 推理档位

已关闭。`defaultQuickEmployeeModel()` 只在首个模型声明且支持的 `defaultEffort` 有效时写入该值，否则使用空档位，让模型采用自身默认行为；不会再猜测或写入不支持的 `medium`。

## 验证结果

- `npm test`：**150/150 通过**
- bundle 一致性测试通过，包含 `built client matches current sources`
- `git diff --check`：通过
- 新增回归覆盖：实时 reasoning 元数据、动态推理选项、无 reasoning 模型、模型切换清理旧档位、快速创建默认档位、`docs` 状态 API 受控错误

## 备注

当前修复涉及部分仍处于工作区未暂存状态（`git status` 中显示 `MM` / `AM`）。本复核确认的是工作区中的最新代码；提交或合并前应确认这些修复文件已重新加入暂存区，并再次核对 `git diff --cached` 与工作区内容一致。

## 问题状态

| 问题 | 状态 | 严重程度 |
| --- | --- | --- |
| 原 P1 实时模型目录丢失推理强度信息 | 已修复 | 严重 |
| 原 P2 docs 状态更新抛出 TypeError | 已修复 | 中等 |
| 关联回归 P1 快速创建硬编码 medium 推理档位 | 已修复 | 严重 |

## 修复记录

### 第 1 轮 · 2026-12-24

- 摘要：第 2 轮复核确认实时模型目录 reasoning 元数据、`docs` 状态受控错误以及快速创建默认推理档位三项修复均已通过，未发现新的可复现问题；已送测并通过复核，原 P1/P2 与关联回归均已关闭。
- 涉及文件：`src/client/core.js`, `src/client/people.js`, `src/client/employee-templates.js`, `src/host/project.js`, `src/host/project-format.js`, `tests/agents.test.mjs`, `tests/employee-create.test.mjs`, `tests/project.test.mjs`, `tests/bundle.test.mjs`
- 结果：已通过 · 第 2 轮复核通过；`npm test` 150/150；bundle 一致性测试与 `git diff --check` 通过
- 备注：复核确认的是工作区最新代码；合并前需确认修复文件已重新暂存并核对 `git diff --cached` 与工作区一致。
