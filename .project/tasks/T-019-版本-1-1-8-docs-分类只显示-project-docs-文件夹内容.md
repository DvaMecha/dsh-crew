---
id: T-019
title: 版本 1.1.8：docs 分类只显示 .project/docs 文件夹内容
status: testing
priority: high
assignee: lead
createdAt: 2026-12-26
---

# 版本 1.1.8：docs 分类只显示 .project/docs 文件夹内容

用户需求：版本号调整为 1.1.8；docs 只显示 .project/docs 文件夹下的内容。

实现：
- package.json 版本 1.1.7 -> 1.1.8，README 版本徽标同步，重建 lib/client.js（542571 chars，bundle header 1.1.8）。
- projects-host.js：categoryFiles 改为 f.kind === activeKind，移除 docs 分类对 kind=doc 的合并；categoryCounts docs 只统计 kind=docs，与 Host items.docs 对齐；根 README/SUMMARY/project.yaml 及其他目录文件不再进入文档树/计数。
- loadOverview 默认/首选文件只接受六类知识分类文件；否则优先第一个 kind=docs 文件；docs 为空不加载根 README，避免文档树与预览不一致；initProject 之后只展示 docs 文件夹（为空则 docs 空态）；README 仍可通过任务看板 README 只读弹窗访问。
- 测试：README/文档分类测试重写 fixture，含 README/SUMMARY/project.yaml/其他根文件/foo/bar.md 与 docs/guide.md、docs/sub/requirements.txt，断言只展示 docs 文件/2 个文件计数/根文件未出现/未请求 README，随后任务页 README 按钮仍能读 README；原生对话项目测试更新为只显示 docs 文件、不显示 README/SUMMARY。文档 README/DETAIL/DEVELOPMENT §21。

- [x] 版本号 1.1.8 且构建注入一致
- [x] docs 分类只显示 .project/docs 下文件及子目录，计数正确
- [x] README/SUMMARY 等根文件不混入 docs，README 入口保留
- [x] 全量构建与测试通过（206/206）

状态：送测，等待代码审核（测试）。
