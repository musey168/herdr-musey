#!/bin/sh
# 把仓库里的 Codex 配置还原到 ~/.codex（或 $CODEX_HOME）。
#
# 用法：
#   sh codex/install.sh --dry-run                   只打印将写入的文件
#   sh codex/install.sh                             备份后写入 $CODEX_HOME（默认 ~/.codex）
#   CODEX_HOME=/tmp/codex-verify sh codex/install.sh   还原到独立目录（验收用）
#
# Pi 也用同一个 scope-guard skill：装了 Pi（有 ~/.config/pi）时另写一份到 $PI_SKILLS。
set -eu

REPO=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
CODEX_HOME=${CODEX_HOME:-$HOME/.codex}
PI_SKILLS=${PI_SKILLS:-$HOME/.config/pi/skills}
# 没装 Pi 的机器不建 ~/.config/pi 目录。
INSTALL_PI=0
if [ -d "$(dirname "$PI_SKILLS")" ]; then INSTALL_PI=1; fi
DRY_RUN=0
case "${1:-}" in
	--dry-run) DRY_RUN=1 ;;
	"") ;;
	*) echo "unknown option: $1" >&2; exit 2 ;;
esac

TS=$(date +%Y%m%d-%H%M%S)
BACKUP=$CODEX_HOME/backups/codex-restore-$TS

render() {
	sed -e "s|{{CODEX_HOME}}|$CODEX_HOME|g" -e "s|{{HOME}}|$HOME|g" "$1"
}

if [ "$DRY_RUN" = 1 ]; then
	echo "dry-run: CODEX_HOME=$CODEX_HOME"
	echo "  config.toml                 <- config.toml.tmpl"
	echo "  AGENTS.md                   <- AGENTS.md.tmpl"
	echo "  hooks.json                  <- hooks.json.tmpl"
	echo "  scripts/session-start-context.js"
	echo "  scripts/stop-plan-guard.js"
	echo "  scripts/event-bridge.js"
	echo "  scripts/git-identity-guard.js"
	echo "  scripts/worktree-sweep.js"
	echo "  scripts/sync-herdr-skills.sh"
	echo "  skills/scope-guard/SKILL.md"
	if [ "$INSTALL_PI" = 1 ]; then
		echo "  pi skills/scope-guard/SKILL.md  <- skills/scope-guard/SKILL.md（${PI_SKILLS}）"
	else
		echo "  pi skills/scope-guard/SKILL.md  跳过（$(dirname "$PI_SKILLS") 不存在）"
	fi
	echo "  vendor/herdr-skills/（herdr-app / herdr-core 的 SKILL.md 快照）"
	echo "  bailian-models.json"
	echo "  （config.toml 含 [mcp_servers.musey]；先跑根目录 install.sh 安装 mcp/musey）"
	echo "备份目录（有同名文件时）：$BACKUP"
	exit 0
fi

mkdir -p "$CODEX_HOME/scripts" "$CODEX_HOME/skills/scope-guard" "$CODEX_HOME/backups"

backup() {
	[ -e "$1" ] || return 0
	rel=${1#"$CODEX_HOME"/}
	mkdir -p "$BACKUP/$(dirname "$rel")"
	cp -R "$1" "$BACKUP/$rel"
}

for f in config.toml AGENTS.md hooks.json \
	scripts/session-start-context.js scripts/stop-plan-guard.js scripts/event-bridge.js scripts/git-identity-guard.js scripts/worktree-sweep.js scripts/sync-herdr-skills.sh \
	skills/scope-guard/SKILL.md bailian-models.json; do
	backup "$CODEX_HOME/$f"
done

render "$REPO/config.toml.tmpl" > "$CODEX_HOME/config.toml"
render "$REPO/AGENTS.md.tmpl" > "$CODEX_HOME/AGENTS.md"
render "$REPO/hooks.json.tmpl" > "$CODEX_HOME/hooks.json"

cp "$REPO/hooks/session-start-context.js" "$CODEX_HOME/scripts/session-start-context.js"
cp "$REPO/hooks/stop-plan-guard.js" "$CODEX_HOME/scripts/stop-plan-guard.js"
cp "$REPO/hooks/event-bridge.js" "$CODEX_HOME/scripts/event-bridge.js"
cp "$REPO/hooks/git-identity-guard.js" "$CODEX_HOME/scripts/git-identity-guard.js"
cp "$REPO/hooks/worktree-sweep.js" "$CODEX_HOME/scripts/worktree-sweep.js"
cp "$REPO/scripts/sync-herdr-skills.sh" "$CODEX_HOME/scripts/sync-herdr-skills.sh"
cp "$REPO/skills/scope-guard/SKILL.md" "$CODEX_HOME/skills/scope-guard/SKILL.md"
if [ "$INSTALL_PI" = 1 ]; then
	pi_skill=$PI_SKILLS/scope-guard/SKILL.md
	if [ -e "$pi_skill" ]; then
		mkdir -p "$BACKUP/pi-skills/scope-guard"
		cp "$pi_skill" "$BACKUP/pi-skills/scope-guard/SKILL.md"
	fi
	mkdir -p "$PI_SKILLS/scope-guard"
	cp "$REPO/skills/scope-guard/SKILL.md" "$pi_skill"
fi
cp "$REPO/models/bailian-models.json" "$CODEX_HOME/bailian-models.json"
mkdir -p "$CODEX_HOME/vendor/herdr-skills"
cp -R "$REPO/../vendor/herdr-skills/." "$CODEX_HOME/vendor/herdr-skills/"

chmod +x "$CODEX_HOME/scripts/session-start-context.js" \
	"$CODEX_HOME/scripts/stop-plan-guard.js" \
	"$CODEX_HOME/scripts/event-bridge.js" \
	"$CODEX_HOME/scripts/git-identity-guard.js" \
	"$CODEX_HOME/scripts/worktree-sweep.js" \
	"$CODEX_HOME/scripts/sync-herdr-skills.sh"

echo "已写入 $CODEX_HOME"
if [ "$INSTALL_PI" = 1 ]; then echo "已写入 Pi skill：$PI_SKILLS/scope-guard/SKILL.md"; fi
echo "备份：$BACKUP"
echo
echo "接下来："
echo "  1. export BAILIAN_API_KEY=...（写进 ~/.zshrc）"
echo "  2. 首次 codex 启动时按提示信任 hooks"
echo "  3. codex plugin add mattpocock-skills@mattpocock"
echo "  4. sh $CODEX_HOME/scripts/sync-herdr-skills.sh"
echo "  5. 根目录 sh install.sh（安装 mcp/musey；config.toml 已注册 musey MCP）"
