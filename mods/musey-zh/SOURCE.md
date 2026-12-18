# 来源与许可

Herdr.app 内置官方 mod 的中文克隆。每个克隆只改用户可见文案，逻辑、事件名、命令名、id 与 API 全部保持上游原样。

- 上游：Herdr.app 自带的官方 mod（app 从二进制解包到 `~/.config/herdr-app/mods/<id>/`）
- 上游版本：`herdr-app 0.1.21`（克隆时的 app 版本；官方 mod 自身不带版本号）
- 许可：Herdr，许可证副本见本目录 `LICENSE`（抄自 `/Applications/Herdr.app/Contents/Resources/LICENSE`）

## 克隆清单

"克隆 id" 指仓库子目录名。安装时它有两个名字：`musey-zh-<id>`（布局引用）和 `<id>`（覆盖官方 id）。

| 克隆 id | 官方 mod | 官方版本 | 官方 JS 文件数 | 官方 `main.js` SHA256 前 12 位 |
| --- | --- | --- | --- | --- |
| `agents` | `agents` | 0.1.21 | 1 | `ba9aedf9a3c6` |
| `changes` | `changes` | 0.1.21 | 1 | `95ec9ceb500f` |
| `confirm` | `confirm` | 0.1.21 | 1 | `98247ade3dae` |
| `files` | `files` | 0.1.21 | 1 | `bf657fee475d` |
| `help` | `help` | 0.1.21 | 1 | `4692e3474f57` |
| `machine-add` | `machine-add` | 0.1.21 | 1 | `e2dcdbe151b5` |
| `menu` | `menu` | 0.1.21 | 1 | `44ec4919b6cd` |
| `new-menu` | `new-menu` | 0.1.21 | 1 | `301d84071e54` |
| `pane` | `pane` | 0.1.21 | 1 | `37a2d56e7a42` |
| `peek` | `peek` | 0.1.21 | 1 | `6d39dff69077` |
| `picker` | `picker` | 0.1.21 | 1 | `35e988767d13` |
| `prompt` | `prompt` | 0.1.21 | 1 | `1fd138111b0b` |
| `sheet-pane` | `sheet-pane` | 0.1.21 | 1 | `3f4fc6b04133` |
| `sheet-side` | `sheet-side` | 0.1.21 | 5 | `b62303e11218` |
| `sheet-tabs` | `sheet-tabs` | 0.1.21 | 2 | `469b9d03ef5e` |
| `spaces` | `spaces` | 0.1.21 | 1 | `98bd516388ac` |
| `tabs` | `tabs` | 0.1.21 | 1 | `f080de08bdb1` |
| `terminals-bar` | `terminals-bar` | 0.1.21 | 1 | `ab9cd5c4a5a4` |
| `terminals-pane` | `terminals-pane` | 0.1.21 | 1 | `53f3911ea666` |
| `toast` | `toast` | 0.1.21 | 1 | `4be29bedfe89` |
| `workspace-chrome` | `workspace-chrome` | 0.1.21 | 1 | `edfb50a6aa78` |
| `workspace-status` | `workspace-status` | 0.1.21 | 1 | `7468d4377a7d` |
| `worktree` | `worktree` | 0.1.21 | 1 | `cf148b5dff66` |

合计 23 个克隆，官方 JS 共 31 个文件、约 4000 行。

## 未克隆

| 官方 mod | 原因 |
| --- | --- |
| `win98` | 可选的复古主题：自带字体、音效、图片等二进制资源约 2 MB，不在主界面里，也不是验收清单里的界面。要汉化另起一票。 |

## 本地改动

只动文案，不动逻辑。

- 界面文案：标签页、空间、代理、文件、变更、菜单、新建菜单、提示框、确认框、worktree 对话框、机器管理、快捷键表、状态栏、通知，全部换成简体中文。
- 技术术语保留英文：agent、worktree、branch、prompt、PR、issue、session、space、tab、pane、repo、commit、diff、token、provider。
- 日期/时间格式：`toLocaleDateString("en-US")` → `zh-CN`（只出现在 `win98`，本次未克隆）。
- `mod.json`：标题改成中文，并加 `cloned_from` 记录来源官方 mod 与 app 版本。
- 跨 mod 引用：克隆内部的 `openOverlay({ mod: ... })`、`run("mod.open", { name: ... })` 与图标路径 `mods/<id>/...` 全部改指本克隆的 id（`musey-zh-<id>`），克隆之间不依赖官方目录。
- 逻辑、事件名、命令名、localStorage 键、共享键、面板 id 一律没动。

## 安装

```sh
sh mods/musey-zh/install.sh                # 装 23 个克隆 + 复制布局
herdr-app do layout.switch --name main-zh  # 切到中文布局
```

安装脚本从它自己所在的位置算出仓库路径，所以在哪个 checkout 里跑，软链就指向哪个 checkout 的 `mods/musey-zh/`。

每个克隆装两个 id，都是**整个目录**软链：

- `musey-zh-<id>`：新 id。官方 mod 目录被 app 升级重新解包时不受影响，`layouts/main-zh.json` 引用这些 id。
- `<id>`：覆盖官方 id。这样 app 内部按 id 打开的浮层（`toast`、`prompt`、`confirm`、`peek`）也是中文；其它布局（`main`、`main-edited` 等）引用官方 id 时同样显示中文。

必须是整目录软链，不能逐文件软链：Herdr 的 mod 加载器不许 mod 的相对 import（`./agents.js` 之类）
解析到 app 目录之外，逐文件软链会报 `module './agents.js' resolves outside the application directory`，
整个 mod 加载失败（2026-12-19 实测）。

官方原目录不删除，安装脚本会把它移到 `~/.config/herdr-app/mods/.official-backup/`。

## 布局与按键

- `layouts/main-zh.json`：以官方 `main.json` 为底，只把 `content.mod` 换成 `musey-zh-*`，预览图路径同步换。
  布局里**不带 colors 配色覆盖**，沿用 graphite 默认色板。切这个布局会改共享窗口，需要 captain 同意再切。
- `keys.json`：中文克隆的按键段（`global` 段），按需合并进 `~/.config/herdr-app/keys.json`。

## 重新同步（rebase）

官方 app 升级后：

```sh
ls ~/.config/herdr-app/mods/<id>/            # 官方新版
diff ~/.config/herdr-app/mods/<id>/main.js mods/musey-zh/<id>/main.js
# 只把新增的英文文案按上表规则翻成中文，再改 mod.json 的 cloned_from.app_version
```

`mod.json` 里的 `cloned_from.app_version` 记录当时的上游版本，改动后同步更新。
