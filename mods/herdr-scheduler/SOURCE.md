# 来源与许可

直接复用 `kimsuhan/herdr-scheduler`，替代原先基于 Go 守护进程和 launchd 的
`musey-automations`。

- **上游仓库**：https://github.com/kimsuhan/herdr-scheduler
- **抄取提交**：`1df8afc`（2026-12-08）
- **抄取路径**：`app/mods/herdr-scheduler/`
- **授权**：MIT，`LICENSE` 原文照抄。

## 本地改动

- 增加完整简体中文界面，默认使用中文界面和中文 agent prompt，仍可切换到 English / 한국어。
- `mod.json` 改为不自动停靠，由 musey 布局的右侧面板承载；布局另放一个 headless 副本，让定时任务在面板未显示时也能触发。
- 增加顶栏用的 `clock.svg`。
- **cron 表达式**：5 段（分 时 日 月 周），支持 `*`、`a-b`、`a,b`、`*/n`、`MON-FRI`，
  日与周同时受限时按 cron 的 OR 语义；表单里实时显示未来三次运行。
- **超时**：任务可写 `timeout: "30m"`，到点还没跑完就结束运行并记一条 failed。
- **全部暂停 / 全部恢复**、**按名称/说明搜索**。
- 去掉上游 GitHub 更新检查和「一键更新到上游版本」：本副本已经改过，跟着上游走会覆盖这些改动。
