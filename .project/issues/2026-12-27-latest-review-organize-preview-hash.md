---
id: 2026-12-27-latest-review-organize-preview-hash
title: applyOrganizedDocs 可用空或部分 expectedHashes 绕过过期预览校验
status: fixed
type: bug
severity: medium
module: project-organizer
files: [src/host/project.js, tests/project-v119.test.mjs]
createdAt: 2026-12-27
---

`applyOrganizedDocs()`（`src/host/project.js:1493-1499`）只要求 `expectedHashes` 是对象，并仅校验调用方提供的键。`{}` 或部分键会通过 `organize_preview_required`，绕过其他文件的 stale 检查，可能在预览后文件已被修改时仍应用。该部分已在后续修复中补充完整键集合校验，但仍有新的边界：`#collectOrganizeState` 仅对内容做 sha256，缺失文件与存在但为空的文件都映射为 `hash('')`。预览时文件缺失、随后创建空文件会被误判为未变化并覆盖。应将 existence 纳入快照/hash（例如 exists+sha 或缺失 sentinel），并补充“预览缺失→创建空文件→apply 必须 stale”回归测试。

## 修复记录

### 第 1 轮 · 2026-12-27

- 摘要：`applyOrganizedDocs` 现在要求 `expectedHashes` 为非数组对象，并将它的键集合与 `collectOrganizeState().hashes` 的键集合做排序后的完全相等校验（缺失、多余键均返回 `organize_preview_invalid`），再逐个要求值为字符串且等于当前 SHA-256；`[]`/缺失对象返回 `organize_preview_required`。有效预览的完整哈希仍用于现有 stale 校验。
- 涉及文件：`src/host/project.js`、`tests/project-v119.test.mjs`
- 回归：新增测试覆盖 `{}`、缺少单个 guide hash、额外未知 key、数组与缺失对象；确认非法请求不写入、不创建 `.backup`、不消费有效 preview，随后完整哈希仍可成功应用。
- 结果：已通过 · `node --test tests/project-v119.test.mjs` 9/9；全量测试 221/221 通过（构建后）。

### 第 2 轮 · 2026-12-27

- 摘要：处理 missing 与 empty 同哈希边界：`#collectOrganizeState` 的指纹改为 `sha256('file\0' + text)` / `sha256('missing\0')`，包含存在性标记；README、project.yaml 与六个目录 README 全部使用新指纹。预览缺失后在 apply 前创建空文件会产生不同哈希并返回 `organize_preview_stale`。
- 涉及文件：`src/host/project.js`、`tests/project-v119.test.mjs`
- 回归：新增“预览时 features/README.md 缺失 → 写入空文件 → inspect 哈希不同 → apply 返回 organize_preview_stale 且原 README/project.yaml/空文件未被覆盖”的测试。
- 结果：已通过 · `node --test tests/project-v119.test.mjs` 12/12；全量测试 224/224 通过（构建后）。
