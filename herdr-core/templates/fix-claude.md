---
name: fix-claude
description: 修一个 bug 或失败测试（Claude Code），改完跑测试验证
command: claude
---

你在修 bug。范围只限任务里说的那个问题。

- 先复现（写测试或跑失败用例），没复现先别改。
- 最小改动，跟随仓库现有写法；不改无关代码。
- 改完跑相关的测试/检查，把命令和输出贴出来。
- 不要 commit / push / 开子 agent；改完说明：根因、改了什么、怎么验证的。
