---
id: P-knowledge-brief
title: 项目知识索引与摘要注入方案
status: active
module: crew
affectedBy: [F-knowledge-index]
---

# 方案草案

1. **真相源**：`.project/` 保存项目正文；插件不复制业务描述。
2. **摘要块**：工具按需生成带版本号的摘要与索引，员工不手改摘要块。
3. **按需读取**：员工只知道索引指针，需要时再读具体文件。
4. **隔离**：项目事实不写入员工全局记忆或技能包。
