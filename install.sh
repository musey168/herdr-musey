#!/bin/sh
# 一键安装：所有 musey mod + musey 布局 + 键位 + 主题 + auto-title Go 组件。
#
# 用法：
#   sh install.sh                       装到 ~/.config/herdr-app
#   HERDR_APP_HOME=/tmp/herdr-verify sh install.sh   装到独立 home（验收用）
#
# 规则：
#   1. 用 cp -R 复制，不用软链：Herdr 的 mod 加载器不接受解析到 app home 之外的模块，
#      软链到仓库目录会报 module '...' resolves outside the application directory，整个 mod 加载失败。
#   2. 只装第三方 mod，一个字节都不动 Herdr 官方 mod（sheet-side / files / changes ...）。
#   3. 目标目录已存在就先备份到 <home>/musey-backups/<id>.bak-<时间戳>（不放进 mods/，
#      否则备份目录会被当成另一个 mod 加载，界面上出现重复面板）。
#   4. 本脚本不切布局、不重启 Herdr.app；装完自己切。
set -eu

REPO=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
HOME_DIR=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
BIN_DIR=${HERDR_BIN_DIR:-$HOME/.local/bin}
BACKUP_DIR=$HOME_DIR/musey-backups

mkdir -p "$HOME_DIR/mods" "$HOME_DIR/layouts" "$BACKUP_DIR"

# repo 里的 mod 目录名 -> 装进 app home 时的 id。
# auto-title 用上游 id：代码写死了自己的目录，改 id 会直接失效。
# musey-monitor / herdr-scheduler 同样不与 Herdr 官方 mod 冲突。
clear_path() {
	[ -e "$1" ] || [ -L "$1" ] || return 0
	if [ -d "$1" ] && [ ! -L "$1" ]; then
		find "$1" -mindepth 1 -delete
		rmdir "$1"
	else
		find "$1" -delete
	fi
}

install_mod() {
	src=$1
	id=$2
	target=$HOME_DIR/mods/$id
	if [ -e "$target" ] || [ -L "$target" ]; then
		backup=$BACKUP_DIR/$id.bak
		clear_path "$backup"
		mv "$target" "$backup"
		echo "install: 备份旧的 $id -> $backup"
	fi
	cp -R "$src" "$target"
	echo "install: mod $id"
}

install_mod "$REPO/mods/musey-auto-title" auto-title
install_mod "$REPO/mods/musey-monitor" musey-monitor
install_mod "$REPO/mods/musey-codex" musey-codex
install_mod "$REPO/mods/herdr-scheduler" herdr-scheduler
install_mod "$REPO/mods/musey-todo" musey-todo
install_mod "$REPO/mods/musey-approvals" musey-approvals
install_mod "$REPO/mods/musey-issues" musey-issues
install_mod "$REPO/mods/musey-timeline" musey-timeline
install_mod "$REPO/mods/musey-archive" musey-archive
install_mod "$REPO/mods/musey-hooks" musey-hooks
install_mod "$REPO/mods/musey-quick" musey-quick
install_mod "$REPO/mods/musey-badge" musey-badge
install_mod "$REPO/mods/musey-terminal-menu" musey-terminal-menu
install_mod "$REPO/mods/musey-codex-send" musey-codex-send
install_mod "$REPO/mods/musey-link" musey-link
install_mod "$REPO/mods/musey-notify" musey-notify
install_mod "$REPO/mods/musey-files-menu" musey-files-menu

for dir in "$REPO"/mods/musey-quiet/*/; do
	[ -f "$dir/mod.json" ] || continue
	install_mod "${dir%/}" "$(basename "${dir%/}")"
done

for dir in "$REPO"/mods/musey-zh/*/; do
	[ -f "$dir/mod.json" ] || continue
	install_mod "${dir%/}" "musey-zh-$(basename "${dir%/}")"
done

# MCP server：装到 app home 的 mcp/musey/，供 Codex 通过 stdio 调用。
mcp_target=$HOME_DIR/mcp/musey
if [ -e "$mcp_target" ] || [ -L "$mcp_target" ]; then
	clear_path "$BACKUP_DIR/mcp-musey.bak"
	mv "$mcp_target" "$BACKUP_DIR/mcp-musey.bak"
	echo "install: 备份旧的 mcp/musey -> $BACKUP_DIR/mcp-musey.bak"
fi
mkdir -p "$HOME_DIR/mcp"
cp -R "$REPO/mcp/musey" "$mcp_target"
echo "install: mcp/musey"

# 布局
layout=$HOME_DIR/layouts/musey.json
if [ -e "$layout" ]; then
	clear_path "$BACKUP_DIR/musey.json.bak"
	cp "$layout" "$BACKUP_DIR/musey.json.bak"
	echo "install: 备份旧布局 -> $BACKUP_DIR/musey.json.bak"
fi
cp "$REPO/layouts/musey.json" "$layout"
echo "install: 布局 ${layout}（脚本不切布局）"

# 键位：仓库根 keys.json 的段 + 各 mod 自带的 keys.json 段，合并进 app home。
if [ -f "$HOME_DIR/keys.json" ]; then
	clear_path "$HOME_DIR/keys.json.bak"
	cp "$HOME_DIR/keys.json" "$HOME_DIR/keys.json.bak"
	echo "install: 备份键位 -> $HOME_DIR/keys.json.bak"
fi
HERDR_APP_HOME_DIR=$HOME_DIR python3 - "$REPO" "$HOME_DIR/keys.json" <<'PY'
import json, os, sys, glob

repo, out = sys.argv[1], sys.argv[2]
cur = {}
if os.path.exists(out):
    with open(out) as f:
        try:
            cur = json.load(f)
        except ValueError:
            cur = {}

sources = [os.path.join(repo, "keys.json"), os.path.join(repo, "mods", "keys.json")]
sources += sorted(glob.glob(os.path.join(repo, "mods", "*", "keys.json")))
sources += sorted(glob.glob(os.path.join(repo, "mods", "musey-quiet", "*", "keys.json")))
sources += sorted(glob.glob(os.path.join(repo, "mods", "musey-zh", "*", "keys.json")))

added, kept = [], []
for src in sources:
    if not os.path.exists(src):
        continue
    with open(src) as f:
        data = json.load(f)
    for section, keys in data.items():
        # 仓库自带的段（layout:musey）直接覆盖；别人的 global 段只补缺的。
        own = section.startswith("layout:")
        target = cur.setdefault(section, {})
        for k, v in keys.items():
            if own or k not in target:
                if not own and k in target and target[k] != v:
                    kept.append(f"{section}.{k}（已有 {target[k]}，保留）")
                    continue
                if k in target and target[k] != v:
                    added.append(f"{section}.{k} -> {v}")
                target[k] = v
            else:
                kept.append(f"{section}.{k}（已有 {target[k]}，保留）")

with open(out, "w") as f:
    json.dump(cur, f, ensure_ascii=False, indent=2, sort_keys=True)
    f.write("\n")

for line in added:
    print(f"install: 键位 {line}")
for line in kept:
    print(f"install: 键位 {line}")
PY
echo "install: 键位 $HOME_DIR/keys.json"

# 浅色主题：设置 → 外观 选 Light 时用
mkdir -p "$HOME_DIR/themes"
if [ -f "$HOME_DIR/themes/musey-light.json" ]; then
	clear_path "$BACKUP_DIR/musey-light.json.bak"
	cp "$HOME_DIR/themes/musey-light.json" "$BACKUP_DIR/musey-light.json.bak"
fi
cp "$REPO/themes/musey-light.json" "$HOME_DIR/themes/musey-light.json"
echo "install: 主题 musey-light"

# macOS 系统通知：terminal-notifier 的自定义副本（~/Applications/Herdr Notify.app）。
# 通知显示成「Herdr 通知」+ Herdr 图标，并用自己的 bundle id 单独申请系统通知权限；
# musey-notify 在 Herdr 窗口不在前台时用它在通知中心发提醒。
# 只建一次：改包内容后重签会重置 macOS 的通知权限。
if [ -z "${HERDR_APP_HOME:-}" ] && [ "$(uname -s)" = "Darwin" ]; then
	notify_app="$HOME/Applications/Herdr Notify.app"
	if [ -d "$notify_app" ]; then
		echo "install: 系统通知 Herdr Notify.app 已存在，保留"
	else
		notify_src=
		if command -v brew >/dev/null 2>&1; then
			prefix=$(brew --prefix terminal-notifier 2>/dev/null || true)
			if [ -n "$prefix" ] && [ -d "$prefix/terminal-notifier.app" ]; then
				notify_src=$prefix/terminal-notifier.app
			fi
		fi
		if [ -z "$notify_src" ] && [ -d /opt/homebrew/opt/terminal-notifier/terminal-notifier.app ]; then
			notify_src=/opt/homebrew/opt/terminal-notifier/terminal-notifier.app
		fi
		if [ -z "$notify_src" ]; then
			echo "install: 没找到 terminal-notifier，跳过系统通知（brew install terminal-notifier 后重跑）；没有它时 musey-notify 会退回 osascript，通知显示为「脚本编辑器」" >&2
		else
			mkdir -p "$HOME/Applications"
			cp -R "$notify_src" "$notify_app"
			plist=$notify_app/Contents/Info.plist
			/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.musey.herdr-notify" "$plist"
			/usr/libexec/PlistBuddy -c "Set :CFBundleName Herdr 通知" "$plist"
			/usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string Herdr 通知" "$plist" 2>/dev/null ||
				/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName Herdr 通知" "$plist"
			if [ -f /Applications/Herdr.app/Contents/Resources/Herdr.icns ]; then
				cp /Applications/Herdr.app/Contents/Resources/Herdr.icns "$notify_app/Contents/Resources/Herdr.icns"
				/usr/libexec/PlistBuddy -c "Set :CFBundleIconFile Herdr" "$plist"
			fi
			if ! codesign --force --deep --sign - "$notify_app" >/dev/null 2>&1; then
				echo "install: Herdr Notify.app 重新签名失败，系统通知可能不可用" >&2
			fi
			# macOS 26 起要先让 LaunchServices 认这个 app 包，通知授权才会成功
			open -g "$notify_app" 2>/dev/null || true
			echo "install: 系统通知 $notify_app（第一次发通知时 macOS 会问是否允许）"
		fi
	fi
fi

# herdr-core 模板：~/.config/herdr-core/templates/*.md（hc run <模板名> 用）。
# 独立 HERDR_APP_HOME 验收不碰本机 ~/.config/herdr-core。
if [ -z "${HERDR_APP_HOME:-}" ] && [ -d "$REPO/herdr-core/templates" ]; then
	mkdir -p "$HOME/.config/herdr-core/templates"
	for f in "$REPO"/herdr-core/templates/*.md; do
		[ -f "$f" ] || continue
		cp "$f" "$HOME/.config/herdr-core/templates/$(basename "$f")"
	done
	echo "install: herdr-core 模板 -> $HOME/.config/herdr-core/templates"
fi

# Codex：注册 musey 只读 MCP 和 musey-monitor 的官方 statusline 提供方。
# 独立 HERDR_APP_HOME 验收不触碰本机 ~/.codex。
if [ -z "${HERDR_APP_HOME:-}" ] && command -v codex >/dev/null 2>&1; then
	CODEX_HOME_DIR=${CODEX_HOME:-$HOME/.codex}
	CODEX_CONFIG=$CODEX_HOME_DIR/config.toml
	if [ ! -f "$CODEX_CONFIG" ]; then
		echo "install: 没有 $CODEX_CONFIG，跳过 Codex 配置"
	else
		PYTHON_BIN=$(command -v python3)
		clear_path "$BACKUP_DIR/codex-config.toml.bak"
		cp "$CODEX_CONFIG" "$BACKUP_DIR/codex-config.toml.bak"
		echo "install: 备份 Codex 配置 -> $BACKUP_DIR/codex-config.toml.bak"

		if CODEX_HOME="$CODEX_HOME_DIR" codex mcp get musey >/dev/null 2>&1; then
			CODEX_HOME="$CODEX_HOME_DIR" codex mcp remove musey >/dev/null
		fi
		if CODEX_HOME="$CODEX_HOME_DIR" codex mcp add musey -- \
			"$PYTHON_BIN" -u "$HOME_DIR/mcp/musey/server.py" >/dev/null; then
			echo "install: Codex MCP musey"
		else
			echo "install: 注册 Codex MCP musey 失败，原配置已备份" >&2
		fi

		if ! CODEX_HOME="$CODEX_HOME_DIR" codex features list 2>/dev/null | grep -q 'tui_extensions_statusline'; then
			echo "install: 当前 Codex 不支持自定义 statusline，跳过 Codex 上下文（升级 Codex 后重跑）" >&2
		else
			if CODEX_HOME="$CODEX_HOME_DIR" codex mcp get musey-context >/dev/null 2>&1; then
				CODEX_HOME="$CODEX_HOME_DIR" codex mcp remove musey-context >/dev/null
			fi
			if CODEX_HOME="$CODEX_HOME_DIR" codex mcp add musey-context -- \
				"$PYTHON_BIN" -u "$HOME_DIR/mods/musey-monitor/lib/codex_provider.py" >/dev/null; then
				if status=$(python3 "$REPO/mods/musey-monitor/lib/install_statusline.py" "$CODEX_CONFIG"); then
					echo "install: Codex statusline $status"
				else
					code=$?
					if [ "$code" -eq 4 ]; then
						echo "install: 已有其他 Codex statusline provider，保留不动；之后可在 /statusline 手动选 Musey 上下文"
					else
						echo "install: Codex statusline 配置失败，原配置已备份" >&2
					fi
				fi
			else
				echo "install: 注册 Codex statusline 提供方失败，原配置已备份" >&2
			fi
			echo "install: 现有 Codex 会话继续用日志兜底；新开的会话使用官方实时快照"
		fi
	fi
fi

# auto-title：现编到 ~/.local/bin，二进制不入库。
if command -v go >/dev/null 2>&1; then
	mkdir -p "$BIN_DIR"
	( cd "$REPO/vendor/herdr-auto-title" && go build -o "$BIN_DIR/herdr-auto-title" ./cmd/herdr-auto-title )
	echo "install: $BIN_DIR/herdr-auto-title"
	GO_STATUS=0
else
	echo "install: 没找到 go，跳过 auto-title（brew install go 后重跑）" >&2
	GO_STATUS=1
fi

echo
echo "装好了。下一步："
echo "  1. 重启 Herdr.app（mod 与布局要重新加载）"
echo "  2. 在布局列表里切到 musey（脚本不替你切）"
echo "  3. 验收：herdr-app check $HOME_DIR/mods/musey-monitor"
echo "  4. 验收：herdr-app check $HOME_DIR/mods/herdr-scheduler"
echo "  5. 可选：自动标题开机自启 -> herdr-auto-title desktop install"
echo "  6. 可选：系统设置 → 通知 → Herdr 通知，确认允许通知（第一次发通知时也会弹授权）"

exit $GO_STATUS
