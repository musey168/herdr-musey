# herdr-musey

Herdr.app 的自用 mod 套件：汉化克隆 + 机器资源 + MiniMax 额度 + 定时任务 + 自动标题，
配一套统一布局 `musey` 和一键安装脚本。

## 目录

| 路径 | 作用 |
|---|---|
| `layouts/musey.json` | 统一布局（以官方 `main` 为底，侧栏走汉化克隆，右面板挂机器资源，左下角是 MiniMax 额度条） |
| `keys.json` | `layout:musey` 段的键位 |
| `install.sh` | 一键安装：mod、布局、键位、两个 Go 组件 |
| `mods/` | 各个 mod 的源文件（`musey-zh` 是官方 mod 的汉化克隆） |
| `vendor/` | 两个 Go 组件的源码（auto-title、automations），现编，二进制不入库 |

## 安装

```sh
sh install.sh
```

脚本做四件事：

1. `cp -R` 把每个 mod 复制进 `~/.config/herdr-app/mods/`（不用软链：Herdr 的 mod 加载器
   不接受解析到 app home 之外的模块，软链到仓库目录整个 mod 会加载失败）。
   目标目录已存在就旧版备份到 `~/.config/herdr-app/musey-backups/<id>.bak-<时间戳>`。
2. 布局复制到 `~/.config/herdr-app/layouts/musey.json`（旧的同样备份）。
3. `keys.json` 合并进 `~/.config/herdr-app/keys.json`（先备份 `.bak-<时间戳>`）。
   仓库自带的 `layout:musey` 段直接覆盖，别人已有的 global 键位只补缺的、不覆盖。
4. `go build` 现编两个 Go 组件到 `~/.local/bin/`：
   `vendor/herdr-auto-title` → `herdr-auto-title`，`vendor/herdr-automations` → `herdr-automations`。

脚本不切布局、不重启 Herdr.app、不动 Herdr 官方 mod。装完：

```sh
# 重启 Herdr.app（mod 与布局要重新加载），然后在布局列表里选 musey
herdr-app do layout.switch '{"name":"musey"}'
```

装到别的 home（验收用，不动正在用的窗口）：

```sh
HERDR_APP_HOME=/tmp/herdr-verify-layout sh install.sh
HERDR_APP_HOME=/tmp/herdr-verify-layout open -na Herdr.app
HERDR_APP_HOME=/tmp/herdr-verify-layout herdr-app do layout.switch '{"name":"musey"}'
```

### mod 的安装 id

| 仓库目录 | 装进 app home 的 id | 原因 |
|---|---|---|
| `mods/musey-usage` | `usage-limits` | mod 里写死了自己的目录（图标路径、额度 helper 脚本） |
| `mods/musey-hosts` | `hostlight` | mod 里写死了 `mods/hostlight/hosts.svg` |
| `mods/musey-auto-title` | `auto-title` | JS mod 与 Go 侧都写死了这个 id（共享键、`mod.open` 名字） |
| `mods/musey-automations` | `automations` | 与上游一致 |
| `mods/musey-quiet/*` | 同名 | `ziheng-pinwheel-*` |
| `mods/musey-routing` | 同名 | `musey-routing`（代码里写死 `mods/musey-routing/*` 路径） |
| `mods/musey-zh/*` | `musey-zh-<id>` | 汉化克隆，与官方 id 错开 |

这几个 id 都不是 Herdr 官方 mod 的 id，官方 `mods/<id>/` 一个字节都不动。

## 验证

```sh
# 每个 mod 单独加载一次，报问题
for m in ~/.config/herdr-app/mods/*; do herdr-app check "$m"; done

# 当前窗口的状态（布局名、报错）
herdr-app status

# 截图
herdr-app shot ~/Desktop/herdr-musey/docs/验收/musey-layout.png
```

`musey` 布局切过去后应该看到（按界面位置从上到下、从左到右）：

| 位置 | 用什么 | 显示什么 |
|---|---|---|
| 左侧栏上半 | `ziheng-pinwheel-spaces` | 工作区列表，按机器分组（中文） |
| 左侧栏下半 | `ziheng-pinwheel-tasks` | 任务 / agent 列表，**风车动效在这里**（已完成 / 运行中 / 就绪） |
| 左侧栏底部 | `ziheng-pinwheel-chrome` | 「设置」「添加机器」两行 |
| 左下角 | `usage-limits` | MiniMax 额度条（5 小时 / 7 天两个窗口 + Credits 积分剩余） |
| 顶部标签栏 | `musey-routing` | 标签页、**文件 / 变更 / 路由** 三个按钮（路由按钮打开 magpie 的 Routing 视图） |
| 右上角 | `hostlight` | 「机器资源」按钮，点一下右侧面板切到机器资源 |
| 右侧面板 | `musey-zh-files` / `musey-zh-changes` / `hostlight` / `automations` | 文件 / 变更 / 机器资源 / 定时任务 |
| 窗格标题 | `ziheng-pinwheel-pane` | 程序图标、目录、agent 状态 |
| 右下角浮出 | `ziheng-pinwheel-toast` | 通知条 |

可选的开关（都可不管，默认就位）：

- `musey-zh-sheet-tabs` / `musey-zh-sheet-side` / `musey-zh-sheet-pane` 等汉化克隆仍一起安装，
  但布局里的标签栏、侧栏、窗格标题改用 quiet 克隆；同一槽位只挂一个 mod，不会出现两组按钮。
- 右侧面板的「机器资源」按钮是 `hostlight` 的 `button: true` 形态，不想要就删掉布局里的
  `hostlight-button` 那一格。
- 路由视图是 `musey-routing` 浮层里的那一页，也可以用 `cmd-shift-r` 直接开。
- 左下角额度条依赖 MiniMax 凭据，取不到就显示「数据不可用」，不影响其它面板。

## 键位（`layout:musey` 段）

| 键 | 作用 |
|---|---|
| `cmd-shift-f` | 右侧面板切到文件 |
| `cmd-shift-g` | 右侧面板切到变更 |
| `cmd-shift-h` | 右侧面板切到机器资源 |
| `cmd-shift-a` | 右侧面板切到定时任务 |
| `cmd-shift-r` | 打开路由视图（magpie 的 Routing） |

## 卸载

```sh
# 删掉装的 mod（官方 mod 不动）
rm -rf ~/.config/herdr-app/mods/usage-limits \
       ~/.config/herdr-app/mods/hostlight \
       ~/.config/herdr-app/mods/auto-title \
       ~/.config/herdr-app/mods/automations \
       ~/.config/herdr-app/mods/musey-zh-* \
       ~/.config/herdr-app/mods/ziheng-pinwheel-* \
       ~/.config/herdr-app/mods/musey-routing

# 删掉布局与键位段
rm -f ~/.config/herdr-app/layouts/musey.json
```

键位：把 `~/.config/herdr-app/keys.json` 里的 `layout:musey` 段删掉，或直接用安装前留下的
`keys.json.bak-<时间戳>` 覆盖回去。备份目录 `~/.config/herdr-app/musey-backups/` 留着不碍事，
确认没问题后可以整个删掉。

## 验收清单

每个面板都要满足三条才算做完（captain 定的口径）：

1. `herdr-app check <安装后的 mod 目录>` 通过；
2. 真机跑起来并截图（截图与记录存本地 `docs/验收/`，按约定不入库）；
3. 数据来自真实来源，不写死数值 —— 额度读 MiniMax 官方接口，机器资源读系统探测，路由读 magpie 的真实分组。

界面另有一条：**所有用户可见文案简体中文**，技术术语（agent / worktree / branch / prompt / PR / issue /
session / space / tab / pane / repo / commit / diff / token）保留英文。

## 已知限制

- 改完 mod 要重启 Herdr.app，它不监听 mod 目录里的改动。
- 额度条依赖 `~/.config/magpie/plugin-auth.json` 里的 MiniMax 凭据，取不到就显示「数据不可用」。
- `herdr-auto-title` 的开机自启要另跑一次 `herdr-auto-title desktop install`；定时任务的调度器
  常驻要另跑一次 `herdr-automations service install`。安装脚本只编二进制，不动登录服务。
