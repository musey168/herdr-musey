#!/bin/sh
# 把 musey-routing 装进 Herdr.app 的 mod 目录。
#
# 规则（captain 指令 + 实测）：
#   1. 不占用官方 mod 的 id：官方 mods/<id>/ 一个字节都不动，本 mod 用独立 id musey-routing。
#   2. 必须用 cp -R 复制进 app home，不能软链到仓库目录：
#      Herdr 的 mod 加载器不接受解析到 app home 之外的模块，软链过去会报
#      module './xxx.js' resolves outside the application directory，整个 mod 加载失败。
#   3. 装完要重启 Herdr.app 才生效。
#   4. 本脚本不切布局、不改全局 keys.json。
#
# 用法：sh mods/musey-routing/install.sh [目标 HERDR_APP_HOME]
#   默认装到 ~/.config/herdr-app；验证时用独立 home，例如：
#   HERDR_APP_HOME=/tmp/herdr-verify-routing sh mods/musey-routing/install.sh
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
HOME_DIR="${1:-${HERDR_APP_HOME:-$HOME/.config/herdr-app}}"
TARGET="$HOME_DIR/mods/musey-routing"

mkdir -p "$HOME_DIR/mods"
if [ -L "$TARGET" ]; then unlink "$TARGET"; fi
if [ -d "$TARGET" ]; then find "$TARGET" -mindepth 1 -delete; rmdir "$TARGET"; fi
cp -R "$HERE" "$TARGET"

echo "已安装：$TARGET"
echo "下一步：重启 Herdr.app；布局里把标签栏那格的 mod 换成 musey-routing"
