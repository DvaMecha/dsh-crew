---
id: 2026-12-25-test-area-review-save-feature-non-atomic
title: saveFeature 多文件归档失败时无法回滚
status: fixed
type: bug
severity: medium
module: project
files: [src/host/project.js, lib/project.js, tests/feature-block.test.mjs]
createdAt: 2026-12-25
---

# 测试区 Code Review：saveFeature 非原子归档

## 问题

`src/host/project.js:1188-1205` 在创建/写入新 feature 文件后，逐个覆盖 `supersedes` 目标文件归档。若第二个归档目标写入失败，方法直接抛错，没有回滚新文件或已归档目标，也不会执行 SUMMARY 同步，导致新旧版本处于部分提交状态。

## 影响

调用方收到失败，但磁盘可能已经出现新版本、部分旧版本标记 archived、其余旧版本未归档，重试或后续 overview 可能得到不一致结果。

## 建议

采用临时文件/事务式提交：先准备并验证所有目标，再一次性提交；或在异常时删除新文件、恢复已修改目标，并确保 SUMMARY 与最终状态一致。增加故障注入测试，令第二个 archive target 写入失败并断言磁盘回滚。

## 证据

- `src/host/project.js:1188` 新文件先落盘；
- `src/host/project.js:1199-1203` 逐个归档，无 catch/rollback；
- 现有 feature 测试覆盖成功路径及版本归档，未覆盖中途写失败。

## 修复记录

### 第 1 轮 · 2026-12-25

- 摘要：saveFeature 改为事务式提交：记录所有覆盖/新建文件，逐个写入新版本与全部替代归档目标，任一步骤或最终 SUMMARY 同步失败按逆序回滚（恢复旧文件原文、删除新建文件），并尽力同步恢复后的 SUMMARY。#writeAtomic 改走 fs/promises 默认对象，rename 失败清理临时文件，支持确定性故障注入。新增故障注入测试：第二个归档目标 rename 失败后新功能文件不存在、首个已归档旧版本恢复原文、SUMMARY 与回滚集合一致，故障解除后重试成功并归档全部旧目标。
- 涉及文件：`src/host/project.js`、`tests/feature-block.test.mjs`
- 结果：已通过 · npm test 全量 201/201 通过；tests/feature-block.test.mjs 故障注入用例通过。
