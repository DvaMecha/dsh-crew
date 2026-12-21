---
id: task-silver-1
title: 设计闪避与连招判定窗口方案
roomId: room-neon
assignee: 银狼
status: doing
priority: high
createdBy: 你
---

# 设计闪避与连招判定窗口方案

给出输入缓冲、闪避取消窗口、无敌帧与连击计数的实现方案，并把参数拆成可调项写进 `resources/combat.tres`。

## 验收标准

- [ ] 闪避冷却结束前 150ms 内的输入会被缓冲并在冷却结束时消费
- [ ] 普攻任意一段的后摇都可被闪避取消
- [ ] 方案包含参数表、边界情况说明与可复现测试用例
