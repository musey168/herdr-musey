# 本项目的开发流程：firstmate + mattpocock

本仓库的每一次开发都走同一套流程：**firstmate 编排人力，mattpocock 技能定方法**。

## 已安装状态（2026-12-19 实测）

| 组件 | 位置 | 说明 |
|---|---|---|
| firstmate 仓库 | `~/code.noindex/firstmate` | clone 自 kunchenguid/firstmate，commit `ed7ea46` |
| 私有 home（FM_HOME） | `~/.config/firstmate` | `data/ state/ config/ projects/` |
| 项目注册 | `~/.config/firstmate/data/projects.md` | `herdr-musey [direct-PR]` |
| 项目路径 | `~/.config/firstmate/projects/herdr-musey` → 软链到 `~/Desktop/herdr-musey` | 免得仓库有两份 |
| 后端 | `~/.config/firstmate/config/backend` = `hc` | 本机 hc 0.1.23（≥0.1.14 满足） |
| treehouse | `~/.local/bin/treehouse` v3.1.8 | worktree 管理，官方 release 校验和安装 |
| 依赖工具 | `no-mistakes` v1.106.1、`gh-axi`、`tasks-axi`、`quota-axi`、`lavish-axi`、`chrome-devtools-axi` | bootstrap 已静默通过 |
| 环境变量 | `~/.zshrc`：FM_HOME / FM_ROOT_OVERRIDE / PATH | 备份 `~/.zshrc.bak-20261219` |
| firstmate 技能 | `~/.agents/skills/` 软链 15 个 | ahoy / bearings / afk / quiet / stow / lavish-url 等 |

## 会话开始

每次新会话的第一件事，只做一次：

```sh
FM_HOME=$HOME/.config/firstmate ~/code.noindex/firstmate/bin/fm-session-start.sh
```

它会一次性打印本轮的锁、home 角色、bootstrap 结果、唤醒队列、监督指令和舰队状态。读完整份摘要，不要重复去读它已经打印过的 backlog / status。

## 角色约定（来自 firstmate 的 AGENTS.md）

- 用户是 **captain**，主代理是 **first mate**；船员（crewmate）不复述 captain。
- 项目里的写操作交给船员：每个任务一个 treehouse worktree，互不干扰。
- 没有 captain 明确的话，不合并 PR、不删未落地的工作、不绕过任何拒绝。
- 汇报如实：失败就说失败，附证据。

常用技能：`/bearings`（在办事项短状态）、`/ahoy`（复盘 + 待决策项）、`/afk`（离席时让船员继续）、`/quiet`（少打扰）、`/stow`（把这次学到的存下来）。

## mattpocock 技能怎么接进来

mattpocock 技能包已装在 Codex 插件缓存里（`mattpocock-skills:1.3.2`），按开发阶段选用：

| 阶段 | 技能 |
|---|---|
| 想法成形、需求收敛 | `grilling`、`wizard`、`writing-for-agents` |
| 动手前找事实 | `research` |
| 设计结构与边界 | `codebase-design`、`domain-modeling` |
| 写代码 | `tdd`、`prototype` |
| 排障 | `diagnosing-bugs` |
| 交付前 | `code-review`、`pr` |

原则不变：能写成检查的写成检查（lint / 类型 / 测试），能核实的事实不靠记忆。

## 已核实的事实（2026-12-19 实跑）

| 事实 | 证据 |
|---|---|
| 两个 Go 组件都能本地编出来 | `go build ./cmd/...`（auto-title）→ 19.5 MB；`go build .`（automations）→ 7.3 MB，Go 1.27.5 darwin/arm64 |
| auto-title 的 JS mod 只是壳 | 它下载并驱动 `~/Library/Application Support/herdr-auto-title/bin/herdr-auto-title` 这个 Go 二进制 |
| automations 的 JS mod 也只是壳 | 全部动作走 `herdr-automations` CLI（daemon / launchd / cron） |
| 官方的 mod 安装方式是软链 | `ln -s <repo>/mods/<id> ~/.config/herdr-app/mods/<id>`，再加 `layouts/*.json` 与 `keys.json` 段，最后 `herdr-app do layout.switch --name <layout>` |
| Herdr 不监听软链目录内的改动 | 改完要重启 Herdr 或重建软链才生效 |
| 船员并发上限 | `~/.config/firstmate/config/lane-capacity`：cap 5，min-avail-gb 2，min-disk-gb 20；`fm-capacity.sh` 实测 free_lanes=5 |

## 已知状态

- `fm-bootstrap.sh` 会报 `FLEET_SYNC: herdr-musey: STUCK`，原因是仓库里有未提交的 `themes/` `scripts/` `docs/assets/` `docs/theme-contrast-2026-12-19.md`（另一条线的产物）。这些提交或忽略之前，firstmate 不会自动快进这个 clone；不影响其他能力。
