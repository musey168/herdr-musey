# 来源与许可

把 Musey 自己之前写的 Pi Roam 插件「监控」（`musey.monitor`）移植成 Herdr.app 的 mod，
只保留这一台 Mac 的本机硬件监控（不要其他机器，也不要阿里云 Token Plan 那段）。

- **上游仓库**：https://github.com/musey168/pi-roam-plugins （MIT © 2026 musey）
- **抄取路径**：`pi-roam-monitor/`
  - `lib/format.js` ← `format.ts`
  - `lib/health.js` ← `health.ts`
  - `lib/parse.js` ← `parsers.ts`
  - `lib/local.js` ← `local-collector.ts`（采集改用一段本机 sh 脚本，读数口径一致）
  - `lib/disk.js` ← `disk-breakdown.ts`
  - `main.js` 的面板结构、文案 ← `monitor-pane.tsx`、`messages.ts`
- **授权**：MIT，`LICENSE` 原文照抄。

## 本地改动

- Pi Roam 的服务端/远程对象（`Server`、`Monitor`、`useHeld`）换成 Herdr mod 的 `View` + 定时器 + `exec`：
  本机读数走一段 sh 脚本（`@@段` 输出）。
- 只采这一台 Mac：没有 `machines()` 之类的远端机器循环；阿里云 Token Plan / 用量统计整段没搬。
- 采样节奏照原插件：本机 10 秒、储存空间构成 15 分钟；面板不在眼前不采。
- 用 Herdr 主题色（`theme()`）取色，替换原插件的 CSS 语义色。
- 用户可见文案简体中文，技术术语保留英文。
