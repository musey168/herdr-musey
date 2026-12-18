# 来源与许可

- 上游仓库：https://github.com/DnzzL/herdr-automations（MIT，许可证原文见 `vendor/herdr-automations/LICENSE`）
- 抄用范围：上游 `app/mods/automations/` 整个目录
  - `main.js` ← 上游 `app/mods/automations/main.js`
  - `automations.svg` ← 上游 `app/mods/automations/automations.svg`
  - `mod.json` ← 上游 `app/mods/automations/mod.json`
  - `gpui-kit.d.ts` ← 本仓库 `mods/musey-hosts/gpui-kit.d.ts`（运行时自动生成的类型声明，抄来只为本地能过类型检查）
  - `jsconfig.json` ← 本仓库 `mods/musey-hosts/jsconfig.json`

## 本地改动

只改用户可见文案，逻辑未动：

- 面板标题 `Automations` → `定时任务`；`INBOX` → `收件箱`；`HISTORY` → `历史记录`
- 按钮与动作：`Start` → `启动`；`Run now` → `立即运行`；`Pause` / `Resume` → `暂停` / `恢复`；`Edit` → `编辑`；`Delete` / `Confirm delete` → `删除` / `确认删除`；`Choose…` → `选择…`；`Cancel` → `取消`；`Save` → `保存`；`Mark all read` → `全部标记已读`
- 表单标签：`NAME` → `名称`；`SCHEDULE` → `调度`；`REPO` → `仓库`；`RUNS IN` → `运行位置`；`CLOSE WORKSPACE` → `关闭 worktree`；`MODEL` → `模型`；`TIMEOUT (MINUTES)` → `超时（分钟）`；`MCP CONFIG` → `MCP 配置`
- 状态文案：`All paused` → `全部暂停`；`Active` → `运行中`；`Loading…` → `加载中…`；`Nothing new.` → `暂无新消息。`；`None yet. + creates one.` → `还没有定时任务，点 + 新建。`；`No runs yet.` → `暂无运行记录。`；`This automation is gone.` → `该定时任务已不存在。`；`Scheduler stopped: nothing will run on time.` → `调度器已停止：任务不会按时运行。`
- 详情字段：`Schedule` → `调度`；`Next` → `下次`；`Repo` → `仓库`；`Runs in` → `运行位置`；`Closes` → `worktree 关闭`；`Template` → `模板`；`Agent` → `agent`
- 时间：`now` → `刚刚`；`Xm ago` → `X 分钟前`；`Xh ago` → `X 小时前`；`Xd ago` → `X 天前`；`in Xm` → `X 分钟后`；`today HH:MM` → `今天 HH:MM`；星期名 → 周一…周日
- 时长：`30s` → `30 秒`；`5m` → `5 分钟`；`2h00` → `2 小时 00 分`
- 调度预设：`Hourly` → `每小时`；`Every morning` → `每天 9:00`；`Weekdays 9:00` → `工作日 9:00`；`Mondays 9:00` → `每周一 9:00`；`Fridays 17:00` → `每周五 17:00`；`Custom` → `自定义`
- 运行状态（新增 `STATUS` 映射）：done → 已完成，failed → 失败，missed → 错过，cancelled → 已取消，scheduled → 已排期，running → 运行中，skipped → 已跳过
- 终端状态（新增 `LIVE` 映射）：starting → 启动中，working → 工作中，blocked → 阻塞，waiting → 等待中，done → 已完成，idle → 空闲
- 提示语：`What should the agent do each time?` → `每次让 agent 做什么？`；`agent default` → `agent 默认值`；`optional: path to an MCP servers JSON` → `可选：MCP servers JSON 路径`；`Repository for this automation` → `该定时任务用的仓库`；`Next: …` → `下次：…`；Windows 命令行过长报错改成中文
- `mod.json`：加 `title: 定时任务`

技术 id 保留上游的 `automations`：面板 id、SVG 路径、安装软链目标都不变。
技术术语 agent、worktree、branch、prompt、PR、issue、session、space、tab、pane、repo、commit、diff、token 保留英文不译。
CLI（Go 侧）的输出与帮助保持英文，不汉化。

## 安装

```sh
sh vendor/herdr-automations/install.sh   # 编二进制 + 软链面板与 CLI
herdr-app check ~/.config/herdr-app/mods/automations
```

面板要在布局里出现：`panel-body` 栈加一个子块 `{ "id": "automations", "content": { "mod": "automations" } }`。
