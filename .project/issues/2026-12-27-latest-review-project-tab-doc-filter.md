---
id: 2026-12-27-latest-review-project-tab-doc-filter
title: 原生项目页签将项目根元文件混入 docs 分类
status: fixed
type: bug
severity: medium
module: client-project-tab
files: [src/client/projects-host.js, tests/project-view-render.test.mjs]
createdAt: 2026-12-27
---

# 最新功能 Code Review：docs 分类边界回归

原生对话项目页签复用 `HostProjectsView` 后，`src/client/projects-host.js` 的 docs 分类把 `kind='doc'` 的根文件纳入列表，导致 README、SUMMARY、project.yaml 或任意 loose root note 可能出现在 docs 视图。旧设计只展示 `.project/docs` 文件，README 单独只读入口；新增测试同步放宽为接受 README，不能证明边界正确。

建议恢复 docs 列表仅使用 `.project/docs`（`kind === 'docs'`），README/SUMMARY/project.yaml 保持专门的只读文档区域，不混入用户 docs 列表，并补回排除元文件的回归测试。

## 复核与修复记录

### 第 1 轮 · 2026-12-27

- 摘要：复核当前工作树，`HostProjectsView` 的 docs 分类已经是 `files.filter(f => f.kind === activeKind)`，`loadOverview` 也只选择 `kind === 'docs'` 的文件；Host 扫描把 `.project/docs/**` 标记为 `docs`，根 README/SUMMARY/project.yaml/其他根文件为 `doc`，目录规范 README 已归入 `guideFiles` 不进入 `files`。原问题在当前代码未复现，无需改产品逻辑。
- 加强回归：扩展原生对话项目页签（`CrewConversationProjectView` → `HostProjectsView` 嵌入模式）测试 fixture，明确加入 `project.yaml` 与 `other-root-note.md`（`kind:'doc'`），断言嵌入 docs 区域只显示 `docs/guide.md`，排除 README/SUMMARY/project.yaml/loose root note，且不会请求这些根文件。
- 涉及文件：`tests/project-view-render.test.mjs`（产品代码 `src/client/projects-host.js` 经复核无需修改）
- 结果：已通过 · `node --test tests/project-view-render.test.mjs` 8/8；全量测试 221/221 通过（构建后）。
