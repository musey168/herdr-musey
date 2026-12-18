# 安装 mod 用 cp -R 复制，不用软链

## 背景

Herdr.app 的 mod 加载器要求 mod 内部的相对 import 必须解析到 **app home 之内**。
把仓库目录软链进 `~/.config/herdr-app/mods/<id>` 时，加载器解析到软链的真实路径
（仓库在 `~/Desktop/...`，在 app home 之外），于是报：

```
module './agents.js' resolves outside the application directory
```

整个 mod 加载失败，界面出现红色错误、侧栏空白。

## 决定

`install.sh` 用 `cp -R` 把每个 mod **复制**进 `~/.config/herdr-app/mods/<id>`：

- 目标已存在就整体备份到 `~/.config/herdr-app/musey-backups/<id>.bak-<时间戳>`，再覆盖。
- 改完 mod 要重启 Herdr.app 才生效。
- 验收一律用独立 home（`HERDR_APP_HOME=/tmp/...`）跑，不动正在用的窗口。

## 后果

- 仓库里的改动不会立刻反映到已安装的 mod，要重跑 install.sh。
- 换来的是 mod 一定能被加载，不会出现「一升级就白屏」。
