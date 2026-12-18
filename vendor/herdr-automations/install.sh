#!/bin/sh
# 现编 herdr-automations 二进制，并把面板与 CLI 装到本机。
#
# 用法：sh vendor/herdr-automations/install.sh
# 依赖：Go（brew install go）
#
# 产物：
#   ~/.local/bin/herdr-automations            编译出的 CLI（面板按 PATH 找它）
#   ~/.config/herdr-app/mods/automations      软链到 <仓库根>/mods/musey-automations
#
# 仓库根的取法：环境变量 HERDR_MUSEY_REPO 优先，其次 /Users/csb/Desktop/herdr-musey
#（主仓库，合并后长期存在），最后回落到脚本所在仓库根。
set -eu

SRC=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

REPO=${HERDR_MUSEY_REPO:-}
if [ -z "$REPO" ]; then
	for cand in /Users/csb/Desktop/herdr-musey "$SRC/../.."; do
		if [ -d "$cand/vendor/herdr-automations" ]; then REPO=$cand; break; fi
	done
fi
REPO=$(CDPATH= cd -- "$REPO" && pwd)

if ! command -v go >/dev/null 2>&1; then
	echo "install: 找不到 go，先装 Go（https://go.dev/dl/）再重跑。" >&2
	exit 1
fi

echo "install: 编译 $REPO/vendor/herdr-automations"
( cd "$REPO/vendor/herdr-automations" && go build -o bin/herdr-automations . )

BIN="$REPO/vendor/herdr-automations/bin/herdr-automations"
LINK_BIN="${HOME}/.local/bin"
mkdir -p "$LINK_BIN"
# 复制而不是软链：worktree 会被回收，软链会指向不存在的文件
cp -f "$BIN" "$LINK_BIN/.herdr-automations.tmp"
chmod +x "$LINK_BIN/.herdr-automations.tmp"
mv -f "$LINK_BIN/.herdr-automations.tmp" "$LINK_BIN/herdr-automations"
echo "install: $LINK_BIN/herdr-automations <- $BIN"

MODS="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods"
mkdir -p "$MODS"
ln -sfn "$REPO/mods/musey-automations" "$MODS/automations"
echo "install: $MODS/automations -> $REPO/mods/musey-automations"

"$LINK_BIN/herdr-automations" version
