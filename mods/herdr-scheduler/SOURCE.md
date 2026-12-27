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
- 更新提示要求保留本地中文翻译和默认语言，避免覆盖仓库定制。
