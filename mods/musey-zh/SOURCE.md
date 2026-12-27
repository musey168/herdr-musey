# 来源与许可

Herdr.app 内置官方 mod 的中文克隆。每个克隆只改用户可见文案，逻辑、事件名、命令名、id 与 API 全部保持上游原样。

- 上游：Herdr.app 自带的官方 mod（app 从二进制解包到 `~/.config/herdr-app/mods/<id>/`）
- 上游版本：`herdr-app 0.1.21`（克隆时的 app 版本；官方 mod 自身不带版本号）
- 许可：Herdr，许可证副本见本目录 `LICENSE`（抄自 `/Applications/Herdr.app/Contents/Resources/LICENSE`）

## 克隆清单

“克隆 id”指仓库子目录名。装进 Herdr 时的 mod id 是 `musey-zh-<id>`（布局按这个 id 引用），官方 `<id>` 原样不动。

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
| `toast` | `toast` | 0.1.21 | 1 | `4be29bedfe89` |
| `workspace-chrome` | `workspace-chrome` | 0.1.21 | 1 | `edfb50a6aa78` |
| `worktree` | `worktree` | 0.1.21 | 1 | `cf148b5dff66` |

合计 20 个克隆，官方 JS 共 25 个文件、约 5800 行。

## 未克隆

| 官方 mod | 原因 |
| --- | --- |
| `win98` | 可选的复古主题：自带字体、音效、图片等二进制资源约 2 MB，不在主界面里。要汉化另起一票。 |
| `terminals-bar`、`terminals-pane`、`workspace-status` | 只被官方的 `terminals` 布局使用，`musey` 布局用不到。 |

## 本地改动

只动文案，不动逻辑。

- 界面文案：标签页、空间、代理、文件、变更、菜单、新建菜单、提示框、确认框、worktree 对话框、机器管理、快捷键表、状态栏、通知，全部换成简体中文。
- 技术术语保留英文：agent、worktree、branch、prompt、PR、issue、session、space、tab、pane、repo、commit、diff、token、provider。
- 日期/时间格式：`toLocaleDateString("en-US")` → `zh-CN`（只出现在 `win98`，本次未克隆）。
- `mod.json`：标题改成中文，并加 `cloned_from` 记录来源官方 mod 与 app 版本。
- `files` / `changes` 的 `mod.json` 加 `palette` 条目（命令面板「打开文件」「打开变更」），只是入口，不动逻辑。
- 跨 mod 引用：克隆内部的 `openOverlay({ mod: ... })`、`run("mod.open", { name: ... })` 与图标路径 `mods/<id>/...` 全部改指本克隆的 id（`musey-zh-<id>`），克隆之间不依赖官方目录。
- 逻辑、事件名、命令名、localStorage 键、共享键、面板 id 一律没动。

## 安装

统一走仓库根目录的 `install.sh`：它按 `musey-zh-<id>` 把每个克隆 `cp -R` 进 app home，
布局 `layouts/musey.json` 直接引用这些 id，官方 mod 目录一个字节不动。
不软链到仓库目录：Herdr 的 mod 加载器不接受解析到 app home 之外的模块，软链会整个 mod 加载失败。

## 重新同步（rebase）

官方 app 升级后：

```sh
ls ~/.config/herdr-app/mods/<id>/            # 官方新版
diff ~/.config/herdr-app/mods/<id>/main.js mods/musey-zh/<id>/main.js
# 只把新增的英文文案按上表规则翻成中文，再改 mod.json 的 cloned_from.app_version
```

`mod.json` 里的 `cloned_from.app_version` 记录当时的上游版本，改动后同步更新。
- `sheet-side/spaces.js`：去掉了上游「分支是 main/master 就不显示」的规则（captain 要求工作区里始终能看到分支）。
- `sheet-side/`：左侧栏从「空间列表 + 代理列表」两块合成一块——默认是 T3 Code Inbox 风的「收件箱」（`inbox.js`：卡片按注意力排、悬停置顶 / 收起，进行中 / 已收起架子跟着列表走，已归档固定在侧栏最底部），标题右边的「项目树」切到项目树（`spaces.js` + `tree.js`：按 git repo 分组，项目 → space → agent，项目行可折叠、折叠后显示计数，space 读 branch 名、单 agent 内联、多 agent 折叠计数、一天没动静变灰；helper 树、置顶区照旧）；agent 行从 `musey-zh-agents` 搬进同目录 `tree.js`，风车图标拷进 `sheet-side/`；布局里不再挂独立的 `agents` block。Inbox 的分段、状态和收起语义参考 `pingdotgg/t3code` 的 `Sidebar.tsx` / `threadList.ts`（MIT）；项目树的「单 agent 内联、多 agent 展开、安静变灰」参考 `jankeesvw/herdr-space-folders`（MIT），project → worktree → tab 的嵌套参考 `peterszarvas94/herdr-flocksmith`（MIT）。
- `agents/`：代理列表的状态图标换成 quiet 套件的风车（`pinwheel.svg` / `pinwheel-ready.svg` / `pinwheel-done.svg`，Apache-2.0，来自 Ally1212/herdr-quiet-focus 的 `pinwheel/mods/ziheng-pinwheel-tasks`）。
- `changes/`：面板头部加「Codex 审查」按钮，按当前 repo root 在新 tab 跑 `codex --no-daemon review --uncommitted`；tab.new 带当前 space 的 id，远程机器的 tab 跟着 space 的 machine 走（参数拼装在 `lib/review.js`）。
