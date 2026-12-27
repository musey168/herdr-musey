# 来源：herdr-quiet-focus 的 pinwheel 风车套件

- **上游仓库**：https://github.com/Ally1212/herdr-quiet-focus
- **上游 commit**：`2ac62a08d6dcd8ae5fbf7a280071f50e15b2d46f`（2026-11-24）
- **许可**：Apache-2.0（见本目录 `LICENSE`）
- **抄取路径**：上游 `pinwheel/mods/`（本仓库只用 `ziheng-pinwheel-pane`）
- **作者**：ziheng（上游 pinwheel 套件作者）

## 只抄了 pinwheel/，没抄上游根目录的 mods/

上游仓库根目录的 `mods/`（`agents-quiet`、`pane-quiet`、`spaces-quiet`、
`tabs-quiet`、`workspace-chrome-quiet`）**没有许可证文件**，因此一行未抄。本目录只包含
上游 `pinwheel/mods/` 下的内容，该目录自带 Apache-2.0 `LICENSE` 与 `NOTICE`（`NOTICE`
声明其修改自 https://github.com/herdrdev/herdr-app ，同为 Apache-2.0）。

上游 `pinwheel/layouts/ziheng-pinwheel.json`（布局）**也不在本目录**：布局统一归
musey-layout 任务，本套件只用 mod。

## 每个 mod 对应的官方 mod 与版本（rebase 用）

`mod.json` 里的 `cloned_from` 是原样保留的上游记录：

| 本目录 mod | 克隆自官方 mod | 克隆时的官方版本 | 备注 |
| --- | --- | --- | --- |
| `ziheng-pinwheel-pane` | `pane` | 0.1.13 | 面板头，`musey` 布局的窗格标题 |

上游 `pinwheel/mods/` 里的 `ziheng-pinwheel-chrome`、`ziheng-pinwheel-spaces`、
`ziheng-pinwheel-tabs`、`ziheng-pinwheel-tasks` 当前布局没有引用，已从本仓库移除；
`ziheng-pinwheel-toast`（克隆自官方 `toast` 0.1.15）也已移除：`musey` 布局的 `toast`
槽位改由 `mods/musey-notify` 接管（右上角队列 + macOS 系统通知）。

**本机官方 mod 版本是 0.1.21，克隆落后 8 个版本（0.1.13 → 0.1.21）。**
以后 rebase 时按上表逐个 mod 对官方 0.1.21 的 diff 过一遍。

## 本地改动

1. **用户可见文案中文化**：`main.js` 里的界面文案与 `mod.json` 的 `title` 改成
   简体中文。技术专用术语（agent、worktree、branch、prompt、PR、issue、session、
   space、tab、pane、repo、commit、diff、token）保留英文不译。
2. **目录名保持上游 `ziheng-pinwheel-*`**：mod 代码内部用
   `mods/ziheng-pinwheel-*/xxx.svg` 引用自己的图标，改名要同步改代码里的所有引用。
3. 未做其它改动：动效、布局树保持上游原样。

## 安装

走仓库根目录的 `install.sh`，它按原名 `cp -R` 到 `~/.config/herdr-app/mods/`。
