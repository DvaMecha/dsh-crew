# .project

由 DSH Crew 管理的项目知识目录。**这是真相源，不是缓存** —— 直接编辑这些文件是安全的。

## 目录

```
.project/
├ project.yaml      项目骨架：名称、模块、负责人、工作区
├ README.md         本文件：项目知识的编辑规则
├ SUMMARY.md        工具生成的摘要（不要手改）
├ features/         业务功能（跨前后端，两端影响面各写一段）
├ issues/           问题清单：类型、严重程度、修复状态与逐轮修复记录
├ plans/            方案拓扑：关联任务与前置依赖
├ decisions/        决策（定了的事，只追加不改写）
├ tasks/            任务看板：未开始 / 开发中 / 测试中 / 已完成
└ docs/             用户文档与项目资料（不参与结构化状态流转）
```

## 给员工和人的编辑规则

1. **谁能改**：员工和人读写同一份目录；界面上的问题、方案、任务都支持 AI 自动创建，也保留了手动新建和删除入口。
2. **issue 必须有结构化字段**：frontmatter 至少包含 `id`、`title`、`status`、`type`、`severity`；可选 `module`、`files`（涉及文件列表）、`tasks`（关联任务 id 列表）。`type` 使用 `bug` / `optimization` / `security` / `performance` / `other`；`severity` 使用 `low` / `medium` / `high` / `critical`。
3. **issue 修复状态**：只使用以下六种（frontmatter 写英文值，界面显示中文）：`open` 待修复、`scheduled` 已排期、`on_hold` 挂起、`fixing` 修复中、`testing` 送测、`fixed` 已修复。新建默认 `open`（待修复）。
4. **逐轮修复摘要**：问题每修一轮，都在正文 `## 修复记录` 下追加一个 `### 第 N 轮 · YYYY-MM-DD`，写明 `- 摘要：`、`- 涉及文件：`、`- 结果：待验证/已通过/未通过（可附 `· 备注`）。不要覆盖上一轮记录；反复修改就保留多轮摘要，详情弹窗会逐轮展示。
5. **送测与退回**：开发完成并送测时，记录本轮摘要，把 `status` 设为 `testing`（送测）。送测未通过时把 `status` 改回 `open`（待修复），并把上一轮结果记为「未通过」；修复后开启下一轮，不要复用旧摘要。送测通过把 `status` 设为 `fixed`（已修复）。
6. **代码审核先看 issue 状态**：审核代码前先查看相关 issue 的修复状态与修复轮次。只审核本轮已经进入「送测」或「已修复」的修改；尚未开始本轮修改的 issue（待修复 / 已排期 / 挂起 / 修复中）不要重复审核，也不要把上一轮已审核过的修复当成新改动再审一次。
7. **方案 plan 的格式**：frontmatter 使用 `id`、`title`、`status`（`draft` / `active` / `done` / `dropped` / `superseded`），并用 `tasks: [T-001, T-002]` 关联任务、`dependsOn: [P-001]` 表示前置方案。任务也可以用 `planId` 反向关联方案。方案以拓扑图展示，节点上显示关联任务的完成情况。
8. **任务 task 的格式**：frontmatter 使用 `id`、`title`、`status`、`priority`、`assignee`，可选 `planId`、`dependsOn`、`progress`（0–100）。状态只用四种：`todo` 未开始、`doing` 开发中、`testing` 测试中、`done` 已完成。正文里的 `- [ ]` / `- [x]` 清单会用于计算任务完成度；没有显式 `progress` 时按清单或状态估算。
9. **测试中发现问题**：测试阶段发现缺陷或优化项时，新建 issue 并用 `tasks: [当前任务 id]` 关联任务（界面在任务卡上提供「新建问题」入口）；任务卡会显示关联 issue 的状态。
10. **方案失效**：把 `status` 改为 `dropped`，并在正文写清原因。
11. **决策只追加**：一旦 `accepted`，不要改正文；要推翻就新建一条并把旧的标为 `superseded`。
12. **docs 不参与状态流转**：`docs/` 是普通项目文档，没有 `status` 字段；不要为它调用 `project.status`。
13. **摘要块不手改**：`SUMMARY.md` 中 `CREW:SUMMARY` 标记之间的内容由工具生成，下次同步会覆盖；不要通过写文件接口改它。
14. **不越界**：只操作当前项目根目录内的 `.project/`；相对路径不允许跳出项目根，也不接受符号链接逃逸。
15. **项目知识不带走**：不把这里的业务事实写进员工个人记忆或通用技能包。
16. **删除**：issues / plans / tasks 都可以手动删除（界面卡片与详情里都有删除入口，AI 可用删除工具）；decisions 仍然只追加，不删除。

## 给 Agent 的约定

- 做业务功能前先读 `SUMMARY.md` / `.project/features` 与相关 `decisions`，不要只凭仓库代码反推业务规则；需要细节时再按需读取具体文件。
- 修改前说明要改哪个文件、为什么；修改后把结论同步回群聊。
- 修复 issue 时用结构化工具记录轮次摘要（不要只改 status）；审核前先确认 issue 状态，未开始本轮修改的不要重复审核。
- 员工跨项目时，只带自己的人设、记忆与技能包；进入新项目后从该项目自己的 `.project/` 重新读起。
