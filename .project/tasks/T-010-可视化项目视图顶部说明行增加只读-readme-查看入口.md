---
id: T-010
title: 可视化项目视图顶部说明行增加只读 README 查看入口
status: done
priority: high
assignee: lead
createdAt: 2026-12-25
---

# 可视化项目视图顶部说明行增加只读 README 查看入口

项目文档经过可视化处理后 README 看不到，需要在任务看板顶部说明行最右侧增加 README 按钮，点开只读查看规则说明，不可修改。

实现：
- 问题列表 / 方案拓扑 / 任务看板的说明行（`.crew-view-hint-row`）最右侧新增 `README` 按钮；
- 点击读取当前工作区 `.project/README.md` 并以「项目规则 · README.md」弹窗只读展示，加载/错误态齐全；
- 弹窗底部只有「只读 · 规则说明」与「关闭」，没有编辑/保存入口；切换/删除工作区或关闭时清理状态；
- 文档分类文件视图中的 README.md 也设为只读（无编辑/保存按钮，显示「规则说明 · 只读」chip）。
- 更新 README 与 docs/DEVELOPMENT.md，并新增 UI 渲染回归测试。

- [x] 任务看板顶部说明行最右显示 README 按钮
- [x] 点击后只读查看 `.project/README.md` 内容
- [x] 弹窗无编辑/保存操作
- [x] 文档文件视图中的 README 同样只读
- [x] 问题列表 / 方案拓扑同样提供入口

状态：送测，等待代码审核（测试）。

## Code Review · 2026-12-25

通过。README 入口、只读弹窗、错误/加载态及文档视图只读约束均有实现；project-view-render 回归通过，未发现新问题。
