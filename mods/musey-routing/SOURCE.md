# 来源与许可

## 标签栏（tabs.js）

- **上游仓库**：https://github.com/Ally1212/herdr-quiet-focus
- **上游 commit**：`2ac62a08d6dcd8ae5fbf7a280071f50e15b2d46f`（2026-11-24）
- **抄取路径**：上游 `mods/tabs-quiet/main.js`（quiet-focus 自己的 tabs 改版，
  本仓库 `mods/musey-quiet/ziheng-pinwheel-tabs/` 是同一份，已汉化）
- **许可**：Apache-2.0（见 `mods/musey-quiet/LICENSE` 与 `mods/musey-quiet/NOTICE`）

本副本相对上游只做了三件事：

1. `文件`/`变更` 按钮右边加一个 `路由` 按钮，点开 magpie 的路由视图。
2. 图标路径从 `mods/ziheng-pinwheel-tabs/*` 改成 `mods/musey-routing/*`（本 mod 的目录名）。
3. 标签栏与面板按钮的中文文案沿用本仓库已汉化的那份。

## 路由视图（routing.js、magpie.js、parse.js）

- **上游仓库**：https://github.com/yetone/magpie（magpie 本体，本机的 magpie 命令行）
- **许可**：MIT
- **抄取路径**：`internal/gui/assets/plugins/routing/routing.css` 里的动画参数
  （活跃成员的 `rppulse`：`50% { opacity: .3 }`，1.2s 往复；展开的 `rtin`：
  `from { opacity: 0; transform: translateY(4px) }`），以及 `internal/gui` 里
  Routing 视图的分组树交互（分组可展开、成员带状态、嵌套分组逐层展开）。

数据来自本机 magpie 自己的命令行（`magpie groups`、`magpie group <id>`、`magpie data`）
与路由日志（`<magpie 数据目录>/routing/<今天>.jsonl`）。只读，不写 magpie 的任何状态。

## 图标

`win-*.svg`、`chevron-*.svg`、`x.svg` 抄自上面两个上游的同名字样（
`mods/musey-quiet/ziheng-pinwheel-tabs/` 与 `mods/musey-quiet/ziheng-pinwheel-chrome/`）。
`route.svg` 是本仓库新画的（两圆一箭，和 magpie 界面的路由线同一个意思）。
