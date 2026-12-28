# tasks/ · 项目任务看板

<!-- dsh-crew:folder-guide version=2 plugin=1.2.0 -->

## 目的

`tasks/` 保存项目任务与 checklist，界面按未开始 / 开发中 / 测试中 / 已完成四列泳道展示；与群聊右侧的任务卡是两套存储。

## 文件格式

文件名使用 `T-xxx-简短标题.md`；frontmatter：
- `id`、`title`、`status`：`todo` 未开始 / `doing` 开发中 / `testing` 测试中 / `done` 已完成。
- `priority`：`low` / `medium` / `high`；`assignee`：负责人名称。
- 可选 `planId`（所属方案）、`dependsOn`（前置任务）、`progress`（0–100 完成度）、`completion`。

正文建议写清任务范围、验收标准和实现说明；正文中的 Markdown 清单 `- [ ]` / `- [x]` 用于计算完成度；没有显式进度时按清单或状态估算。任务阶段发现问题用关联 issue 记录（`tasks: [当前任务 id]`）。

任务完成后设 `status: done`；任务关联的问题全部关闭后才算完成。界面支持新建/编辑/删除、状态流转、归档任务；旧格式兼容读取，编辑旧任务时按本规范升级该文件。
