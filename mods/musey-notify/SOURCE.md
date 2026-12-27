# 来源与设计说明

代码自研，只用了 Herdr mod 的公开接口（`notify` 的 `toast` 槽位、`shared`/`setShared`、
`exec`、`window`、`run`、`closeOverlay`）。设计参考了这些现成东西，没有抄它们的代码：

- **Herdr 官方 `toast` mod**（`herdrdev/herdr-app`，Apache-2.0，本机 0.1.21）：
  通知字段（title / body / level / icon / action / timeout）、圆点配色
  （error→blocked、warning→working、success→done、info→accent）、
  `needs login; run hc machine login …` 文案的解析与复制按钮。
- **herdr-app issue #419**（toast 只能出现在右下角）：app 的 toast 槽位把位置写死在窗口右下角，
  所以这里让 `toast` 槽位的副本立刻关掉自己的 overlay，把通知交给布局里
  `floating` 的 `notify-stack`（`edge: "top", align: "end"`，右上角）绘制。
- **社区 herdr 通知插件**（`yankewei/herdr-focus-notify`、`justinchiasson/herdr-nudge` 等）：
  「窗口不在前台才提醒」「点击通知回到对应 pane」「同源通知用 group 替换」这些行为约定。
  它们是 `herdr`（CLI）插件，本机没有 `herdr`，没有直接可用，也没有复制代码。
- **terminal-notifier**（https://github.com/julienXX/terminal-notifier，MIT，3.1.0）：
  实际发 macOS 系统通知的工具，`install.sh` 用 `brew` 装好的 `terminal-notifier.app`
  复制成 `~/Applications/Herdr Notify.app`（自己的 bundle id `com.musey.herdr-notify`、
  名字「Herdr 通知」和 Herdr 图标），点击时用 `-activate` 回 Herdr、用 `-execute` 执行
  `herdr-app do <action>`。没装时退回 `/usr/bin/osascript`（通知显示为「脚本编辑器」）。
- **munza/herdr-mods 的 better-alerts**（Apache-2.0，© munza）：
  「needs you 提醒正文只有 space / tab 名时，读屏幕补上它问的那句话」的思路和取问句的小解析
  （`questionOf`，源自其 `words.js` 的 `question()`），见 `lib/alerts.js`。
