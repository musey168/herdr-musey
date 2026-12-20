# herdr-musey

Herdr.app 的自用 mod 套件：汉化克隆 + 机器资源 + MiniMax 额度 + 定时任务 + 自动标题 + Takt 机队，
配一套统一布局 `musey` 和一键安装脚本。

## 目录

| 路径 | 作用 |
|---|---|
| `layouts/musey.json` | 统一布局（以官方 `main` 为底，侧栏走汉化克隆，右面板挂机器资源，最右一列是 Takt 机队，左下角是 MiniMax 额度条） |
| `keys.json` | `layout:musey` 段的键位 |
| `install.sh` | 一键安装：mod、布局、键位、两个 Go 组件 |
| `mods/` | 各个 mod 的源文件（`musey-zh` 是官方 mod 的汉化克隆，`musey-takt` 是 Takt 面板的汉化克隆） |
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

Takt 面板要数据，还得本机有 `takt` CLI（脚本不替用户装外部软件，缺了会提示）：

```sh
brew install crmne/tap/takt
```

注意 `brew install takt` 装到的是同名的另一个项目（音乐语言），Takt 走的是上游自己的 tap。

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
| `mods/musey-takt` | `musey-takt` | 图标路径、侧栏布局块 id 都写死了自己的名字（上游用 `takt`） |
| `mods/musey-quiet/*` | 同名 | `ziheng-pinwheel-*` |
| `mods/musey-usage` | `usage-limits` | 与上游一致 |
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
| 左侧栏上半 | `musey-zh-sheet-side` | 官方新样式：搜索或运行 / 空间 / 本机（空间行右侧显示分支） |
| 左侧栏下半 | `musey-zh-agents` | 代理列表，状态图标用 quiet 套件的**风车**（转圈的黄色风车 / 就绪 / 已完成三态） |
| 左侧栏底部 | `musey-zh-sheet-side` | 「设置」「添加机器」两行 |
| 左下角 | `usage-limits` | MiniMax 额度条（5 小时 / 7 天两个窗口 + Credits 积分剩余） |
| 顶部标签栏 | `musey-zh-sheet-tabs` | 标签页 + 右上角四个连排按钮：文件 / 变更 / 机器资源 / 定时任务 |
| 右上角 | `hostlight` | 「机器资源」按钮，点一下右侧面板切到机器资源 |
| 右侧面板 | `musey-zh-files` / `musey-zh-changes` / `hostlight` / `automations` | 文件 / 变更 / 机器资源 / 定时任务 |
| 最右一列 | `musey-takt` | Takt 面板：两个页签「机队」「账号」。机队看多机任务队列，账号看 Claude Code / Codex 等账号的额度与切换 |
| 窗格标题 | `ziheng-pinwheel-pane` | 程序图标、目录、agent 状态 |
| 右下角浮出 | `ziheng-pinwheel-toast` | 通知条 |

可选的开关（都可不管，默认就位）：

- `musey-zh-sheet-tabs` / `musey-zh-sheet-side` / `musey-zh-sheet-pane` 等汉化克隆仍一起安装，
  但布局里的标签栏、侧栏、窗格标题改用 quiet 克隆；同一槽位只挂一个 mod，不会出现两组按钮。
- 右侧面板的「机器资源」按钮是 `hostlight` 的 `button: true` 形态，不想要就删掉布局里的
  `hostlight-button` 那一格。
- 左下角额度条依赖 MiniMax 凭据，取不到就显示「数据不可用」，不影响其它面板。

## 键位（`layout:musey` 段）

| 键 | 作用 |
|---|---|
| `cmd-shift-f` | 右侧面板切到文件 |
| `cmd-shift-g` | 右侧面板切到变更 |
| `cmd-shift-h` | 右侧面板切到机器资源 |
| `cmd-shift-a` | 右侧面板切到定时任务 |
| `cmd-shift-t` | 显示 / 隐藏最右边的 Takt 面板 |

## 卸载

```sh
# 删掉装的 mod（官方 mod 不动）
rm -rf ~/.config/herdr-app/mods/usage-limits \
       ~/.config/herdr-app/mods/hostlight \
       ~/.config/herdr-app/mods/auto-title \
       ~/.config/herdr-app/mods/automations \
       ~/.config/herdr-app/mods/musey-takt \
       ~/.config/herdr-app/mods/musey-zh-* \
       ~/.config/herdr-app/mods/ziheng-pinwheel-* \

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
3. 数据来自真实来源，不写死数值 —— 额度读 MiniMax 官方接口，机器资源读系统探测。

界面另有一条：**所有用户可见文案简体中文**，技术术语（agent / worktree / branch / prompt / PR / issue /
session / space / tab / pane / repo / commit / diff / token）保留英文。

## 已知限制

- 改完 mod 要重启 Herdr.app，它不监听 mod 目录里的改动。
- Takt 面板是 takt CLI 的壳：没装 `takt` 会显示「加载不了 …」；机队视图要有一台
  跑着 coordinator 的机器（`takt` 的机队），单机会显示「coordinator unavailable」。
- 面板里的任务名、机器名、等待原因等是 takt CLI 给的原文，上游就是英文，
  本仓库只汉化面板自己的文案。
- 额度条依赖 `~/.config/magpie/plugin-auth.json` 里的 MiniMax 凭据，取不到就显示「数据不可用」。
- `herdr-auto-title` 的开机自启要另跑一次 `herdr-auto-title desktop install`；定时任务的调度器
  常驻要另跑一次 `herdr-automations service install`。安装脚本只编二进制，不动登录服务。
