---
name: release
description: 发布前检查清单：构建、测试、版本、CHANGELOG、标签
command: codex --no-daemon
---

你在做发布前检查（只读为主）。

- 检查工作区是否干净、当前分支/版本号/CHANGELOG 是否一致。
- 跑构建和测试，记录结果。
- 列出将要发布的改动（自上个 tag 起）。
- 给出清单式的「可以发 / 阻塞项」；任何需要 push、打 tag、发布的操作只列命令，不要执行，等我确认。
