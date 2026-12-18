#!/bin/sh
# 把 mods/musey-zh 的克隆装进 Herdr.app 的 mod 目录。
#
# 每个克隆装两个 id，都是整个目录软链：
#   musey-zh-<id>  新 id。官方 mod 目录被 app 升级重新解包时不受影响，
#                  layouts/main-zh.json 引用这些 id。
#   <id>           覆盖官方 id。app 内部按 id 打开的浮层（toast/prompt/confirm/peek）
#                  因此也是中文，其它布局（main、main-edited 等）也显示中文。
#
# 必须是「整个目录」软链：Herdr 的 mod 加载器不许 mod 的相对 import（./agents.js 之类）
# 解析到 app 目录之外，逐文件软链会被判成 "resolves outside the application directory"。
#
# 官方原目录不删除，安装脚本会把它移到 $BACKUP。
# 用法：sh mods/musey-zh/install.sh [备份目录]
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
CLONES=$(cd "$HERE" && pwd)
HOME_DIR="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
BACKUP="${1:-$HOME_DIR/mods/.official-backup}"

for dir in "$CLONES"/*/; do
  id=$(basename "$dir")
  [ "$id" = "layouts" ] && continue
  src=$(cd "$dir" && pwd)
  for target in "$HOME_DIR/mods/musey-zh-$id" "$HOME_DIR/mods/$id"; do
    if [ -L "$target" ]; then unlink "$target"; fi
    if [ -e "$target" ]; then
      mkdir -p "$BACKUP"
      [ -e "$BACKUP/$id" ] && mv "$target" "$BACKUP/$id.$(date +%s)" || mv "$target" "$BACKUP/$id"
    fi
    ln -sfn "$src" "$target"
  done
done

cp "$CLONES/layouts/main-zh.json" "$HOME_DIR/layouts/main-zh.json"
COUNT=0
for dir in "$CLONES"/*/; do [ "$(basename "$dir")" = "layouts" ] || COUNT=$((COUNT+1)); done
echo "已安装：$COUNT 个克隆，官方原目录备份在 $BACKUP"
echo "切换布局（可选，会改共享窗口）：herdr-app do layout.switch --name main-zh"
echo "合并按键段（可选）：把 $CLONES/keys.json 里的 global 段并进 $HOME_DIR/keys.json"
