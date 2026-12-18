#!/bin/sh
# Build the Go binary from the source vendored in this repository and install
# it as the Auto Title service. Upstream downloads a release here; we build
# the same source instead, so no binary is kept in git.
# Own the whole install even after the popup closes; report through $2/status.

set -u

version=$1
dir=$2

# report code [reason] writes the status the popup waits for. The build goes
# first: the popup may have closed, and one still open removes $dir on status.
report() {
	rm -f "$dir/herdr-auto-title"
	printf '%s\n' "$@" >"$dir/status"
	# hc kill on our own tab sends a HUP, which must not overwrite this status.
	reported=$1
	trap 'exit "$reported"' HUP INT TERM
}

close() {
	hc kill "${HC_TERMINAL_ID:-}" >/dev/null 2>&1
	exit "$1"
}

fail() {
	report 1 "$1"
	printf '\n%s\n按回车关闭。\n' "$1"
	read -r _
	close 1
}

# A closed tab or Ctrl+C still answers the mod, which would otherwise wait.
trap 'report 1 "安装被中断。"; exit 1' HUP INT TERM

# src is the vendored Go source: $HERDR_AUTO_TITLE_SRC when it is set, else the
# vendor folder above this mod in the repository. The search follows the real
# path, so a symlinked mod still finds the source it came with.
src=${HERDR_AUTO_TITLE_SRC:-}
if [ -z "$src" ]; then
	up=$(cd "$(dirname "$0")" && pwd -P)
	while [ "$up" != "/" ]; do
		if [ -f "$up/vendor/herdr-auto-title/go.mod" ]; then
			src=$up/vendor/herdr-auto-title
			break
		fi
		up=$(dirname "$up")
	done
fi

if [ -z "$src" ] || [ ! -f "$src/go.mod" ]; then
	fail "找不到 Go 源码 vendor/herdr-auto-title。"
fi

if ! command -v go >/dev/null 2>&1; then
	fail "PATH 里没有 Go 工具链。"
fi

echo "用仓库里的 Go 源码构建 Auto Title（替代 release $version 的下载）"

if ! (cd "$src" && go build -o "$dir/herdr-auto-title" ./cmd/herdr-auto-title); then
	fail "go build 失败。"
fi

chmod 755 "$dir/herdr-auto-title"

if ! "$dir/herdr-auto-title" desktop install; then
	fail "desktop install 失败。"
fi

report 0
close 0
