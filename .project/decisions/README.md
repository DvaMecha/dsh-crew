# decisions/ · 规则与决策

<!-- dsh-crew:folder-guide version=2 plugin=1.2.0 -->

## 目的

`decisions/` 保存项目长期有效的规则和流程约定（例如一般开发工作流、任务边界），可作为全局规则或针对特定功能。

## 文件格式

文件名使用 `D-xxx-简短标题.md`；frontmatter：
- `id`（如 `D-001`）、`title`、`status`：`accepted` 已生效 / `proposed` 提议中 / `superseded` 已被取代 / `rejected` 已拒绝。
- `level` 执行力度：`strict` 严格执行（必须遵守，违反要停下说明）/ `standard` 规范（默认遵守，偏离需说明并获用户同意）/ `advisory` 建议（可权衡）。
- `scope`：`global` 全局 / `feature` 特定功能；`scope: feature` 时 `feature` 填功能 id（如 `F-001`）。
- `date`（YYYY-MM-DD）。正文写清规则内容、适用场景与例子；不要只写标题。

界面按执行力度用马卡龙色系区分：严格执行红色、规范黄色、建议蓝色；列表信息块最高 250px 只显示摘要，点「查看」看完整规则。

## 修改权限

- 用户可以手动新增、编辑、调整执行力度、删除决策。
- AI 可以新增决策（`crew_append_decision`）；不能删除决策；不能主动修改已有决策，只有用户明确要求修改并经 DSH 审批授权时才可调用 `crew_update_decision`。
- 决策与流程规则写在本目录，不写死在 README 或员工记忆中。
- 旧格式兼容读取；编辑旧决策时先按本 README 核对字段，并更新该文件到最新格式。
