---
id: T-015
title: 修复 Windows junction 安全边界（reset/backup 识别与正负控回归）
status: done
priority: high
assignee: lead
createdAt: 2026-12-25
---

# 修复 Windows junction 安全边界（reset/backup 识别与正负控回归）

复核问题：部分 Node/Windows 环境下 lstat 未把目录联接（junction）标为符号链接，导致 resetDevData 可能遍历/删除外部目录、data-backup 可能备份外部内容。

实现：
- 新增 scripts/fs-safety.mjs：isLinkOrJunction 使用 lstat.isSymbolicLink + readlink 成功 + 上层目录 realpath 期望路径比对三重探测（readlink 意外错误 fail-closed）。
- reset-dev-data.mjs：.dev、隔离 home、每个待删条目均按三重信号检测；junction/物理路径不一致归入 skipped: symlink_or_special，不遍历不删除；正常目录/文件照常处理。
- data-backup.mjs：assertRealDir、walkRegularFiles、verifyBackup 条目、restoreBackup 目标接入 junction 检测；目录递归比对 realpath(abs) 与期望子路径，发现 junction 抛 backup_source_symlink；恢复目标指向别处抛 restore_target_invalid。
- tests/e8.test.mjs 新增真实 junction 严格测试（Windows 创建 junction 失败直接失败，不静默跳过）：reset 跳过 junction 保留外部 sentinel、真实 sibling 正常删除、dry-run 同样跳过；.dev 是 junction 拒绝且外部状态不变；backup 源树含 junction 拒绝、清理 staging、保留外部 sentinel 与无关备份目录；移除 junction 后正常备份并 verify 通过。
- 文档 docs/DEVELOPMENT.md §17；问题 2026-12-25-test-area-rereview-symlink-safety 已记录修复轮次并标为 fixed。

- [x] reset 跳过真实 junction 且正常目录可删
- [x] backup 拒绝真实 junction 且不残留 staging
- [x] .dev junction 被拒绝、外部 sentinel 保留
- [x] 全量测试通过（202/202）

状态：送测，等待代码审核（测试）。

## Code Review · 2026-12-25

通过。共享 fs-safety 已接入 reset/backup/restore，junction 失败关闭、不遍历不删除，并有真实 junction 正负控。静态检查与构建通过；当前沙箱完整 node:test 受 spawn EPERM 限制，采用交付记录的 202/202 结果作为补充证据。
