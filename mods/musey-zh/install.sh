#!/bin/sh
# 把 mods/musey-zh 的克隆装进 Herdr.app 的 mod 目录。
#
# 每个克隆装两个 id：
#   musey-zh-<id>  整个目录软链到仓库。官方 mod 目录被 app 升级重新解包时不受影响，
#                  layouts/main-zh.json 引用这些 id。
#   <id>           覆盖官方 id（目录本身是真实目录，里面每个文件软链到仓库）。
#                  app 内部按 id 打开的浮层（toast/prompt/confirm/peek）因此也是中文；
#                  用真实目录 + 文件软链，是为了让 app 升级重新解包时不会写穿到仓库里。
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

  # 1. 新 id：整个目录软链
  ln -sfn "$src" "$HOME_DIR/mods/musey-zh-$id"

  # 2. 覆盖官方 id：真实目录 + 逐文件软链
  target="$HOME_DIR/mods/$id"
  if [ -L "$target" ]; then unlink "$target"; fi
  if [ -e "$target" ] && [ ! -d "$target" ]; then
    mkdir -p "$BACKUP"
    [ -e "$BACKUP/$id" ] && mv "$target" "$BACKUP/$id.$(date +%s)" || mv "$target" "$BACKUP/$id"
  fi
  if [ -d "$target" ] && [ ! -L "$target" ]; then
    mkdir -p "$BACKUP"
    [ -e "$BACKUP/$id" ] && mv "$target" "$BACKUP/$id.$(date +%s)" || mv "$target" "$BACKUP/$id"
  fi
  mkdir -p "$target"
  for file in "$src"/*; do
    name=$(basename "$file")
    [ -d "$file" ] && continue
    find "$target" -maxdepth 1 -name "$name" -delete
    ln -sfn "$file" "$target/$name"
  done
done

cp "$CLONES/layouts/main-zh.json" "$HOME_DIR/layouts/main-zh.json"
COUNT=0
for dir in "$CLONES"/*/; do [ "$(basename "$dir")" = "layouts" ] || COUNT=$((COUNT+1)); done
echo "已安装：$COUNT 个克隆，官方原目录备份在 $BACKUP"
echo "切换布局：herdr-app do layout.switch --name main-zh"
echo "合并按键段（可选）：把 $CLONES/keys.json 里的 global 段并进 $HOME_DIR/keys.json"
