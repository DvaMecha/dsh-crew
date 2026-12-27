---
id: 2026-12-27-review-scan-and-manifest-junction-escape
title: 项目扫描与 project.yaml 读写未统一拒绝 junction 路径逃逸
status: fixed
type: bug
severity: high
module: project-safety
files: [src/host/project.js, tests/project-v119.test.mjs]
createdAt: 2026-12-27
---

# Code Review Finding：扫描/manifest 路径安全缺口

## 1. project.yaml 读写绕过安全解析

`src/host/project.js:269` 的扫描直接 `readFile(join(projectDir, 'project.yaml'))`；`setProjectNotes`、`setManifestName` 也直接对 `join(..., 'project.yaml')` 做 `#writeAtomic`。若 `.project/project.yaml` 预先是 symlink/junction，overview、修改 notes 或重命名可能跟随链接读写工作区外文件，绕过项目目录边界。

应统一使用 `#resolveSafe`，并校验最终对象是普通文件、拒绝 symlink/junction，错误码统一为 `symlink_not_allowed`。

## 2. kind 目录扫描可能越界读取

`#allKindFiles`（约 235-257 行）和 `#scan.walk`（约 277-311 行）直接对 `.project/<kind>` 做 `readdir`/递归，仅依赖 Dirent 的 `isSymbolicLink()`。Windows junction 可能不被 Dirent/lstat 标记为 symbolic link，导致扫描外部目录并读入外部条目。`applyOrganizedDocs` 先调用 `#collectOrganizeState`，所以即使后续预检拒绝，也可能已经越界读取；overview 同样受影响。

应在进入每个 kind 目录前做 realpath containment + reparse/junction 检测，发现链接立即拒绝，不递归、不读取；补真实 junction 指向外部 sentinel/文件的 overview、organize 负控。

## 复核结论

该问题属于 High 级数据边界风险。在修复并补充回归前，最新功能审核继续不通过。

## 修复记录

### 第 1 轮 · 2026-12-27

- 摘要：`#resolveSafe` 在 `realpath` 解析后若越出真实 `.project`，统一返回 `symlink_not_allowed`（不再因 Dirent/lstat 是否把 junction 标成符号链接而返回 `path_escape` 的不同错误码）。新增 `#resolveKindDirectory`：在 `readdir` 前对 `features/issues/plans/decisions/tasks/docs` 逐个经 `#resolveSafe` 解析、`lstat` 拒绝链接、校验 realpath containment；`#scan` 在遍历与读取前先预检全部 kind 目录，`#allKindFiles` 也只能使用通过该检查的目录。`#scan.walk` 进入子目录前额外 `lstat` + `realpath` containment，Dirent 误报 junction 为普通目录时仍拒绝且不递归/不读取外部内容。
- `project.yaml`：`#scan` 改用 `#readFixedOptional`；后者对最终对象拒绝符号链接、非普通文件并限制读取大小，`#resolveSafe` 负责祖先路径与容器校验。`setProjectNotes`、`setManifestName` 写盘前统一 `#resolveSafe(rootReal, 'project.yaml')`，不再使用裸 `join(projectDir, 'project.yaml')`。
- 涉及文件：`src/host/project.js`、`tests/project-v119.test.mjs`
- 回归：新增 overview 在 `.project/features` 为真实 Windows junction 时返回 `symlink_not_allowed`；整理预览在 junction kind 目录时返回 `symlink_not_allowed` 且不调用 AI、不建备份、外部目录未被改写；`project.yaml` 为 junction 目录时 overview / setProjectNotes / setManifestName 均拒绝且外部 sentinel 不变。
- 结果：已通过 · `node --test tests/project-v119.test.mjs` 12/12；全量测试 224/224 通过（构建后）。
