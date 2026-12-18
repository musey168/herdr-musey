#!/bin/sh
# 把 mods/musey-zh 的汉化克隆装进 Herdr.app 的 mod 目录。
#
# 规则（captain 指令 + 实测）：
#   1. 不占用官方 mod 的 id：官方 mods/<id>/ 一个字节都不动。
#   2. 汉化克隆一律用独立 id musey-zh-<官方 id>，由 layouts/main-zh.json 接管。
#   3. 必须用 cp -R 复制进 app home，不能软链到仓库目录：
#      Herdr 的 mod 加载器不接受解析到 app home 之外的模块，
#      软链过去会报 module './agents.js' resolves outside the application directory，整个 mod 加载失败。
#   4. 装完要重启 Herdr.app 才生效。
#   5. 本脚本不切布局、不改全局 keys.json、不改官方 mod。
#
# 用法：sh mods/musey-zh/install.sh [目标 HERDR_APP_HOME]
#   默认装到 ~/.config/herdr-app；验证时用独立 home，例如：
#   HERDR_APP_HOME=/tmp/herdr-verify-zh sh mods/musey-zh/install.sh
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
CLONES=$(cd "$HERE" && pwd)
HOME_DIR="${1:-${HERDR_APP_HOME:-$HOME/.config/herdr-app}}"

mkdir -p "$HOME_DIR/mods" "$HOME_DIR/layouts"
COUNT=0
for dir in "$CLONES"/*/; do
  id=$(basename "$dir")
  [ "$id" = "layouts" ] && continue
  src=$(cd "$dir" && pwd)
  target="$HOME_DIR/mods/musey-zh-$id"
  if [ -L "$target" ]; then unlink "$target"; fi
  if [ -d "$target" ]; then find "$target" -mindepth 1 -delete; rmdir "$target"; fi
  cp -R "$src" "$target"
  COUNT=$((COUNT+1))
done

cp "$CLONES/layouts/main-zh.json" "$HOME_DIR/layouts/main-zh.json"
echo "已安装：$COUNT 个克隆到 $HOME_DIR/mods/musey-zh-*（官方 mod 未动）"
echo "布局文件：$HOME_DIR/layouts/main-zh.json（脚本不切布局）"
echo "下一步：重启 Herdr.app；要用中文界面就切到 main-zh 布局"
