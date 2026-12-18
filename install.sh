#!/bin/sh
# 一键安装：所有 musey mod + musey 布局 + 键位 + 两个 Go 组件。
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
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP_DIR=$HOME_DIR/musey-backups

mkdir -p "$HOME_DIR/mods" "$HOME_DIR/layouts" "$BACKUP_DIR"

# repo 里的 mod 目录名 -> 装进 app home 时的 id。
# usage-limits / hostlight / auto-title / automations 用上游 id：这几个 mod 的代码里
# 写死了自己的目录（图标路径、额度 helper 脚本、Go 侧 modName），改 id 会直接失效。
# 它们都不是 Herdr 官方 mod，不占用官方 id。
install_mod() {
	src=$1
	id=$2
	target=$HOME_DIR/mods/$id
	if [ -e "$target" ] || [ -L "$target" ]; then
		backup=$BACKUP_DIR/$id.bak-$STAMP
		mv "$target" "$backup"
		echo "install: 备份旧的 $id -> $backup"
	fi
	cp -R "$src" "$target"
	echo "install: mod $id"
}

install_mod "$REPO/mods/musey-usage" usage-limits
install_mod "$REPO/mods/musey-hosts" hostlight
install_mod "$REPO/mods/musey-auto-title" auto-title
install_mod "$REPO/mods/musey-automations" automations

# musey-routing：quiet 标签栏的副本 + 「路由」按钮（id 与代码里的 mods/musey-routing/* 一致）。
# 只装 mod 需要的文件：*.js / *.svg / mod.json；仓库里的 install.sh 与 test/ 不进 app home。
routing_target=$HOME_DIR/mods/musey-routing
if [ -e "$routing_target" ] || [ -L "$routing_target" ]; then
	backup=$BACKUP_DIR/musey-routing.bak-$STAMP
	mv "$routing_target" "$backup"
	echo "install: 备份旧的 musey-routing -> $backup"
fi
mkdir -p "$routing_target"
cp "$REPO"/mods/musey-routing/*.js "$routing_target/"
cp "$REPO"/mods/musey-routing/*.svg "$routing_target/"
cp "$REPO/mods/musey-routing/mod.json" "$routing_target/"
echo "install: mod musey-routing"

for dir in "$REPO"/mods/musey-quiet/*/; do
	[ -f "$dir/mod.json" ] || continue
	install_mod "${dir%/}" "$(basename "${dir%/}")"
done

for dir in "$REPO"/mods/musey-zh/*/; do
	[ -f "$dir/mod.json" ] || continue
	install_mod "${dir%/}" "musey-zh-$(basename "${dir%/}")"
done

# 布局
layout=$HOME_DIR/layouts/musey.json
if [ -e "$layout" ]; then
	cp "$layout" "$BACKUP_DIR/musey.json.bak-$STAMP"
	echo "install: 备份旧布局 -> $BACKUP_DIR/musey.json.bak-$STAMP"
fi
cp "$REPO/layouts/musey.json" "$layout"
echo "install: 布局 ${layout}（脚本不切布局）"

# 键位：仓库根 keys.json 的段 + 各 mod 自带的 keys.json 段，合并进 app home。
if [ -f "$HOME_DIR/keys.json" ]; then
	cp "$HOME_DIR/keys.json" "$HOME_DIR/keys.json.bak-$STAMP"
	echo "install: 备份键位 -> $HOME_DIR/keys.json.bak-$STAMP"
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

sources = [os.path.join(repo, "keys.json")]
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

# 两个 Go 组件：现编到 ~/.local/bin，二进制不入库。
if command -v go >/dev/null 2>&1; then
	mkdir -p "$BIN_DIR"
	( cd "$REPO/vendor/herdr-auto-title" && go build -o "$BIN_DIR/herdr-auto-title" ./cmd/herdr-auto-title )
	echo "install: $BIN_DIR/herdr-auto-title"
	( cd "$REPO/vendor/herdr-automations" && go build -o "$BIN_DIR/herdr-automations" . )
	echo "install: $BIN_DIR/herdr-automations"
	GO_STATUS=0
else
	echo "install: 没找到 go，跳过两个 Go 组件（brew install go 后重跑）" >&2
	GO_STATUS=1
fi

echo
echo "装好了。下一步："
echo "  1. 重启 Herdr.app（mod 与布局要重新加载）"
echo "  2. 在布局列表里切到 musey（脚本不替你切）"
echo "  3. 验收：herdr-app check $HOME_DIR/mods/hostlight"
echo "  4. 可选：定时任务常驻 -> herdr-automations service install"
echo "  5. 可选：自动标题开机自启 -> herdr-auto-title desktop install"

exit $GO_STATUS
