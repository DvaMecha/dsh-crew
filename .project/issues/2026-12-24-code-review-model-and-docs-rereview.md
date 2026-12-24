---
id: 2026-12-24-code-review-model-and-docs-rereview
title: Code Review 复核问题列表
status: fixed
type: bug
severity: high
module: crew
files: [src/client/employee-templates.js, src/client/people.js, tests/employee-create.test.mjs, lib/client.js]
createdAt: 2026-12-24
archived: true
archivedAt: 2026-12-24
---

# Code Review 复核问题列表

> **状态：已修复（2026-12-24 13:38:43 +08:00）**
>
> 关联回归已处理。保留原复核描述，并在文末追加每轮处理摘要。

- 复核对象：`2026-12-24-code-review-model-and-docs.md` 的修复轮次，以及当前工作区相对暂存区的修复差异
- 复核日期：2026-12-24
- 复核结论：原 P1/P2 已关闭，但发现 1 个关联回归问题，暂不建议合并

## 原问题复核结论

### P1：实时模型目录丢失推理强度信息

**已修复。** `applyLiveCatalog()` 现在保留并复制 `reasoning.efforts` / `defaultEffort`；员工编辑器按当前模型能力生成选项，并清理不支持的旧档位。新增测试覆盖了目录保留、不同模型选项、旧档位不提交等场景。

### P2：`docs` 状态更新抛出 TypeError

**已修复。** `updateStatus()` 现在在解析工作区前校验条目类型和状态表，`docs` 返回受控的 `status_not_supported`（400），并有 Host API 回归测试确认不会修改文档或 SUMMARY。

## P1：快速创建员工仍硬编码 `medium` 推理档位

**状态：已修复（2026-12-24 13:38:43 +08:00）**

涉及文件：

- `src/client/employee-templates.js:121-128`
- `src/client/people.js` 中 `QuickCreateEmployee` 调用 `buildQuickEmployeeDraft()` 的路径

`defaultQuickEmployeeModel(catalog)` 会选取目录中的第一个模型，但无论该模型真实支持哪些 reasoning effort，都固定返回：

```js
reasoningEffort: 'medium'
```

这与本轮已经修复的“按模型能力处理推理强度”不一致。例如当前目录第一个模型只支持 `low` / `high`，快速创建仍会把 `medium` 写入员工数据。Host 的 `#agentOptions()` 随后会因为该档位不在模型目录中而静默忽略它，实际调用使用模型默认强度，但保存数据与 UI 语义不一致；如果模型没有 reasoning 能力，也仍会写入无效的 `medium`。

建议：让 `defaultQuickEmployeeModel()` 根据首个模型的 `reasoning.efforts` 选择默认值：优先使用模型 `defaultEffort`（如果存在且有效），否则返回空字符串让模型使用默认行为；只有确认 `medium` 在该模型支持列表中时才使用它。补充快速创建 + `low/high` 或无 reasoning 模型的回归测试。

## 验证结果

- 原复核时 `npm test`：**150/150 通过**（尚未覆盖本关联回归）
- `git diff --check`：通过
- 新增修复测试已覆盖原 P1/P2，但尚未覆盖快速创建对非 `medium` 模型的默认档位选择。

## 问题状态

| 问题 | 状态 | 严重程度 |
| --- | --- | --- |
| 原 P1 实时模型目录丢失推理强度信息 | 已修复 | 严重 |
| 原 P2 docs 状态更新抛出 TypeError | 已修复 | 中等 |
| 关联回归 P1 快速创建硬编码 medium 推理档位 | 已修复 | 严重 |

## 修复记录

### 第 1 轮 · 2026-12-24

- 摘要：`defaultQuickEmployeeModel()` 不再无条件写入 `medium`；仅当首个模型目录声明且有效的 `defaultEffort` 存在时保存该值，否则写空字符串，让 Host/模型采用默认行为，无 reasoning 模型、没有目录的场景都不会注入猜测档位。已送测并通过复核，关联回归关闭。
- 涉及文件：`src/client/employee-templates.js`, `tests/employee-create.test.mjs`, `lib/client.js`
- 结果：已通过 · `npm run build` 通过；`npm test` 150/150；`git diff --check` 通过
- 备注：回归测试覆盖首个模型支持 low/high 且默认 high 时保存 high、空目录或无 reasoning 时保存空档位、目录声明但默认值不在支持列表时不使用无效默认值；后续文档类型 UI 另立需求。
