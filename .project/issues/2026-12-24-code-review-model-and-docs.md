---
id: 2026-12-24-code-review-model-and-docs
title: 暂存区 Code Review 问题列表
status: fixed
type: bug
severity: high
module: crew
files: [src/host/crew-agents.js, src/client/core.js, src/client/people.js, src/host/project-format.js, src/host/project.js, tests/agents.test.mjs, tests/employee-create.test.mjs, tests/project.test.mjs, tests/bundle.test.mjs]
createdAt: 2026-12-24
---

# 暂存区 Code Review 问题列表

> **状态：已修复（2026-12-24 13:24:40 +08:00）**
>
> 本文是原始评审记录与持续修复台账。后续每轮处理都追加到文末「修复轮次摘要」，不覆盖历史结论。

- 审查范围：`git diff --cached`（29 个文件）
- 审查日期：2026-12-24
- 结论：暂不建议直接合并

## P1：实时模型目录丢失推理强度信息

涉及文件：

- `src/host/crew-agents.js`
- `src/client/core.js`
- `src/client/people.js`

Host 的实时模型目录包含 `reasoning.efforts` 和 `defaultEffort`，但客户端 `applyLiveCatalog()` 同步目录时只保留模型 `id` 和 `name`，丢弃了推理强度元数据。

因此员工编辑器始终显示固定的“默认 / 低 / 中 / 高”选项，无法反映当前模型真实支持的档位。用户可能选择模型不支持的推理强度；保存后 Host 侧会因为找不到对应 effort 而静默忽略该值，实际请求使用模型默认强度，但 UI 仍显示用户选择的强度。

建议：客户端保留模型的 `reasoning` 元数据，并依据当前模型真实的 `reasoning.efforts` 生成选项；模型不支持推理强度时应隐藏或禁用该选择器，避免界面显示与实际调用不一致。

## P2：`docs` 类型没有状态表，但状态更新会抛出未受控 TypeError

涉及文件：

- `src/host/project-format.js`
- `src/host/project.js`

`ITEM_KINDS` 已包含 `docs`，且 `createDoc({ kind: 'docs' })` 不写状态字段；但 `STATUS_BY_KIND` 没有 `docs`。公共状态更新逻辑仍可能接受 `kind: 'docs'`，并执行类似：

```js
STATUS_BY_KIND[kind].includes(status)
```

此时会抛出：

```text
TypeError: Cannot read properties of undefined (reading 'includes')
```

最终表现为通用 500，而不是受控的业务错误。

建议二选一：

1. 明确 `docs` 不参与状态流转，在状态更新入口返回受控的 `status_not_supported` / `invalid_item_kind` 错误；
2. 为 `docs` 定义完整状态集合，并同步更新创建、摘要扫描和 UI 行为。

## 验证结果

- `npm test`：148/148 通过
- 新增功能专项测试：50/50 通过
- `git diff --cached --check`：通过

现有测试未覆盖以上两个边界：实时模型目录推理档位保留，以及 `docs` 类型状态更新的错误处理。

## 当前修复结论

### P1：已修复

- `src/client/core.js` 的 `applyLiveCatalog()` 现在保留每个模型的 `reasoning.efforts` 与 `defaultEffort`，并对字段做白名单过滤和独立拷贝。
- `src/client/people.js` 不再使用固定的“默认 / 低 / 中 / 高”列表，而是按当前模型目录动态生成推理强度选项。
- 模型没有 reasoning 元数据时隐藏选择器并显示“该模型未提供可选设置”；只有一个 effort 时显示模型提供的默认行为，不伪装出额外档位。
- 切换供应商/模型会清理旧模型的 effort override；保存的旧档位若当前模型不支持，界面显示模型默认行为，保存时不会把无效档位继续提交给 Host。
- Host 原有 `CrewOrchestrator.#agentOptions()` 仍只向 Agent 传递当前目录明确支持的 effort。

### P2：已修复并确认原问题不再复现

- 当前 `src/host/project.js` 已有 `STATUS_BY_KIND` 缺失保护；本轮进一步将 `kind` / `status` 校验提前到 `resolveWorkspace()` 之前。
- `docs` 状态更新现在稳定返回 `400 / status_not_supported`，不会因为工作区不存在或 `STATUS_BY_KIND[kind]` 缺失而泄漏 TypeError / 通用 500。
- `.project/README.md` 已明确说明 `docs/` 是普通文档，不参与状态流转，不应调用 `project.status`。

### 验证结果（更新）

- `npm run build`：通过。
- `npm test`：**150/150 通过**。
- 新增/更新回归覆盖：实时 reasoning 元数据及动态选项、无 reasoning 模型、模型切换清理旧档位、docs 状态 API 受控错误与文档/摘要不变。
- `git diff --check`：通过。

## 问题状态

| 问题 | 状态 | 严重程度 |
| --- | --- | --- |
| P1 实时模型目录丢失推理强度信息 | 已修复 | 严重 |
| P2 docs 状态更新抛出未受控 TypeError | 已修复 | 中等 |

## 修复记录

### 第 1 轮 · 2026-12-24

- 摘要：保留实时模型目录的 reasoning 元数据，并让员工编辑器按模型能力显示推理档位，不支持的档位不再伪装显示或提交；将 `docs` 状态更新校验提前，返回受控 `status_not_supported`，并补充公共 Host API 回归，验证不会修改文档和 SUMMARY。已送测并通过复核，原评审问题关闭。
- 涉及文件：`src/client/core.js`, `src/client/people.js`, `src/host/project.js`, `src/host/project-format.js`, `tests/agents.test.mjs`, `tests/employee-create.test.mjs`, `tests/project.test.mjs`, `tests/bundle.test.mjs`
- 结果：已通过 · `npm run build` 通过；`npm test` 150/150；`git diff --check` 通过
- 备注：若未来需要不同文档类型的专属 UI 展示，应新建独立需求或评审记录，不在本文件覆盖本轮结论。
