# herdr-musey

Herdr.app 的自用工作台：一套叫 `musey` 的布局，加上本机监控、定时任务、待办、会话归档和中文界面。

![musey 布局（深色）](assets/overview-dark.png)

浅色外观用仓库里的 `musey-light` 主题：

![musey 布局（浅色）](assets/overview-light.png)

## 组成

| 路径 | 是什么 |
| --- | --- |
| `layouts/musey.json` | 统一布局：左侧空间与代理列表、顶部标签栏、右侧面板栈 |
| `mods/musey-monitor/` | 本机监控：CPU、内存、交换、GPU、磁盘与储存空间构成，另带阿里云 Token Plan 的配额和用量统计 |
| `mods/herdr-scheduler/` | 定时任务：每天 / 每周 / 间隔 / cron，跑 prompt 或脚本，带历史、暂停、补跑、超时 |
| `mods/musey-todo/` | 待办：自然语言添加、优先级、标签、子任务、重复、搜索，还能开个 tab 交给 agent 做 |
| `mods/musey-archive/` | 会话归档：记录目录、命令和会话 id，关掉终端，之后恢复并 resume |
| `mods/musey-auto-title/` | 终端标签自动改名；Go 源码在 `vendor/herdr-auto-title/`，安装时现编 |
| `mods/musey-quiet/` | 窗格标题和通知条的外观 |
| `mods/musey-zh/` | Herdr 官方 mod 的中文克隆，装成 `musey-zh-<id>`，官方目录不动 |
| `themes/musey-light.json` | 浅色主题 `musey-light` |
| `install.sh` | 一键安装 |

## 面板

顶栏右上角有五个按钮：文件、变更、监控、定时任务、待办。`layout:musey` 段里的快捷键：

| 键 | 面板 |
| --- | --- |
| `cmd-shift-f` | 文件 |
| `cmd-shift-g` | 变更 |
| `cmd-shift-h` | 监控 |
| `cmd-shift-a` | 定时任务 |
| `cmd-shift-t` | 待办 |

监控只读这台 Mac 的本地数据（10 秒一次），阿里云 Token Plan 的配额和用量走本机 `bl` 登录态
（5 分钟一次；没登录会提示 `bl auth login --oauth --config token-plan`），储存空间构成 15 分钟一次；
面板不在窗口里时不采样。GPU 功耗要 `sudo -n powermetrics` 读得到才有，没有就只显示占用。

待办存 `~/.config/herdr-app/data/musey-todo/tasks.json`。输入框一行写完：
`明天 15:00 交报告 #工作 @客户 !高`（也认 今天 / 后天 / 周X / M月D日 / 每天 / 每周 等）。任务可以加子任务和重复；
「新建 tab 交给 agent」会开一个 tab 让 agent 去做，做完要你点「确认完成」才算完成。

![待办](assets/todo.png)

定时任务就是 `mods/herdr-scheduler/jobs/` 下的一个 JS 文件，面板上点「新建定时任务」会替你写；
字段说明看 `mods/herdr-scheduler/examples/`。它跑在 Herdr.app 里，没有常驻服务，Herdr 关掉就不跑；
布局里另外挂了一个 headless 副本，右侧面板收起来时也能按时触发。

![定时任务](assets/scheduler.png)

## 会话归档

和 herdr-archive / herdr-settle 那类项目一样是真归档：先把每个终端的工作目录、命令和 agent 会话 id 记下来，
再关掉终端，内存会真的释放。

- 归档：鼠标停在左侧会话上点归档图标，或右键会话 / 标签页选「归档（关闭终端，可恢复）」。
  agent 正在 `working` 或 `blocked` 时会拒绝，等它停下来再归档。
- 恢复：左下角「已归档 N」里点一条，按原来的 space / tab id 重建终端。Codex 跑 `codex resume <id>`，
  Claude 跑 `claude --resume <id>`，然后恢复名字和顺序并切过去。右键条目可以只删记录。
- 会丢的：终端 scrollback、标签内的分屏、归档时正在跑的非 agent 进程、agent 半截的输入。
  会话历史本身不丢（agent 自己存着）。
- 记录在 `~/.config/herdr-app/shared.json` 的 `musey.archive` 键里。

## 安装

需要 Herdr.app（带 `hc`）和 `python3`；监控的本地读数用的是 macOS 的命令；有 Go 才会编译 auto-title 的二进制。

```sh
git clone https://github.com/musey168/herdr-musey.git
cd herdr-musey
sh install.sh
```

脚本做的事：

1. 把 mod `cp -R` 到 `~/.config/herdr-app/mods/`（不软链：Herdr 的 mod 加载器不接受 app home 之外的模块）。
   同名旧目录挪到 `~/.config/herdr-app/musey-backups/<id>.bak`，每个 mod 只留一份旧版。
2. 布局写到 `~/.config/herdr-app/layouts/musey.json`，浅色主题写到 `~/.config/herdr-app/themes/musey-light.json`。
3. 键位合并进 `~/.config/herdr-app/keys.json`：仓库的 `layout:musey` 段直接覆盖，其余只补缺的。
4. 有 Go 就把 `vendor/herdr-auto-title` 编译到 `~/.local/bin/herdr-auto-title`。

脚本不切布局、不重启 Herdr.app、不动 Herdr 官方 mod，也不改登录服务。装完重启 Herdr.app，然后：

```sh
herdr-app do layout.switch '{"name":"musey"}'
```

自动标题的常驻服务要自己注册一次：`herdr-auto-title desktop install`；它的开关是 `cmd-alt-t`。

## 卸载

把 `~/.config/herdr-app/mods/` 下的 `musey-monitor`、`herdr-scheduler`、`musey-todo`、`musey-archive`、
`auto-title`、`musey-zh-*`、`ziheng-pinwheel-*` 移到废纸篓，删掉 `layouts/musey.json` 和
`themes/musey-light.json`，再把 `keys.json` 里的 `layout:musey` 段和 `global.cmd-alt-t` 删掉
（或者换回同目录的 `keys.json.bak`）。`data/musey-todo/`、`data/herdr-scheduler/` 要不要留自己定。

## 已知限制

- 定时任务只在 Herdr.app 运行时触发；没有系统级 daemon。
- 监控只采这台 Mac（`sysctl` / `vm_stat` / `iostat` / `powermetrics`），不连别的机器。
- 自动标题的 Go 二进制不入库，`install.sh` 现场编译；没装 Go 就跳过。
- 改 mod 文件会热加载；新增或删除 mod 需要重启 Herdr.app。
- 会话归档不保存标签内的分屏和 scrollback；pi 等还没接上自动 resume 的 agent 会按原命令重新拉起。

## 来源与许可

改动和出处写在各自的 `SOURCE.md` 里：

- `herdr-scheduler` ← [kimsuhan/herdr-scheduler](https://github.com/kimsuhan/herdr-scheduler)（MIT）：加了中文界面、cron、超时等
- `musey-monitor` ← [musey168/pi-roam-plugins](https://github.com/musey168/pi-roam-plugins) 的 pi-roam-monitor（MIT）
- `musey-auto-title` 与 `vendor/herdr-auto-title` ← [kryptamine/herdr-auto-title](https://github.com/kryptamine/herdr-auto-title)（MIT）
- `musey-quiet` ← [Ally1212/herdr-quiet-focus](https://github.com/Ally1212/herdr-quiet-focus) 的 pinwheel 套件（Apache-2.0）
- `musey-zh` ← Herdr.app 自带的官方 mod（许可副本在 `mods/musey-zh/LICENSE`）
- `musey-todo`、`musey-archive` 自研：参考了 herdr 社区 over9k-todo、herdr-kanban、herdr-taskr、herdr-corral、
  herdr-archive、herdr-settle 的做法，没有复制代码
