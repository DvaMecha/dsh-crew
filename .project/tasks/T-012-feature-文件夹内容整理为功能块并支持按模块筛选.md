---
id: T-012
title: Feature 文件夹内容整理为功能块并支持按模块筛选
status: done
priority: high
assignee: lead
createdAt: 2026-12-25
---

# Feature 文件夹内容整理为功能块并支持按模块筛选

将 features/ 内容按功能块展示与维护：标题、模块 tag（可多个）、摘要简介、版本（旧版本归档，新版本标记旧版本位置）、涉及文件位置、功能描述、实现方法、关联内容、处理说明。

实现：
- Host 解析/规范化 feature frontmatter（version/modules/summary/files/related/supersedes/supersededBy/archived）与正文分节；
- 新增 project.saveFeature 与 crew_save_feature：结构化写入/更新，supersedes 自动归档旧版本并记录旧版本位置；旧版本可在功能页选择显示；
- 功能页改为功能块卡片列表，模块标签与模块筛选 chips；新建/编辑功能块表单；
- 兼容 legacy 纯正文 feature 文件；摘要/数量/文件索引按归档规则过滤。

- [x] 功能块字段完整展示
- [x] 版本取代自动归档旧版本并在新版标记旧版本位置
- [x] 按模块筛选功能块
- [x] 新建/编辑与 AI 工具可用，回归测试通过

状态：送测，等待代码审核（测试）。

## Code Review · 2026-12-25

通过。结构化 feature、版本归档、模块筛选、legacy 兼容及 rollback 均已覆盖；feature-block 测试 5/5 通过。
