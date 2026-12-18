# 汉化官方 mod：克隆 + 独立 id，不改官方本体

## 背景

Herdr.app 的界面文案在两类地方：

1. **官方 mod（JS）** —— 落在 `~/.config/herdr-app/mods/<id>/`，随 app 启动从二进制解包重解压。
2. **编译进 Rust 的 chrome** —— 窗口按钮、应用级菜单、确认框文案，嵌在签名的二进制里。

要让界面中文化，只有第 1 类能做。

## 决定

- 把要汉化的官方 mod **克隆**进 `mods/musey-zh/<官方 id>/`，汉化后用**独立 id** `musey-zh-<官方 id>` 装进 app home，由布局接管对应槽位。
- **一个字节都不改官方 mod 目录**，也不占用官方 id。
- Rust chrome 无法汉化（app 是 Developer ID 签名且带 hardened runtime，改二进制会破签名），接受英文。

## 原因

- 官方 mod 每次 app 升级都会被重解压，原地修改必然被冲掉；克隆 + 独立 id 不受影响。
- 占用官方 id 或改官方目录，会让 app 升级后行为突变（同一个 id 突然换了内容），且无法回退。
- 独立 id + 布局接管是社区里 space-folders / quiet-focus 已验证过的接管方式（见 ADR-0003）。

## 后果

- 仓库里多一份官方 mod 的副本（`mods/musey-zh/`，约 7000 行 JS），升级 app 后需要按 `SOURCE.md` 记录的官方版本做一次 rebase。
- 布局里同一槽位只能指向一个 mod：要么汉化克隆，要么别的克隆，不能并存。
