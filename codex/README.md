# Codex 配置

把本机 `~/.codex` 里**可移植**的部分收进仓库：换电脑、重装系统后直接还原。

## 目录

| 仓库路径 | 还原到 | 说明 |
| --- | --- | --- |
| `config.toml.tmpl` | `~/.codex/config.toml` | 全局配置模板（含 `[mcp_servers.musey]` / `[mcp_servers.musey-context]`、`tui.status_line_provider`），`{{CODEX_HOME}}` 渲染成本机路径 |
| `AGENTS.md.tmpl` | `~/.codex/AGENTS.md` | 全局规则，`{{HOME}}` 渲染成本机 home |
| `hooks.json.tmpl` | `~/.codex/hooks.json` | 14 个事件的 hook：SessionStart / SessionEnd / UserPromptSubmit / PreToolUse / PermissionRequest / PostToolUse / PreCompact / PostCompact / SubagentStart / SubagentStop / Stop / Interrupt / PreModelRequest / PostModelRequest |
| `hooks/session-start-context.js` | `~/.codex/scripts/session-start-context.js` | 开工时读项目现状文件 |
| `hooks/stop-plan-guard.js` | `~/.codex/scripts/stop-plan-guard.js` | 计划没做完时拦一次 Stop |
| `hooks/event-bridge.js` | `~/.codex/scripts/event-bridge.js` | 把 hook 事件裁剪后追加到 `~/.config/herdr-app/data/musey-hooks/events.jsonl`（超过 1 MiB 轮转）；`PermissionRequest` 还会等审批收件箱的决定（`data/musey-approvals/`，最长 120 秒） |
| `hooks/git-identity-guard.js` | `~/.codex/scripts/git-identity-guard.js` | PreToolUse 守卫：拦 `git -c user.name/user.email`、`--author`、`GIT_AUTHOR_*` 这类临时改 commit 身份的命令（deny） |
| `hooks/worktree-sweep.js` | `~/.codex/scripts/worktree-sweep.js` | SessionEnd hook：清理已合并且干净的 `codex/*` worktree（不加 `--force`） |
| `scripts/sync-herdr-skills.sh` | `~/.codex/scripts/sync-herdr-skills.sh` | 从 herdr-core / herdr-app 官方仓库同步 SKILL.md |
| `skills/scope-guard/SKILL.md` | `~/.codex/skills/scope-guard/SKILL.md`；装了 Pi（`~/.config/pi` 存在）时另写一份到 `~/.config/pi/skills/scope-guard/SKILL.md` | 边界守卫 skill |
| `models/bailian-models.json` | `~/.codex/bailian-models.json` | 百炼模型目录（含各模型 base_instructions 与压缩阈值） |
| `../vendor/herdr-skills/` | `~/.codex/vendor/herdr-skills/` | `herdr-app` / `herdr-core` 的 `SKILL.md` 本地快照，`sync-herdr-skills.sh` 版本对得上时优先用它 |

没有收进来的：`auth.json`、`sessions/`、`history.jsonl`、`*.sqlite*`、插件缓存、`[projects.*]` 信任记录、`[hooks.state]` 信任哈希、`~/.codex/skills/.system/`（Codex 自带）。
`ego-browser` 由 Ego lite 自己安装，`vendor/ego-browser-skill/` 里另存了一份快照（见 `vendor/README.md`）。

## 还原

```sh
sh codex/install.sh --dry-run   # 先看会写哪些文件
sh codex/install.sh
```

脚本先把现有的同名文件备份到 `~/.codex/backups/codex-restore-<时间戳>/`，再写入。

装完还要做：

1. `export BAILIAN_API_KEY=...`（写进 `~/.zshrc`）。配置用 `env_key`，密钥不入库；`experimental_bearer_token` 是 Codex 不推荐的写法。
2. 首次启动 `codex` 时按提示信任 hooks —— `[hooks.state]` 的哈希跟本机路径绑定，不入库。
3. 装 mattpocock 插件：`codex plugin add mattpocock-skills@mattpocock`（marketplace 来源已在 config 里）。
4. herdr 两个 skill：`sh ~/.codex/scripts/sync-herdr-skills.sh`（版本和 `vendor/herdr-skills/VERSIONS` 对得上就直接用本地快照，不然回退 GitHub）。
5. 装了 ego-browser 的话建软链：`ln -s ~/.local/share/ego/ego-skills ~/.codex/skills/ego-browser`。

`hooks.json` 里 `PermissionRequest` 是同步 hook（要等审批结果，timeout 150 秒），其余都是 `async`；
审批收件箱在 `mods/musey-approvals`，当前 Codex 是 YOLO（`approval_policy = never`）时不会触发。

## 脱敏规则

进这个目录前过一遍：

- 密钥一律走 `env_key` 或环境变量，配置里不出现 `sk-`、bearer token。
- 本机绝对路径写成 `{{HOME}}` 或 `{{CODEX_HOME}}`，由 `install.sh` 渲染。
- 本机状态（`[projects.*]`、`[hooks.state]`、session 历史、sqlite、auth）一律不放。

> 本机 `~/.codex/config.toml` 目前直接写的是 `experimental_bearer_token`（没设 `BAILIAN_API_KEY` 环境变量），
> 仓库模板用 `env_key`。单跑 `codex/install.sh` 会把它改成 `env_key`，还原前要先 `export BAILIAN_API_KEY`。
