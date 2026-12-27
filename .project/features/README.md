# features/ · 功能块

<!-- dsh-crew:folder-guide version=1 plugin=1.1.9 -->

## 目的

`features/` 存放**已经实现**的功能块（不是需求池）。需求先经方案与任务实现、验证和审核，再沉淀到这里。

## 文件格式

文件名使用 `F-xxx-简短标题.md`，每文件一个功能块，含 frontmatter：
- `id`（如 `F-001`）、`title`、`status`：`planned` 规划中 / `building` 实现中 / `done` 已实现 / `dropped` 已放弃。
- `version`（默认 1）、`modules`（模块 tag 数组，可多个，如 `[projects, api]`）、`summary`（摘要简介）、`files`（涉及文件位置数组）。
- 可选 `related`（关联方案/任务/问题/文档 id 等）、`supersedes`（取代的旧版本 id 或文件）。
- 旧版本归档标记：`archived: true`、`archivedAt`、`supersededBy`。

正文固定分节：`## 功能描述`（具体功能、使用方式、边界）、`## 实现方法`（关键实现、数据结构、交互/接口与文件位置）、`## 关联内容`、`## 处理说明`（处理方式及原因）。

## 版本与归档

- 新版本必须在 frontmatter 写 `supersedes: [旧版本 id]`；旧版本标记 `archived: true` 并写入 `supersededBy`。
- 界面新建功能块或 `crew_save_feature` 选择「取代旧版本」会自动归档旧版本；界面「功能」页默认隐藏归档和已放弃条目，可切换显示。
- 界面卡片只显示标题、状态、模块 tag、摘要；点击卡片可编辑完整内容。同一模块 tag 颜色固定。
- 旧格式兼容读取；编辑旧功能块时先核对本 README，并按最新字段/分节格式更新该文件。
