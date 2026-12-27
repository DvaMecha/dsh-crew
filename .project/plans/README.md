# plans/ · 方案与拓扑

<!-- dsh-crew:folder-guide version=1 plugin=1.1.9 -->

## 目的

`plans/` 保存实现方案和任务依赖关系；界面以拓扑图展示方案到任务、方案之间的依赖。

## 文件格式

文件名使用 `P-xxx-简短标题.md`；frontmatter：
- `id`（如 `P-001`）、`title`、`status`：`draft` 草案 / `active` 进行中 / `done` 已完成 / `dropped` 已放弃 / `superseded` 已被取代。
- `tasks`：关联任务 id 数组（如 `[T-001, T-002]`）；`dependsOn`：前置方案 id 数组（如 `[P-001]`）。
- 可选 `module`、`description`；任务也可用 `planId` 反向关联方案。

正文写清目标、范围、约束、验收标准、风险与回滚路径以及任务拆分理由。方案的全部任务完成后将 `status` 标为 `done`；放弃时设 `dropped` 并在正文写明原因。

方案拓扑按 `tasks` / `dependsOn` / `planId` 生成节点和连线；旧格式兼容读取，编辑旧方案时按本规范升级该文件。
