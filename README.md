# herdr-musey

Herdr.app 的自用 mod 套件：本机硬件监控、定时任务、待办、会话归档、自动标题、官方 mod 汉化克隆，
配一套统一布局 `musey` 和一键安装脚本。

## 目录

| 路径 | 作用 |
|---|---|
| `layouts/musey.json` | 统一布局：侧栏与顶栏走汉化克隆，右侧面板挂监控、定时任务和待办 |
| `keys.json` | `layout:musey` 段的键位 |
| `install.sh` | 一键安装：mod、布局、键位、auto-title |
| `mods/musey-monitor/` | 本机硬件 + 阿里云 Token Plan：CPU、内存、交换、GPU、磁盘、配额与 7 天/5 小时用量 |
| `mods/herdr-scheduler/` | 定时任务：cron / 每日 / 间隔、prompt 与脚本两类任务、历史、暂停、补跑、超时、worktree |
| `mods/musey-todo/` | 待办：自然语言快速添加、优先级、标签、子任务、重复、搜索、归档、交给 agent |
| `mods/musey-archive/` | 会话归档：快照目录/命令/会话 id → 关闭终端释放内存 → 从侧边栏恢复并 resume |
| `mods/musey-auto-title/` | 自动给终端标签改标题的 Herdr mod |
| `mods/musey-quiet/` | 状态图标与界面件的本地定制 |
| `mods/musey-zh/` | 官方 mod 的汉化克隆 |
| `vendor/herdr-auto-title/` | auto-title 的 Go 源码，安装时现编，二进制不入库 |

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
4. 如果本机有 Go，就把 `vendor/herdr-auto-title` 编译到 `~/.local/bin/herdr-auto-title`。

脚本不切布局、不重启 Herdr.app、不动 Herdr 官方 mod，也不改登录服务。装完：

```sh
# 重启 Herdr.app（mod 与布局要重新加载），然后切到 musey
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
| `mods/musey-monitor` | `musey-monitor` | 与源码里的 mod 名一致 |
| `mods/herdr-scheduler` | `herdr-scheduler` | 上游目录名，布局、job 路径与图标路径都按它写死 |
| `mods/musey-todo` | `musey-todo` | 与源码里的 mod 名一致 |
| `mods/musey-auto-title` | `auto-title` | JS mod 与 Go 侧都写死了这个 id |
| `mods/musey-quiet/*` | 同名 | `ziheng-pinwheel-*` |
| `mods/musey-zh/*` | `musey-zh-<id>` | 汉化克隆，与官方 id 错开 |

这些 id 都不占用 Herdr 官方 mod 的目录，官方 `mods/<id>/` 不动。

## 验证

```sh
# 每个 mod 单独加载一次
for m in ~/.config/herdr-app/mods/*; do herdr-app check "$m"; done

# 当前窗口的状态（布局名、报错）
herdr-app status

# 截图
herdr-app shot /tmp/herdr-musey-shot.png
```

`musey` 布局切过去后应该看到：

| 位置 | 用什么 | 显示什么 |
|---|---|---|
| 左侧栏上半 | `musey-zh-sheet-side` | 搜索或运行 / 空间 / 本机 |
| 左侧栏下半 | `musey-zh-agents` | agent 列表与状态；底部是「已归档 N」分区 |
| 左侧栏底部 | `musey-zh-sheet-side` | 「设置」「添加机器」两行 |
| 顶部标签栏 | `musey-zh-sheet-tabs` | 标签页 + 右上角五个按钮：文件 / 变更 / 监控 / 定时任务 / 待办 |
| 右侧面板 | `musey-zh-files` / `musey-zh-changes` / `musey-monitor` / `herdr-scheduler` / `musey-todo` | 文件 / 变更 / 本机硬件 / 定时任务 / 待办 |
| 布局根节点 | `herdr-scheduler` headless 副本 | 面板收起时也继续触发到点的任务 |
| 布局根节点 | `musey-archive` headless 副本 | 处理归档 / 恢复命令（没有界面） |
| 窗格标题 | `ziheng-pinwheel-pane` | 程序图标、目录、agent 状态 |
| 右下角浮出 | `ziheng-pinwheel-toast` | 通知条 |

监控只采这台 Mac 的系统数据，不连接其他服务器；阿里云 Token Plan 使用本机 `bl` 登录态读取配额与用量。
CPU / 内存 / GPU 每 10 秒刷新，Token Plan 与用量统计每 5 分钟刷新，储存空间构成每 15 分钟刷新；面板离开窗口时不采样。

定时任务运行在 Herdr.app 内，不需要常驻 daemon 或 launchd。Herdr 打开时，布局里的
headless 副本会让到点任务继续运行；Herdr 关闭时不会运行。

### 会话归档

和 Herdr 生态里的 `yigitkonur/herdr-archive`、`yavuzhansarmaz/herdr-archive`、
`francocalvo/herdr-settle` 一样，是**真归档**：快照 → 关掉终端（释放内存）→ 之后恢复并 resume 会话。

- 归档：把鼠标移到左侧某个会话上点归档图标，或右键会话 / 标签页选「归档（关闭终端，可恢复）」。
  先记录每个终端的工作目录、命令，以及 agent 的会话 id（Codex 从终端状态行取 UUID 并核对
  `~/.codex/sessions`；Claude 读 `~/.claude/sessions/<pid>.json`），然后才关掉标签页 / 终端。
  有 agent 正在 `working` 或 `blocked` 时会拒绝（先停下再归档）。归档后弹出「已归档 · 点击撤销」。
- 恢复：左侧栏底部「已归档 N」分区（默认折叠，展开状态记住）。点一条就恢复：用原来的
  space / tab id 重建终端，agent 输入 `codex resume <id>` / `claude --resume <id>`，
  再恢复名字、顺序并切过去。右键条目可以「删除归档记录」（只删记录，不恢复）。
- 会丢的：终端 scrollback、标签内的分屏布局、归档那一刻正在跑的非 agent 进程（dev server / build）、
  agent 半截的输入。会话本身不丢（agent 自己的历史还在）。
- 记录存在 `shared.json` 的 `musey.archive` 键里。

### 待办

数据在 `~/.config/herdr-app/data/musey-todo/tasks.json`。输入框支持一行写完：
`明天 15:00 交报告 #工作 @客户 !高`（今天 / 明天 / 后天 / 周X / 下周X / M月D日 / HH:MM / N点 /
每天 / 每周 / 每月 / #标签 / @项目 / !高 !中 !低）。任务详情里可以编辑、加子任务、设重复、
归档、删除，或「新建 tab 交给 agent」——agent 做完要你按「确认完成」才算完成。

## 键位（`layout:musey` 段）

| 键 | 作用 |
|---|---|
| `cmd-shift-f` | 右侧面板切到文件 |
| `cmd-shift-g` | 右侧面板切到变更 |
| `cmd-shift-h` | 右侧面板切到监控 |
| `cmd-shift-a` | 右侧面板切到定时任务 |
| `cmd-shift-t` | 右侧面板切到待办 |

## 卸载

把 `~/.config/herdr-app/mods/` 下这些目录移到废纸篓：
`musey-monitor`、`herdr-scheduler`、`musey-todo`、`auto-title`、`musey-zh-*`、`ziheng-pinwheel-*`。
再移走 `~/.config/herdr-app/layouts/musey.json`。

键位：把 `~/.config/herdr-app/keys.json` 里的 `layout:musey` 段删掉，或直接用安装前留下的
`keys.json.bak-<时间戳>` 覆盖回去。备份目录 `~/.config/herdr-app/musey-backups/` 可以留着。

## 验收清单

1. `herdr-app check <安装后的 mod 目录>` 通过；
2. 真机打开 `musey` 布局并截图；
3. 数据来自真实来源：监控读本机系统探测，定时任务读真实 job 与运行记录，待办读写真实 `tasks.json`。

界面文案默认简体中文，技术术语保留英文。

## 已知限制

- 改完 mod 要重启 Herdr.app，它不监听 mod 目录里的改动。
- `herdr-auto-title` 的开机自启需要另跑一次 `herdr-auto-title desktop install`；安装脚本只编译，不动登录服务。
- `herdr-scheduler` 只在 Herdr.app 运行时调度，没有系统级 daemon。
