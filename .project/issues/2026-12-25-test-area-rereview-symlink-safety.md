---
id: 2026-12-25-test-area-rereview-symlink-safety
title: Windows junction 安全测试仍失败，reset/backup 未识别目录联接
status: fixed
type: bug
severity: high
module: data-safety
files: [scripts/reset-dev-data.mjs, scripts/data-backup.mjs, tests/e8.test.mjs, scripts/fs-safety.mjs, docs/DEVELOPMENT.md]
createdAt: 2026-12-25
---

# 复核发现：Windows junction 安全边界未通过

在当前 Windows 环境中，`tests/e8.test.mjs` 的 junction 分支实际执行且失败：

- `resetDevData` 对 `crew-workspaces` junction 未返回 `skipped: symlink_or_special`，而是将其计入 removed；
- data-backup 对源目录中的 junction 未抛出 `backup_source_symlink`。

这两个行为都可能导致删除/遍历外部目录，属于安全阻塞。需要确认 `lstat`/junction 在目标 Node/Windows 版本上的行为，并使用可靠的目录联接识别（例如 realpath 与 lstat/stat 对比、Windows reparse-point 属性或其他平台兼容方案）。补充真 junction 正负控：外部 sentinel 必须保留，backup 必须拒绝。

普通 focused UI/feature 测试通过；完整测试运行器的 spawn EPERM 属环境限制，但上述 junction 断言是在 runner 可运行的隔离模式下实际失败，不能忽略。

## 修复记录

### 第 1 轮 · 2026-12-25

- 摘要：新增共享 fs-safety：isLinkOrJunction 使用 lstat.isSymbolicLink + readlink + 目录 realpath 比对三重探测（readlink 意外错误 fail-closed）。resetDevData 对 .dev、home、每个待删条目均按重解析点/物理路径比对跳过（symlink_or_special），不遍历不删除；data-backup 的 assertRealDir、walkRegularFiles、verifyBackup 条目、restoreBackup 目标均接入 junction 探测，目录递归比对 realpath 期望子路径，发现 junction 抛 backup_source_symlink。新增真实 junction 严格测试：Windows 上创建失败直接失败；reset 跳过 junction 保留外部 sentinel、真实 sibling 正常删除；.dev junction 拒绝；backup 含 junction 拒绝、清理 staging、保留无关备份；移除 junction 后正常备份并 verify 通过。
- 涉及文件：`scripts/fs-safety.mjs`、`scripts/reset-dev-data.mjs`、`scripts/data-backup.mjs`、`tests/e8.test.mjs`、`docs/DEVELOPMENT.md`
- 结果：已通过 · npm test 全量 202/202 通过；tests/e8.test.mjs 10/10 通过（含新 junction 安全回归）。
