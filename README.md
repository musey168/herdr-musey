# musey-workbench

musey 的自用工作台：Herdr.app 的 `musey` 布局、本机监控、Codex 会话、时间线、定时任务、待办、待答收件箱、Issues、会话归档、中文界面，以及可一键还原的 Codex 配置。

![musey-workbench 架构图](docs/architecture.svg)

![musey 布局（深色）](assets/overview-dark.png)

浅色外观用仓库里的 `musey-light` 主题：

![musey 布局（浅色）](assets/overview-light.png)

## 数据流

对应架构图里的 1–5：

1. **读数据** — `musey-monitor` 每 10 秒读本机（CPU / 内存 / GPU / 磁盘 / 储存空间构成），3 秒读 Codex 当前上下文，5 分钟读阿里云 Token Plan 配额与用量，30 分钟跑一次 `codex doctor --json`（Codex 健康）；`musey-codex` 读常驻 helper 写的会话快照（`codex app-server` 的 `thread/list`）；`musey-hooks` 消费 `data/musey-hooks/events.jsonl`；`musey-timeline` 也读 `events.jsonl`（按 prompt 的时间线）；`herdr-scheduler` 按 `jobs/*.js` 触发；`musey-todo` 读 `data/musey-todo/tasks.json` 和聚焦目录的 `TODO.md`；`musey-approvals` 读 `data/musey-approvals/pending/` 和 `hooks.sessions`（Codex 的提问）；`musey-issues` 用 `gh` 读当前 repo 的 open issues。
2. **派活** — 会话面板 / 待办 / 终端右键菜单用 `codex queue` 把话发到已有会话，或新开 tab 跑 `codex resume`；MCP `musey` 的 `codex_queue` 是同一件事的 agent 入口。
3. **交结果** — Codex 的 14 个 hook 事件经 `event-bridge.js` 写进 `events.jsonl`，`musey-hooks` 常驻消费 → 写 `hooks.sessions` / `hooks.usage` / `hooks.plan` 共享状态、发通知、`SessionEnd` 自动归档；`PermissionRequest` 由 `event-bridge.js` 等审批收件箱的决定再回给 Codex。
4. **提醒你** — 应用内通知（右上角，`musey-notify`）、离开窗口时的 macOS 系统通知、Dock 角标（blocked 优先，其次 done）、命令面板、`cmd-alt-n` 快速加待办浮层。
5. **你动一下** — 点一条会话就切过去，确认待办，或在浮层里加一条：都落回同一份数据文件或直接切标签。

安装：`sh install.sh` → `sh codex/install.sh` → 重启 Herdr → `herdr-app do layout.switch '{"name":"musey"}'`。

本机实际装了什么（skills、plugins、MCP、hooks、mods、模板）见 [docs/state.md](docs/state.md)。

## 组成

| 路径 | 是什么 |
| --- | --- |
| `layouts/musey.json` | 统一布局：左侧收件箱（注意力优先，可切到项目树）、顶部标签栏、右侧面板栈 |
| `mods/musey-monitor/` | 本机监控：CPU、内存、交换、GPU、磁盘、储存空间构成；Codex 当前上下文、Codex 累计用量、Codex 健康；阿里云 Token Plan 的配额和用量统计 |
| `mods/musey-codex/` | Codex 会话：本机全部 Codex 会话（含没开在 Herdr 里的），常驻 helper 快照，可跳转 / resume / 发话 / 归档，运行中的会话显示当前计划进度 |
| `mods/herdr-scheduler/` | 定时任务：每天 / 每周 / 间隔 / cron，跑 prompt 或脚本，带历史、暂停、补跑、超时 |
| `mods/musey-todo/` | 待办：你自己的待办清单——自然语言添加、优先级、标签、子任务、重复、搜索，还能开个 tab 交给 agent 做 |
| `mods/musey-approvals/` | 待答收件箱：Codex 以提问结束一个 turn 时直接在这里回答（`hc send` 发回终端），请求确认时点允许 / 拒绝（`PermissionRequest` hook 桥）；YOLO 模式不会触发审批 |
| `mods/musey-issues/` | Issues：当前 repo 的 GitHub open issues（`gh` 读，按 进行中 / 可开始 / 被阻塞 分组），可展开正文、起 agent、复制给 agent、在 GitHub 打开；只读，不改 GitHub |
| `mods/musey-timeline/` | 时间线：当前聚焦的 Codex 会话按 prompt 列出用时、输出 token、改的文件、跑的命令和回复开头；数据来自 `data/musey-hooks/events.jsonl` |
| `mods/musey-archive/` | 会话归档：记录目录、命令和会话 id，关掉终端，之后恢复并 resume |
| `mods/musey-hooks/` | Codex hooks 事件：消费 `data/musey-hooks/events.jsonl`，发通知、更新 `hooks.*` 共享状态，并在 `SessionEnd` 时自动归档会话 |
| `mods/musey-auto-title/` | 终端标签自动改名；Go 源码在 `vendor/herdr-auto-title/`，安装时现编 |
| `mods/musey-quick/` | 快速加待办：命令面板 / `cmd-alt-n` 打开的浮层，一行自然语言写进待办 |
| `mods/musey-badge/` | Dock 角标：需要你处理的 agent 数（blocked 优先，其次 done） |
| `mods/musey-notify/` | 通知中心：接管 `toast` 槽位，在右上角画通知；Herdr 窗口不在前台时同时发 macOS 系统通知 |
| `mods/musey-terminal-menu/` | 终端右键菜单：官方菜单 +「发给 Codex 会话…」「新建待办」 |
| `mods/musey-codex-send/` | 「发给 Codex 会话…」对话框：最近会话列表，`codex queue` 发过去 |
| `mods/musey-link/` | 终端文件链接 handler：Ctrl/Cmd 点文件路径用系统默认程序打开 |
| `mods/musey-files-menu/` | 文件面板右键菜单：打开、用默认程序打开、在访达中显示、复制路径、重命名、新建文件/文件夹、移到废纸篓 |
| `mods/musey-quiet/` | 窗格标题的外观 |
| `mods/musey-zh/` | Herdr 官方 mod 的中文克隆，装成 `musey-zh-<id>`，官方目录不动 |
| `herdr-core/templates/` | herdr-core 模板：`reviewer` / `fix` / `test` / `release`，`hc run <模板名>` 用 |
| `mcp/musey/` | MCP server（stdio）：5 个只读工具 + 4 个受控动作工具（发话、归档/恢复、添加待办） |
| `themes/musey-light.json` | 浅色主题 `musey-light` |
| `vendor/` | 外部资产快照（mattpocock skills、herdr skills、ego-browser skill、herdr-auto-title）+ 版本台账，见 [vendor/README.md](vendor/README.md) |
| `install.sh` | 一键安装 |

## 面板

顶栏右上角有九个按钮：文件、变更、监控、会话、时间线、定时任务、待办、待答、Issues。`layout:musey` 段里的快捷键：

| 键 | 面板 |
| --- | --- |
| `cmd-shift-f` | 文件 |
| `cmd-shift-g` | 变更 |
| `cmd-shift-h` | 监控 |
| `cmd-shift-c` | 会话 |
| `cmd-shift-e` | 时间线 |
| `cmd-shift-a` | 定时任务 |
| `cmd-shift-t` | 待办 |
| `cmd-shift-b` | 待答 |
| `cmd-shift-i` | Issues |
| `cmd-alt-n` | 快速加待办浮层（全局，来自 `musey-quick/keys.json`） |

文件面板跟着当前聚焦终端的目录：点文件打开编辑，`cmd-s` 或「保存」写回磁盘，大文件只读。
右键文件 / 文件夹有打开、用默认程序打开、在访达中显示、复制路径、重命名、移到废纸篓；
右键空白处可新建文件 / 文件夹、刷新。`cmd-s` 来自 `musey-zh-files/keys.json` 的 `mod:musey-zh-files` 段。

变更面板汇总当前仓库的所有 worktree（含 `~/.worktrees` 下别的会话的），按 worktree 分组列出未提交改动。

## 收件箱（左侧栏）

左侧栏默认是 T3 Code 那种「注意力优先」的收件箱（`mods/musey-zh/sheet-side/inbox.js`）；
标题右边的「项目树」切到项目树（`spaces.js` + `tree.js`），在那边点「收件箱」回来。
选择记在 localStorage 的 `sidebar.view`（`inbox` / `tree`）。

- 卡片：第一行 space 名 + 状态 / 多久没变，第二行代理标题，第三行分支；右键是标签页菜单。
  悬停时右上角换成「置顶 / 收起」：收起走 Herdr 自己的 `tab.settle`（从列表拿开，还在跑）。
- 没在跑的排在上面：「需要你」最前，其余按最近回来排；跑完没看过的标「已完成」，看过的只留时间。
- 架子：进行中（`working`，默认折叠，正在看的那个照样露出来）、已收起（`tab.settle` 的 tab，点一下取消收起并打开）
  跟着列表走；「已归档」（`musey-archive`，点一条恢复）固定在侧栏最底部。
- 列表顺序同步给 `setAgentOrder`，`agent.next` / `agent.prev` 按它走。

### 项目树

按项目（git repo）组织的树：项目 → space（主仓 / worktree）→ agent。

- 项目行：色块 + 项目名（repo 名），点一下折叠；折叠后行尾显示这个项目里
  ● 需要你 / ▶ 进行中 / ✓ 已完成 的计数。
- 项目下面是它的 space：主仓读 branch（如 `main`），worktree 读它自己的 branch，起过名字的读名字；
  只有一个 agent 时内联写成 `branch · 代理标题`（点一下直接进它的 pane，悬停换成置顶 / 归档，
  tooltip 看项目名、分支和多久没变），多个 agent 才在下面展开成大一位缩进的子行。
- 多个 agent 折叠后，行尾显示 ● ▶ ✓ 计数（点一下跳到最紧急的那个）。
- 不在 git repo 里的 space（如 `~`）列在项目之后；一天没动静的 space 整行变淡；
  置顶区在最上面，「已归档」固定在侧栏最底部；连不上的其他机器不占一行。
- 列表顺序（含内联的单代理）同样同步给 `setAgentOrder`。

## 全局入口与终端动作

- 命令面板（`cmd-shift-p`）能搜到：打开文件 / 变更 / 监控 / Codex 会话 / 时间线 / 定时任务 / 待办 / 待答收件箱 / Issues，以及「新建待办」。
  面板项用 `layout.select` 切到 `panel-body` 对应子项（和上面的面板快捷键一致），「新建待办」用
  `mod.open musey-quick` 开浮层。
- 快速加待办：`cmd-alt-n` 或命令面板「新建待办」打开浮层，写 `明天 15:00 交报告 #工作 @客户 !高` 回车即可。
  它写的是和待办面板同一个 `data/musey-todo/tasks.json`，写完会 bump `shared("musey-todo.rev")`，
  已打开的待办面板跟着重读。
- Dock 角标（macOS）：`musey-badge` 在布局 `floating` 常驻，只在数量变化时调 `setBadge`：有 blocked 显示
  blocked 数，否则显示 done 数（你没看的时候跑完的），都没有就清空。
- 终端右键菜单（布局 root 的 `terminal_menu`）：保留官方菜单的重命名 / 拆分 / 放大 / 右键路由 / 退回 / 关闭，
  另加「发给 Codex 会话…」（最近会话列表，`codex queue` 发过去）和「新建待办」（带进快速加待办浮层）。
  文字取终端选中内容（`focused().selection` + `terminalRows`）；没选区时「发给 Codex 会话…」取屏幕最后 60 行。
- 终端里的文件路径 Ctrl/Cmd 点击（布局 root 的 `link_handlers: ["musey-link"]`）：用系统默认程序打开
  （macOS `open` / Linux `xdg-open` / Windows `start`）；远端或解析不出的路径返回 `pass`，交回 Herdr 默认。

## 通知

所有 `notify()`（Herdr 自己的「agent 需要你 / 已完成」、`musey-hooks` 的「Codex 本轮完成 / 需要确认」、
其它 mod 的操作回执）都走 `musey-notify`：

- **应用内：右上角**。布局的 `toast` 槽位指向 `musey-notify`：它把通知记进共享队列并立刻关掉
  app 自带的右下角提示条；布局 `floating` 里的 `notify-stack`（`edge: "top", align: "end"`）在右上角
  画最多 5 条，5 秒（warning / error 8 秒）自动消失。点一条执行它的 action 并移除。
- **离开 APP：macOS 系统通知**。Herdr 窗口不在前台（切到别的 app、最小化、隐藏、在别的 Space）时，
  同一条通知交给 `~/Applications/Herdr Notify.app` 发到通知中心：显示为「Herdr 通知」+ Herdr 图标，
  点击会激活 Herdr 并执行同样的 action（例如聚焦到那个 agent）。同一 agent 的新提醒用 group 替换旧提醒；
  在应用内点掉对应通知时会一并清掉系统通知。`settings.json` 的 `sounds.enabled` 打开时系统通知带提示音。
- **通知里带上它说了什么**：`musey-hooks` 的标题带 space 名（`Codex 本轮完成 · <space>`），正文是回复开头；
  Herdr 自己发的「needs you」提醒正文只有 space / tab 名，`musey-notify` 会读一眼那个终端的屏幕（`hc read`），
  把它正在问的那句话补进正文（抄了 `munza/herdr-mods` 的 better-alerts 做法）。
- **不重复、也不漏**：Herdr 自己的 `Codex finished` 由 `musey-hooks` 的「Codex 本轮完成」代替，
  `musey-notify` 仍会立刻关掉它原本的右下角提示条；窗口在前台且终端已聚焦时不弹通知，
  窗口不在前台（切到别的 app、隐藏、最小化）时即使终端在 Herdr 里仍聚焦，也会走通知和系统通知。
- **安装**：`install.sh` 把 Homebrew 的 `terminal-notifier` 复制成那个自定义 app（独立 bundle id
  `com.musey.herdr-notify`，只在不存在时创建——重签会重置 macOS 的通知权限）；没装 `terminal-notifier`
  时退回 `/usr/bin/osascript`，通知会显示为「脚本编辑器」。第一次发通知时 macOS 会问是否允许，
  也可以在 系统设置 → 通知 → Herdr 通知 里改。

监控只读这台 Mac 的本地数据（10 秒一次），Codex 上下文 3 秒一次，阿里云 Token Plan 的配额和用量走本机 `bl` 登录态
（5 分钟一次；网络/DNS 抖动时 30 秒后自动重试，没登录会提示 `bl auth login --oauth --config token-plan`），储存空间构成 15 分钟一次，
Codex 健康（`codex doctor --json`）30 分钟一次；面板不在窗口里时不采样。GPU 功耗要 `sudo -n powermetrics` 读得到才有，没有就只显示占用。

「Codex 上下文」卡看的是当前聚焦的 Codex 标签，读的是当前上下文窗口，不是会话累计：
优先用 Codex 官方 statusline 的实时快照，没接上的旧会话从 `~/.codex/sessions` 的 rollout 日志里补；
多开了 Codex 会话时，同一目录按 `hooks.sessions` 里的终端 → 会话 id 对齐，点卡片里的芯片也能切到对应标签。

「Codex 累计用量」卡是本机全部 Codex 会话的 token 累计（来自 Codex hooks 的 `PreModelRequest` 事件），
和上下文占用不是一回事；「Codex 健康」卡是 `codex doctor --json` 的结果，30 分钟缓存一次。

「Codex 会话」面板列的是本机所有 Codex 会话，列表走 Codex 官方的 `codex app-server`
（`thread/list`），不在 Herdr 里开着的也在。点一条：开着就切过去，没开就新标签里 `codex resume`；
「已打开」只看现在的标签，「已归档」看 Codex 自己归档掉的；每条的「归档 / 恢复」调 `codex archive`。
已经开着的会话会标出运行状态和当前上下文占用；正在用 `update_plan` 的会话下面显示「计划 N/M · 当前步骤」。
会话列表由常驻 helper 维持一条 `codex app-server` 连接、变化时写快照（`data/musey-codex/threads.json`），
面板监听快照文件刷新，不再每次 fork 一个 app-server。

待办存 `~/.config/herdr-app/data/musey-todo/tasks.json`。输入框一行写完：
`明天 15:00 交报告 #工作 @客户 !高`（也认 今天 / 后天 / 周X / M月D日 / 每天 / 每周 等）。任务可以加子任务和重复；
「新建 tab 交给 agent」会开一个 tab 让 agent 去做；详情页也能从最近 10 个已有 Codex 会话里选一个，
用 `codex queue` 把这条待办发到该会话。两条路做完都要你点「确认完成」才算完成。

![待办](assets/todo.png)

待办面板上面是「Codex 正在做」：自动显示正在跑的 Codex 会话的 `update_plan` 计划（`hooks.plans`，只读、自动刷新，不用你点）；
下面五个视图标签（今天 / 即将到来 / 全部 / 已完成 / 已归档）筛的是你自己的待办，标签上的数字是各视图条数。
标题栏把「我的待办」和「Codex 正在做」分开显示，不会再把自动计划误报成 0 条待办。
你的待办存 `~/.config/herdr-app/data/musey-todo/tasks.json`；`mcp__musey__todo_add` 写入后靠 `watchFolder` 自动刷新。

项目自己的 `TODO.md`（也认 `todo.md` / `TODO` / `TODO.txt` / `docs/TODO.md`）会作为建议出现在待办面板顶部：
列的是还没进待办的未完成条目，点「加入待办」逐条加入或「全部加入」；待办勾上 / 取消时，`TODO.md` 里同名的 checkbox 行跟着勾上 / 取消。
只看当前聚焦终端的目录（换成别的目录就自动换文件），15 秒重读一次。

## 待答收件箱

右侧「待答」面板收两样东西：

- **提问**：Codex 一个 turn 以纯文本提问结束时（`hooks.sessions` 里 `last_event` 是 `Stop` 且 `last_message` 以 `?`/`？` 结尾），
  列成卡片；在卡片里输入答案回车（或点「发送」），用 `hc send` 发回那个终端，卡片随后消失。24 小时以前的旧提问不显示。
- **审批**：Codex 请求确认（`PermissionRequest`）时，`event-bridge.js` 把请求写进 `~/.config/herdr-app/data/musey-approvals/pending/`，
  这里列出来，点「允许」或「拒绝」后 hook 把决定回给 Codex；120 秒不点就删掉 pending，退回 Codex 自己的确认框。
  做过的决定记在 `history.jsonl`。当前 Codex 是 YOLO（`approval_policy = never`）时不会产生审批请求。

定时任务就是 `mods/herdr-scheduler/jobs/` 下的一个 JS 文件，面板上点「新建定时任务」会替你写；
字段说明看 `mods/herdr-scheduler/examples/`。它跑在 Herdr.app 里，没有常驻服务，Herdr 关掉就不跑；
布局里另外挂了一个 headless 副本，右侧面板收起来时也能按时触发。
新建/编辑时「发给」可以选「新开 agent」或「已有 Codex 会话」：选已有会话时，到点用 `codex queue`
把 prompt 发进那个会话，不开新 agent 或 tab（会话列表来自 `musey-codex` 的 `codex_sessions.py`）。

![定时任务](assets/scheduler.png)

## 会话归档

和 herdr-archive / herdr-settle 那类项目一样是真归档：先把每个终端的工作目录、命令和 agent 会话 id 记下来，
再关掉终端，内存会真的释放。

- 归档：右键卡片 / 标签页选「归档（关闭终端，可恢复）」。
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
的 prompt 截到 1000 字。全量 Pre/PostToolUse 会多起 node 进程；除 `PermissionRequest` 外都是 `async`，不拖慢主流程。

`PermissionRequest` 是同步 hook：`event-bridge.js` 把请求写进 `data/musey-approvals/pending/`，等审批收件箱的回复
（最长 120 秒），拿到 allow / deny 就输出决定，超时就不输出、退回 Codex 自己的确认框；`hooks.json` 里给它的 timeout 是 150 秒。

`git-identity-guard.js` 是 PreToolUse 的同步守卫：命令里同时有 git 提交动作和 `-c user.name/user.email`、`--author`、
`GIT_AUTHOR_*` / `GIT_COMMITTER_*` 这类临时改身份的东西就 deny；commit message 里带 `Co-authored-by:` 也 deny
（commit message 里只是提到这些词不算）。GitHub 按邮箱认作者、也把 Co-authored-by 里的人算成 contributor，
写错或乱加会多出陌生 contributor。

`mods/musey-hooks` 常驻监听这个文件：本轮完成 / 需要确认 / 被中断 / 上下文压缩后发通知（窗口在前台且终端已聚焦时不重复；
窗口不在前台时即使终端聚焦也提醒；Herdr 已弹 needs you 时不重复；标题带 space 名），
session 状态记录最近 prompt、压缩状态、subagent 和最近工具（工具活动最多每 2 秒写一次 shared，避免频繁重绘），并把 session、
逐请求 token 用量（含 `PreModelRequest` 配对出的耗时）和 `update_plan` 计划写到 `hooks.sessions` /
`hooks.usage` / `hooks.plan` / `hooks.plans`（按会话各存一份）。监控的「Codex 上下文」卡显示「Codex 累计用量」（本机全部会话的 token 累计，来自 Codex hooks）；
归档恢复 Codex 会话时优先用 `hooks.sessions` 里的 session id（找不到再退回屏幕抓取）；Codex 会话面板在对应会话下面
显示当前计划进度（`计划 N/M · 当前步骤`，来自 `update_plan`）。改过 `hooks.json` 要在 Codex 的 `/hooks` 里重新信任。

收到 `SessionEnd` 且 `session_id` 是合法 UUID 时，`mods/musey-hooks` 会自动执行 `codex archive <session_id>`
（每个 session 只归档一次，失败只记日志、不重试）。默认开启；在
`~/.config/herdr-app/data/musey-hooks/config.json` 写 `{"autoArchive": false}` 可关闭，文件缺失或 JSON 损坏都按默认开启。
没有游标时回放的历史事件只补状态，不补通知，也不补归档；轮转后按事件时间戳去重，不重复通知或归档。

## MCP

`mcp/musey/server.py` 是只用 Python 标准库的 stdio MCP server：5 个只读工具读本机数据，4 个受控动作工具做有限写操作。
`install.sh` 会把它装到 `~/.config/herdr-app/mcp/musey/` 并在 Codex 里注册 `musey`；
`codex/config.toml.tmpl` 里也有同一段 `[mcp_servers.musey]`，重跑 `codex/install.sh` 不会丢。

| 工具 | 类型 | 作用 |
| --- | --- | --- |
| `sessions_list` | 只读 | 列出本机 Codex 会话，可按关键词过滤 |
| `session_context` | 只读 | 查看会话上下文用量 |
| `todo_list` | 只读 | 查看待办 |
| `archive_list` | 只读 | 查看 musey 会话归档记录 |
| `scheduler_list` | 只读 | 查看定时任务与最近一次状态 |
| `codex_queue` | 动作 | 校验会话 UUID 与非空消息（最长 20000 字）后，执行 `codex queue --thread <uuid> --message=<text>` 向目标会话排队发话 |
| `codex_archive` | 动作（destructive） | 校验 UUID 后执行 `codex archive <uuid>` 归档会话 |
| `codex_unarchive` | 动作 | 校验 UUID 后执行 `codex unarchive <uuid>` 恢复已归档会话 |
| `todo_add` | 动作 | 向 `$HERDR_APP_HOME/data/musey-todo/tasks.json` 添加待办（字段对齐 `mods/musey-todo/lib/todo.js`）；写前重读并保留其它任务和字段，tmp + rename 原子写入 |

约束：

- 只调用固定参数的本机 `codex` 子命令（`subprocess` 参数数组，不走 shell），不提供任意命令执行。
- 不返回密钥、token 或完整对话，也不回显 `codex` 的 stderr 原文；错误按类别返回中文提示，日志只写 stderr。
- 参数有 UUID、非空与长度上限校验；`todo_add` 遇到坏 JSON 拒绝写入，不覆盖原文件。
- 动作工具在 annotations 里标 `readOnlyHint: false`；`codex_archive` 另标 `destructiveHint: true`；是否需要确认由 Codex 的 MCP 审批设置决定。
- 返回条数与长度有上限；`todo_add` 与待办面板同时编辑时，以最后写入者为准。

## 安装

需要 Herdr.app（带 `hc`）和 `python3`；监控的本地读数用的是 macOS 的命令；有 Go 才会编译 auto-title 的二进制；
有 `terminal-notifier`（`brew install terminal-notifier`）才会建系统通知用的 `~/Applications/Herdr Notify.app`。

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
4. herdr-core 模板复制到 `~/.config/herdr-core/templates/`（`hc run <模板名>` 用）。
5. 有 Go 就把 `vendor/herdr-auto-title` 编译到 `~/.local/bin/herdr-auto-title`。
6. 在 Codex 里注册 `musey-context` statusline 提供方，并让 `tui.status_line_provider` 指向它；
   `~/.codex/config.toml` 里已经配了别的自定义 provider 时不动，原文件备份在 `musey-backups/` 下。
7. 把 `mcp/musey/` 装到 `~/.config/herdr-app/mcp/musey/`，并在 Codex 里注册 MCP `musey`。
8. 用 Homebrew 的 `terminal-notifier` 复制出 `~/Applications/Herdr Notify.app`（独立 bundle id、
   「Herdr 通知」名字和 Herdr 图标），给 macOS 系统通知用；已存在就不再重建（重签会重置通知权限）。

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
