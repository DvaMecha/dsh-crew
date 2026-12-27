---
id: 2026-12-27-latest-review-organize-docs-safety
title: v1.1.9 organize docs 存在路径逃逸与非原子写入风险
status: fixed
type: bug
severity: high
module: project-organizer
files: [src/host/project.js, src/client/projects-host.js]
createdAt: 2026-12-27
---

# 最新功能 Code Review Findings

## High：整理备份目录可通过 junction/symlink 写到工作区外

`src/host/project.js:1503-1509` 直接使用 `.project/.backup/organize-*` 的 `join` + `mkdir` + `writeFile`，没有对已有 `.backup` 目录做 realpath/reparse-point 校验。如果攻击者预先将 `.project/.backup` 建成 junction/symlink，备份内容会写到外部目录，违反项目目录安全边界。

## Medium：applyOrganizedDocs 非事务操作

`1504-1543` 先创建备份，再移动旧 README、逐个写 guide/root README/project.yaml、同步 SUMMARY；任何中途失败都会留下部分迁移、已移动文件和备份，缺少 rollback/staging。应使用受保护临时树+原子提交或 rollback journal，并补故障注入测试。

## Medium：目标 guide 路径未统一安全解析

`1523-1533` 对 guide 目标使用裸 `join(state.projectDir, ...)` / `rename` / `writeAtomic`。若 kind 目录被 junction 替换，仍可能写入/移动到工作区外；应对每个目标目录执行安全 realpath/reparse-point 校验或统一 `#resolveSafe`。

## 复核结论

上述问题未通过最新功能审核，修复并补回归后再复核。

## 修复记录

### 第 1 轮 · 2026-12-27

- 摘要：`applyOrganizedDocs` 重写为「安全预检 → 备份 → 带回滚日志提交」。所有根文件、六个目录 README、旧 README 重命名目标与 `SUMMARY.md` 都先经 `#resolveSafe` 逐级校验并用 `lstat` 拒绝最终符号链接；`.backup` 基目录与唯一 `organize-*` 目录先安全创建并验证 realpath 仍在真实 `.project` 内，备份文件路径也逐个经 `#resolveSafe` 后写入，不再使用裸 `join` 写入或 `rename`。新增回滚日志：修改/移动前快照原文件，任一步（含最终 SUMMARY）失败时恢复所有原文件内容、删除新建文件和已移动目标、移除本次创建的备份树；回滚自身失败会附在 `rollbackFailures` 中不静默吞掉。
- 涉及文件：`src/host/project.js`、`tests/project-v119.test.mjs`
- 回归：新增 `.project/.backup` 与 `features` 目录换成真实 Windows junction 的测试，均返回 `symlink_not_allowed`、外部目标目录为空、项目文件未改；新增故障注入测试使最终 `project.yaml` 的原子 rename 失败，断言根 README / 项目 YAML / 旧 docs README / 已写目录规范 / SUMMARY 全部回滚、用户 README 未遗留改名文件、本次备份目录被清理，且原 preview 未被消费、故障解除后同一 preview 重试成功。
- 结果：安全行为与回滚已通过，但当前直接运行 `node tests/project-v119.test.mjs` 为 8/10；两个 junction 用例（organize 与 init）均实际失败于错误码契约：期望 `symlink_not_allowed`，实际 `path_escape`。外部目录未写入，属于错误码/接口契约未收口，不能标记完成。

### 第 2 轮 · 2026-12-27

- 摘要：复核发现同一路径边界还存在于初始化流程 `ensureInit`：本次新增的六个目录 README 写入使用裸 `join(pdir, name)`，若 `.project/<kind>` 预置成 junction/符号链接，初始化会在外部目录创建目录 README；此外 `#writeAtomic` 的 `writeFile` 失败路径未清理临时文件。现在 `ensureInit` 先对所有 kind 目录逐个经 `#resolveSafe` 预检并拒绝链接、校验 realpath，全部通过后才创建缺失目录；根 README、`project.yaml` 与六个目录 README 均经 `#resolveSafe` 解析并拒绝最终符号链接后写入。`#writeAtomic` 将 `writeFile` 与 `rename` 都纳入失败清理，任何一步失败都会删除临时文件。
- 涉及文件：`src/host/project.js`、`tests/project-v119.test.mjs`
- 回归：新增 junctioned `features` 目录初始化测试（`symlink_not_allowed`、外部目标目录为空、未写入根 README/project.yaml/其他 guide）；新增注入 `project.yaml.tmp-*` 的 `writeFile` 在落盘后失败的测试（`project.yaml` 原文不变、`.project` 无 `.tmp-*` 残留）。
- 结果：已通过 · `node --test tests/project-v119.test.mjs` 10/10；全量测试 222/222 通过（构建后）。

### 第 3 轮 · 2026-12-27

- 摘要：处理复核环境的错误码契约差异：部分 Node/Windows 环境不会把 junction 的 `lstat` 标成符号链接，旧代码走 realpath 越界分支时返回 `path_escape`，导致 organize/init junction 用例期望 `symlink_not_allowed` 失败。现在 `#resolveSafe` 的 realpath containment 失败统一返回 `symlink_not_allowed`（纯相对路径 `../` 等词法越界仍由 `normalizeRel` 返回 `path_escape`），`ensureInit` 与 `applyOrganizedDocs` 的目录 realpath 越界检查也统一为 `symlink_not_allowed`。
- 同时补上 #scan / #allKindFiles / project.yaml 的安全读取边界（本轮另见 `2026-12-27-review-scan-and-manifest-junction-escape`）。
- 结果：已通过 · `node --test tests/project-v119.test.mjs` 12/12；全量测试 224/224 通过（构建后）；外部目录未写入且统一返回 `symlink_not_allowed`。

### 第 4 轮 · 2026-12-27

- 摘要：复核要求拒绝所有内部/外部 junction，而不仅越界 realpath。新增 `isLinkOrReparsePoint`（lstat + readlink fail-closed）与 `sameCanonicalPath(realpath, 目标路径)` 检查，覆盖 `.project`、kind 目录、`.backup` 别名、扫描条目及文件目标；内部 `.backup` → `.project/docs` 别名在 overview / init / organize 预览 / 应用既有 preview 中均被 `symlink_not_allowed` 拒绝，未写入别名目录。详见 `2026-12-27-review-internal-junction-not-rejected` 修复记录。
- 结果：已通过 · `node --test tests/project-v119.test.mjs` 13/13；全量测试 225/225 通过（构建后）。
