# 现状

这份文件记的是**这台 Mac 上实际装了什么**（快照：2026-12-28）。仓库里的 `mods/`、`codex/`、`layouts/` 等是源文件或模板；
这里只列结果，装到哪、怎么还原看 [README](../README.md) 和 [codex/README](../codex/README.md)。

## Codex

### skills（`~/.codex/skills/`）

| skill | 来自 |
| --- | --- |
| `scope-guard` | 本仓库 `codex/skills/scope-guard/SKILL.md`（`codex/install.sh` 还原；同时在 `~/.config/pi/skills/scope-guard/SKILL.md` 装一份给 Pi） |
| `herdr-app`、`herdr-core` | 官方仓库的 SKILL.md，`sync-herdr-skills.sh` 同步；版本对得上时直接用 `vendor/herdr-skills/` 快照 |
| `ego-browser` | 软链 → `~/.local/share/ego/ego-skills`（ego-browser 自己安装）；快照在 `vendor/ego-browser-skill/` |
| `.system/` 的 7 个：`create-statusline`、`imagegen`、`match-settings-to-the-task`、`openai-docs`、`review-agent`、`skill-creator`、`skill-installer` | Codex 自带 |

`mattpocock-skills` 插件已卸载（2026-12-29，marketplace 一并移除）；快照仍在 `vendor/mattpocock-skills/`。

### plugins（`~/.codex/config.toml` 的 `[marketplaces.*]` / `[plugins.*]`）

当前没有已安装插件。

### MCP servers（`~/.codex/config.toml` 的 `[mcp_servers.*]`）

| 名字 | 来自 | 干什么 |
| --- | --- | --- |
| `musey` | 本仓库 `mcp/musey/server.py`（`install.sh` 装到 `~/.config/herdr-app/mcp/musey/`） | 3 个受控动作工具（`codex_queue` / `codex_archive` / `codex_unarchive`） |
| `musey-context` | `mods/musey-monitor/lib/codex_provider.py` | 状态栏 `tui.status_line_provider` 的 `statusline` 工具 |
| `codex_tui` | 停用（`enabled = false`，`http://127.0.0.1:9/mcp`） | 占位，没在用 |

### hooks（`~/.codex/hooks.json`）

- 13 个事件：SessionStart / SessionEnd / UserPromptSubmit / PreToolUse / PostToolUse / PreCompact / PostCompact / SubagentStart / SubagentStop / Stop / Interrupt / PreModelRequest / PostModelRequest。
- SessionStart 另带两条 firstmate 工具链的 ambient context hook：`gh-axi`、`chrome-devtools-axi`（由各自的 `setup hooks` 写入，未安装时 Codex 会等 `/hooks` 里信任）。`lavish-axi` 已卸载，对应 hook 已移除。
- 5 个脚本（`~/.codex/scripts/`）：`session-start-context.js`（开工读项目现状）、`stop-plan-guard.js`（计划没做完拦一次 Stop）、`event-bridge.js`（事件写进 `~/.config/herdr-app/data/musey-hooks/events.jsonl`）、`git-identity-guard.js`（PreToolUse 拦 `git -c user.name/user.email`、`--author`、`GIT_AUTHOR_*` 临时改 commit 身份）、`worktree-sweep.js`（SessionEnd 清已合并且干净的 `codex/*` worktree）。
- PreToolUse 还有一组 `rtk hook codex`（`rtk init --global --codex` 写入，不是本仓库脚本）：把支持的 Bash 命令改写成 `rtk <cmd>`（`permissionDecision: allow` + `updatedInput`），其余命令原样放行。
- 改动 `hooks.json` 后要在 Codex 的 `/hooks` 里重新信任（`[hooks.state]` 哈希跟本机绑定，不进仓库）。

### 其他 Codex 设置

- 模型：`deepseek-v4.1-flash-1214`，provider `bailian-cli`（本机 `config.toml` 直接写 `experimental_bearer_token`，没设 `BAILIAN_API_KEY`；仓库模板用 `env_key`）；1M 上下文，自动压缩 600000。
- statusline：`musey-context` 的 `statusline` 工具 + 7 段（model-with-reasoning / current-dir / git-branch / thread-name / run-state / task-progress / thread-id）。
- 全局规则：`~/.codex/AGENTS.md`（源 `codex/AGENTS.md.tmpl`）；模型目录：`~/.codex/bailian-models.json`（源 `codex/models/`，只留 `deepseek-v4.1-flash-1214`，`base_instructions` 精简版 7,194 字符）。
- rtk 1.3.0（Homebrew）：`rtk init --global --codex` 接入 Codex（`~/.codex/RTK.md`、`AGENTS.md` 末尾 `@/Users/csb/.codex/RTK.md`、上面的 `rtk hook codex`）；rtk 自己的配置在 `~/Library/Application Support/rtk/config.toml`（awareness `default`、tracking 90 天、recall sqlite 30 天、telemetry 关），全局过滤规则在 `~/Library/Application Support/rtk/filters.toml`。
- 共享 app-server daemon 已停（`features.daemon_auto_start = false`，Herdr 里的 Codex 用 `codex --no-daemon`）。
- 完整字段看 `codex/config.toml.tmpl`。

## Claude Code

- 版本 2.1.358（`npm i -g @anthropic-ai/claude-code --allow-scripts=@anthropic-ai/claude-code`，npm 12 默认拦 install script）；`~/.local/bin/claude` 软链到 nvm 全局（herdr-core 的 PATH 没有 nvm 的 bin）。
- 走百炼 Token Plan 的 Anthropic 端点：`~/.claude/settings.json` 的 `env`：`ANTHROPIC_BASE_URL=https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic`、`ANTHROPIC_MODEL=qwen4-max`（Haiku/Sonnet/Opus 别名与 subagent 都指到 qwen4-max）、`CLAUDE_CODE_MAX_CONTEXT_TOKENS=1000000`。由 `bl config agent --agent claude-code --region cn-beijing --api-key <key> --model qwen4-max` 写入。
- `~/.claude/skills/`：`herdr-core`、`herdr-app`（和 `~/.codex/skills/` 同一份，复制安装）。
- `~/.claude/settings.json` 里原有 SessionStart hooks（`gh-axi` 等）保留。
- 首次进每个 repo 弹 `Trust this folder?`，选 Yes 记进 `~/.claude.json` 的 `projects[<路径>].hasTrustDialogAccepted`；`hc run --bg claude` 卡在这时 `hc read` + `hc keys <t> down enter`。
- MiniMax 的 `ANTHROPIC_BASE_URL` / `MINIMAX_API_KEY` 已从 `~/.zshrc` 删掉（只留百炼）。

## Herdr

### 布局 / 主题 / 键位

| 装到 | 来自 |
| --- | --- |
| `~/.config/herdr-app/layouts/musey.json` | `layouts/musey.json` |
| `~/.config/herdr-app/themes/musey-light.json` | `themes/musey-light.json` |
| `~/.config/herdr-app/keys.json` | 根 `keys.json` + 各 mod 自带 keys（`layout:musey` 段覆盖） |

### mods（`~/.config/herdr-app/mods/`，53 个）

- 本仓库装的 29 个：8 个（`auto-title`、`musey-monitor`、`musey-hooks`、`musey-badge`、`musey-terminal-menu`、`musey-link`、`musey-notify`、`musey-files-menu`；其中 `auto-title` 沿用官方 id）+ `musey-quiet` 的 1 个（`ziheng-pinwheel-pane`）+ 20 个汉化克隆（`musey-zh-*`）。
- Herdr 官方 24 个：`agents`、`changes`、`confirm`、`files`、`help`、`machine-add`、`menu`、`new-menu`、`pane`、`peek`、`picker`、`prompt`、`sheet-pane`、`sheet-side`、`sheet-tabs`、`spaces`、`tabs`、`terminals-bar`、`terminals-pane`、`toast`、`win98`、`workspace-chrome`、`workspace-status`、`worktree`。

### 其他 Herdr 东西

- herdr-core 模板（`~/.config/herdr-core/templates/`）：codex 版 `reviewer`、`fix`、`test`、`release`，claude 版 `reviewer-claude`、`fix-claude` ← `herdr-core/templates/`（`hc run <模板名>` 用）。
- `~/.local/bin/herdr-auto-title`：`vendor/herdr-auto-title` 编译的 Go 二进制（`install.sh` 有 Go 时编）。
- 系统通知：`~/Applications/Herdr Notify.app`（`brew install terminal-notifier` 的副本，bundle id `com.musey.herdr-notify`，名字「Herdr 通知」+ Herdr 图标；由 `install.sh` 创建一次）；`musey-notify` 在 Herdr 窗口不在前台时用它发 macOS 通知，点击回 Herdr 并执行 action。
- 数据：`~/.config/herdr-app/data/`（`musey-hooks/events.jsonl`、`musey-monitor/…` 和仍在用的 mod 自己的数据目录；删掉的 mod 的旧数据已清）、`~/.config/herdr-app/shared.json`（`hooks.*`：`sessions` / `usage` / `plan` / `plans`、`musey-notify.queue`、`workspace.panels`）。
- Herdr 设置 `~/.config/herdr-app/settings.json`：外观 dark、浅色主题 `musey-light`、深色 `graphite`、字号 16、telemetry 关、`worktrees.directory` = `~/.worktrees`。
- `~/.config/herdr-app/layouts/` 里另有 Herdr 自带的 `main.json`、`terminals.json`、`win98.json`，`themes/` 里另有自带的 `atom-one-dark.json`、`win98.json`，不在仓库。
- 本机约定 `~/.config/herdr-app/AGENTS.local.md`：个人笔记，不在仓库。

## 不进仓库的

`~/.codex/auth.json`、`~/.codex/sessions/`、`history.jsonl`、`[projects.*]` 信任、`[hooks.state]` 信任哈希、`~/.codex/skills/.system/`、插件缓存，以及 `~/.codex/config.toml` 里的 `experimental_bearer_token`（模板里用 `env_key`）。

## firstmate（独立工具）

- `~/firstmate`：`https://github.com/kunchenguid/firstmate` 的 clone（MIT，仓库即产品，没有单独的可执行文件）；在 Herdr 的 tab 里进这个目录跑 `codex`，`bin/fm-session-start.sh` 会接管开局。
- 镜像：`https://github.com/musey168/firstmate`（fork，commit `edd45d8`）；全部外部资产版本见 [vendor/README.md](../vendor/README.md)。
- 工具链已全局装（npm）：`gh-axi`、`chrome-devtools-axi`、`tasks-axi`、`quota-axi`；它们的 SessionStart hooks 在 `~/.codex/hooks.json`（模板已同步）。`lavish-axi` 已卸载（firstmate 需要时会报 `PRESENTATION_UNAVAILABLE`，不影响纯文本工作）。
