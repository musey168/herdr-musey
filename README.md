# musey-workbench

musey 的自用工作台：Herdr.app 的 `musey` 布局、本机监控、定时任务、待办、会话归档、中文界面，以及可一键还原的 Codex 配置。

![musey 布局（深色）](assets/overview-dark.png)

浅色外观用仓库里的 `musey-light` 主题：

![musey 布局（浅色）](assets/overview-light.png)

## 组成

| 路径 | 是什么 |
| --- | --- |
| `layouts/musey.json` | 统一布局：左侧空间与代理列表、顶部标签栏、右侧面板栈 |
| `mods/musey-monitor/` | 本机监控：CPU、内存、交换、GPU、磁盘与储存空间构成，Codex 当前上下文，另带阿里云 Token Plan 的配额和用量统计 |
| `mods/musey-codex/` | Codex 会话：本机全部 Codex 会话（含没开在 Herdr 里的），可跳转 / resume / 归档 |
| `mods/herdr-scheduler/` | 定时任务：每天 / 每周 / 间隔 / cron，跑 prompt 或脚本，带历史、暂停、补跑、超时 |
| `mods/musey-todo/` | 待办：自然语言添加、优先级、标签、子任务、重复、搜索，还能开个 tab 交给 agent 做 |
| `mods/musey-archive/` | 会话归档：记录目录、命令和会话 id，关掉终端，之后恢复并 resume |
| `mods/musey-hooks/` | Codex hooks 事件：消费 `data/musey-hooks/events.jsonl`，发通知、更新 `hooks.*` 共享状态，并在 `SessionEnd` 时自动归档会话 |
| `mods/musey-auto-title/` | 终端标签自动改名；Go 源码在 `vendor/herdr-auto-title/`，安装时现编 |
| `mods/musey-quiet/` | 窗格标题和通知条的外观 |
| `mods/musey-zh/` | Herdr 官方 mod 的中文克隆，装成 `musey-zh-<id>`，官方目录不动 |
| `mcp/musey/` | 只读 MCP server：stdio，向 Codex 提供会话、上下文、待办、归档、定时任务 5 个只读工具 |
| `themes/musey-light.json` | 浅色主题 `musey-light` |
| `install.sh` | 一键安装 |

## 面板

顶栏右上角有六个按钮：文件、变更、监控、会话、定时任务、待办。`layout:musey` 段里的快捷键：

| 键 | 面板 |
| --- | --- |
| `cmd-shift-f` | 文件 |
| `cmd-shift-g` | 变更 |
| `cmd-shift-h` | 监控 |
| `cmd-shift-c` | 会话 |
| `cmd-shift-a` | 定时任务 |
| `cmd-shift-t` | 待办 |

监控只读这台 Mac 的本地数据（10 秒一次），阿里云 Token Plan 的配额和用量走本机 `bl` 登录态
（5 分钟一次；没登录会提示 `bl auth login --oauth --config token-plan`），储存空间构成 15 分钟一次；
面板不在窗口里时不采样。GPU 功耗要 `sudo -n powermetrics` 读得到才有，没有就只显示占用。

「Codex 上下文」卡看的是当前聚焦的 Codex 标签，读的是当前上下文窗口，不是会话累计：
优先用 Codex 官方 statusline 的实时快照，没接上的旧会话从 `~/.codex/sessions` 的 rollout 日志里补；
多开了 Codex 会话时，点卡片里的芯片切到对应标签。

「Codex 会话」面板列的是本机所有 Codex 会话，列表走 Codex 官方的 `codex app-server`
（`thread/list`），不在 Herdr 里开着的也在。点一条：开着就切过去，没开就新标签里 `codex resume`；
「已打开」只看现在的标签，「已归档」看 Codex 自己归档掉的；每条的「归档 / 恢复」调 `codex archive`。
已经开着的会话会标出运行状态和当前上下文占用。

待办存 `~/.config/herdr-app/data/musey-todo/tasks.json`。输入框一行写完：
`明天 15:00 交报告 #工作 @客户 !高`（也认 今天 / 后天 / 周X / M月D日 / 每天 / 每周 等）。任务可以加子任务和重复；
「新建 tab 交给 agent」会开一个 tab 让 agent 去做；详情页也能从最近 10 个已有 Codex 会话里选一个，
用 `codex queue` 把这条待办发到该会话。两条路做完都要你点「确认完成」才算完成。

![待办](assets/todo.png)

定时任务就是 `mods/herdr-scheduler/jobs/` 下的一个 JS 文件，面板上点「新建定时任务」会替你写；
字段说明看 `mods/herdr-scheduler/examples/`。它跑在 Herdr.app 里，没有常驻服务，Herdr 关掉就不跑；
布局里另外挂了一个 headless 副本，右侧面板收起来时也能按时触发。

![定时任务](assets/scheduler.png)

## 会话归档

和 herdr-archive / herdr-settle 那类项目一样是真归档：先把每个终端的工作目录、命令和 agent 会话 id 记下来，
再关掉终端，内存会真的释放。

- 归档：鼠标停在左侧会话上点归档图标，或右键会话 / 标签页选「归档（关闭终端，可恢复）」。
  agent 正在 `working` 或 `blocked` 时会拒绝，等它停下来再归档。
- 恢复：左下角「已归档 N」里点一条，按原来的 space / tab id 重建终端。Codex 跑 `codex resume <id>`，
  Claude 跑 `claude --resume <id>`，然后恢复名字和顺序并切过去。右键条目可以只删记录。
- 会丢的：终端 scrollback、标签内的分屏、归档时正在跑的非 agent 进程、agent 半截的输入。
  会话历史本身不丢（agent 自己存着）。
- 记录在 `~/.config/herdr-app/shared.json` 的 `musey.archive` 键里。

## Codex hooks

`codex/hooks/` 覆盖 Codex 0.180 的全部 14 个 hook 事件（`SessionStart / SessionEnd / UserPromptSubmit / PreToolUse /
PermissionRequest / PostToolUse / PreCompact / PostCompact / SubagentStart / SubagentStop / Stop / Interrupt /
PreModelRequest / PostModelRequest`），把精简后的事件追加到 `~/.config/herdr-app/data/musey-hooks/events.jsonl`
（权限 0600，超过 1 MiB 轮转到 `events.jsonl.1`）。`PreToolUse` / `PostToolUse` 只保留 `tool_name`、`tool_use_id` 和
`command` / `path` 等定位字段（`update_plan` 保留完整 plan），不落整段 `tool_input` / `tool_response`；`UserPromptSubmit`
的 prompt 截到 1000 字。全量 Pre/PostToolUse 会多起 node 进程，这些 hook 都是 `async`，不拖慢主流程。

`mods/musey-hooks` 常驻监听这个文件：本轮完成 / 需要确认 / 被中断 / 上下文压缩后发通知（终端已聚焦或 Herdr 已提醒时不重复），
session 状态记录最近 prompt、压缩状态、subagent 和最近工具（工具活动最多每 2 秒写一次 shared，避免频繁重绘），并把 session、
逐请求 token 用量（含 `PreModelRequest` 配对出的耗时）和 `update_plan` 计划写到 `hooks.sessions` /
`hooks.usage` / `hooks.plan`。监控的「Codex 上下文」卡显示「Codex 累计用量」（本机全部会话的 token 累计，来自 Codex hooks）；
归档恢复 Codex 会话时优先用 `hooks.sessions` 里的 session id（找不到再退回屏幕抓取）；待办面板显示「Codex 当前计划」，
可以一键导入为待办。改过 `hooks.json` 要在 Codex 的 `/hooks` 里重新信任。

收到 `SessionEnd` 且 `session_id` 是合法 UUID 时，`mods/musey-hooks` 会自动执行 `codex archive <session_id>`
（每个 session 只归档一次，失败只记日志、不重试）。默认开启；在
`~/.config/herdr-app/data/musey-hooks/config.json` 写 `{"autoArchive": false}` 可关闭，文件缺失或 JSON 损坏都按默认开启。
没有游标时回放的历史事件只补状态，不补通知，也不补归档；轮转后按事件时间戳去重，不重复通知或归档。

## MCP（只读）

`mcp/musey/server.py` 是只用 Python 标准库的 stdio MCP server，只读本机数据：
`sessions_list`、`session_context`、`todo_list`、`archive_list`、`scheduler_list`。
`install.sh` 会把它装到 `~/.config/herdr-app/mcp/musey/` 并在 Codex 里注册 `musey`；
`codex/config.toml.tmpl` 里也有同一段 `[mcp_servers.musey]`，重跑 `codex/install.sh` 不会丢。
工具不返回密钥、token 或完整对话，返回条数有上限，日志只写 stderr；写操作不在这一版范围内。

## 安装

需要 Herdr.app（带 `hc`）和 `python3`；监控的本地读数用的是 macOS 的命令；有 Go 才会编译 auto-title 的二进制。

```sh
git clone https://github.com/musey168/musey-workbench.git
cd musey-workbench
sh install.sh
```

脚本做的事：

1. 把 mod `cp -R` 到 `~/.config/herdr-app/mods/`（不软链：Herdr 的 mod 加载器不接受 app home 之外的模块）。
   同名旧目录挪到 `~/.config/herdr-app/musey-backups/<id>.bak`，每个 mod 只留一份旧版。
2. 布局写到 `~/.config/herdr-app/layouts/musey.json`，浅色主题写到 `~/.config/herdr-app/themes/musey-light.json`。
3. 键位合并进 `~/.config/herdr-app/keys.json`：仓库的 `layout:musey` 段直接覆盖，其余只补缺的。
4. 有 Go 就把 `vendor/herdr-auto-title` 编译到 `~/.local/bin/herdr-auto-title`。
5. 在 Codex 里注册 `musey-context` statusline 提供方，并让 `tui.status_line_provider` 指向它；
   `~/.codex/config.toml` 里已经配了别的自定义 provider 时不动，原文件备份在 `musey-backups/` 下。
6. 把 `mcp/musey/` 装到 `~/.config/herdr-app/mcp/musey/`，并在 Codex 里注册只读 MCP `musey`。

脚本不切布局、不重启 Herdr.app、不动 Herdr 官方 mod，也不改登录服务。装完重启 Herdr.app，然后：

```sh
herdr-app do layout.switch '{"name":"musey"}'
```

自动标题的常驻服务要自己注册一次：`herdr-auto-title desktop install`；它的开关是 `cmd-alt-t`。

## Codex 配置

`codex/` 里是脱敏后的 Codex 全局配置：`config.toml` 模板、全局 `AGENTS.md`、hooks、`scope-guard` skill、模型目录。换电脑时能一键还原：

```sh
sh codex/install.sh --dry-run
sh codex/install.sh
```

说明见 [codex/README.md](codex/README.md)。

## 许可

MIT © 2026 musey，见 [LICENSE](LICENSE)。
