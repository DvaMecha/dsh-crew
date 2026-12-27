---
id: 2026-12-27-review-internal-junction-not-rejected
title: 项目内部 junction 未统一拒绝
status: fixed
type: bug
severity: high
module: project-safety
files: [src/host/project.js, tests/project-v119.test.mjs]
createdAt: 2026-12-27
---

# Code Review Finding：内部 junction 仍可能被接受

当前 `#resolveSafe` / `#resolveKindDirectory` / scan walk 主要在 realpath 越出 `.project` 时拒绝。若 Windows junction 指向 `.project` 内另一真实 kind 目录，realpath 仍在允许范围内；而部分 Windows/Node 运行时 `lstat`/Dirent 也不报告 SymbolicLink，代码可能继续扫描或写入该别名目录。

`.backup` 既有目录的预检同样不能仅依赖最终 realpath containment；如果安全契约是拒绝所有 symlink/junction/reparse point，应检测并拒绝内部链接，而不是只拒绝越界链接。

现有回归只覆盖外部 junction，未覆盖内部 junction 负例。请增加内部 junction 指向另一个 `.project` kind 目录的测试，确认 overview、organize、init 和 backup 均返回 `symlink_not_allowed` 且不读取/写入别名目录。

## 修复记录

### 第 1 轮 · 2026-12-27

- 摘要：新增与 `scripts/fs-safety.mjs` 同口径的 `isLinkOrReparsePoint`（`lstat().isSymbolicLink()` + `readlink()` 成功探测，未知错误 fail-closed），并在所有关键路径加入 `sameCanonicalPath(realpath, 目标路径)` 复核：即使运行时未把 junction 报告为 SymbolicLink，内部别名（realpath 仍位于 `.project`）和外部别名都会统一返回 `symlink_not_allowed`（`.project` 本身则为 `invalid_project_dir`）。
- 覆盖入口：`#requireProjectDir` / `#resolveSafe` / `#resolveKindDirectory` 拒绝任意祖先及最终对象的 link/junction；`#scan` 预检 kind 目录与 `.backup`，`walk` 对每个可见条目执行 link 探测 + realpath canonical 校验（不再跳过可见链接），`#allKindFiles` 对条目做同样探测；`ensureInit` 预检 `.project`、`.backup`、全部 kind 目录、根文件/六个目录 README 与 SUMMARY；`applyOrganizedDocs` 的 `resolveTarget`、`.backup` 基目录/候选/备份路径、rollback `remember` 同样拒绝所有 link。
- 涉及文件：`src/host/project.js`、`tests/project-v119.test.mjs`
- 回归：新增内部 junction（`features` → 同项目 `docs`）测试，覆盖 `overview`、`ensureInit`、organize 预览（不调用 AI、不读取/写入别名）；新增 `.backup` → 同项目 `docs` 的内部别名测试，覆盖 `overview`、`ensureInit`、新 organize 预览和应用既有 preview，均返回 `symlink_not_allowed`，`docs` 内容与目录未变化。另保留外部 junction 回归。
- 结果：已通过 · `node --test tests/project-v119.test.mjs` 13/13；全量测试 225/225 通过（构建后）。
