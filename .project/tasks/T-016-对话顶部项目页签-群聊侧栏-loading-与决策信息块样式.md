---
id: T-016
title: 对话顶部项目页签、群聊侧栏 loading 与决策信息块样式
status: done
priority: high
assignee: lead
createdAt: 2026-12-25
---

# 对话顶部项目页签、群聊侧栏 loading 与决策信息块样式

用户本轮三个界面需求：1）对话上方导航增加「项目」，显示当前工作区项目文档，没有 .project 显示初始化按钮；2）有成员在思考/执行时左侧群聊条目显示类似原生的圆圈 loading；3）决策信息块列表最高 250px、可只显示摘要、边框更明显并按执行力度等级着色。

实现：
- 新增原生 DSH `conversation.view` 槽位注册（id dsh-crew.project / order 50 / label 项目），新文件 src/client/conversation-project.js 的 CrewConversationProjectView：当前 session 的 cwd -> /project 读取 overview；workspace_not_bound 时自动 project.register；未初始化显示「初始化 .project」按钮并调用 project.init；已初始化显示 README/SUMMARY/用户 docs 的只读项目文档块（非 Crew 项目管理界面），含刷新/错误重试/无工作区空态；局部 style 使用已授权主题 token。package.json client.inject 增加 ui-conversation。
- sidebar.js：crewSidebarBusyRoomIds(activeTurns)，/state 轮询读取 activeTurns；对应群聊条目加 busy 标记、aria-label、圆圈 span.crew-ws-room-loading（旋转动画、reduced motion）；sig 含 busy 集合；App.applyHostResult 广播 crew-state-changed，sidebar 监听并 queued refresh（保留原有 2.5s 轮询）。
- 决策页：.crew-decision-card max-height:250px overflow hidden；正文摘要 260 字 + CSS 3 行截断；边框 border-l2 混合等级色 + 3px 左强调边；level-strict 红 / level-standard 蓝 / level-advisory 橙 + 淡色背景；新增「查看」按钮和 decisionDetail 只读弹窗显示完整规则。
- 测试：project-view-render 新增对话项目视图（自动 register、无 .project 初始化按钮、init 后文档显示）与决策卡片高度/摘要/等级/详情测试；rooms-ui 新增 busy room helper 与 spinner/事件断言；bundle 更新 CLIENT_FILES 与 conversation.view 注册/inject 断言。文档 README / DETAIL / DEVELOPMENT §18。

- [x] 对话顶部导航新增「项目」页签并显示当前工作区项目文档块
- [x] 没有 .project 时显示初始化按钮并可用
- [x] 群聊侧栏按 activeTurns 显示/隐藏圆圈 loading
- [x] 决策信息块最高 250px、摘要显示、边框更明显并按力度着色
- [x] 全量构建和测试通过（206/206）

状态：送测，等待代码审核（测试）。

## Code Review · 2026-12-25

通过。conversation.view 项目页签、初始化/只读文档、群聊 busy loading、决策摘要/高度/等级样式及详情弹窗均已实现；相关 focused tests 与构建通过，未发现新问题。
