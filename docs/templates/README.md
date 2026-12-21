# 员工导入模板说明

模板文件：[`employee-import-template.json`](employee-import-template.json)

## 怎么使用

1. 复制模板文件（或另存一份），保留 JSON 格式（UTF-8，不带注释）。
2. 修改 `employee` 里的字段：至少填写 `name`（昵称），并按需填写岗位、人设、技能、模型和记忆。
3. 打开 Crew →「员工库」→「导入」，选择保存好的 `.json` 文件即可。

## 字段说明

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `format` | 是 | 固定为 `dsh-crew.employee/2`（单个员工模板） |
| `schemaVersion` | 是 | 固定为 `2` |
| `employee.name` | 是 | 员工昵称，可随时修改；最长 80 字符 |
| `employee.title` | 否 | 岗位 / 头衔，默认 `团队成员` |
| `employee.color` | 否 | 头像底色，十六进制颜色，如 `#3b82f6` |
| `employee.avatar` | 否 | 头像 data URL（PNG/JPEG/WebP/GIF，≤2MB）；留空则用首字/底色头像 |
| `employee.soul` | 否 | 人设（灵魂）正文：性格、工作方式、擅长什么 |
| `employee.skills` | 否 | 技能包 ID 数组：`software-development`、`research`、`pmaster`、`data-analysis`、`productivity` |
| `employee.model.provider` | 建议填 | DSH 模型供应商 ID。填错或留空时员工会显示离线，导入后可在员工库重新选择模型 |
| `employee.model.model` | 建议填 | 模型 ID |
| `employee.model.reasoningEffort` | 否 | `low` / `medium` / `high`，或留空跟随模型默认 |
| `employee.memory` | 是 | 长期记忆正文（纯文本，可为空字符串 `""`） |
| `employee.memoryCapacity` | 是 | 记忆容量，100–200000 的整数，默认 4000 |
| `employee.memoryVersion` | 否 | 记忆版本号，模板默认 0 |
| `employee.handle` | 否 | 可选旧标识，普通导入无需填写 |

## 注意

- 导入包不包含/不会改变员工 ID：导入时由系统自动生成一个新 ID；昵称可以随时修改。
- 不要放入 API Key、Cookie、会话记录或项目知识；模板字段足够描述一位员工。
- 导入相同昵称时，系统会自动生成「（导入）」等后缀，不会覆盖已有员工。
- 想一次导入多位员工，可以在员工库先导出「全部员工」参考 `dsh-crew.library/2` 格式（`employees` 为员工数组）；或把多个员工分别用本模板导入。
- 模板中的模型 `deepseek-account / deepseek-flash` 只是示例，请按你本机 DSH 实际配置的模型填写；也可以先留空或填一个不可用的值，导入后到员工库重新绑定模型。
