# 来源与许可

- 上游仓库：https://github.com/ecylmz/herdr-hostlight
- 抄用范围：上游 `mods/hostlight/` 整个目录
  - `main.js` ← 上游 `mods/hostlight/main.js`
  - `probe.js` ← 上游 `mods/hostlight/probe.js`
  - `mod.json` ← 上游 `mods/hostlight/mod.json`
  - `hosts.svg` ← 上游 `mods/hostlight/hosts.svg`
  - `gpui-kit.d.ts` ← 上游 `mods/hostlight/gpui-kit.d.ts`（运行时自动生成的类型声明，抄来只为本地能过类型检查）
  - `jsconfig.json` ← 上游 `mods/hostlight/jsconfig.json`
- 上游仓库没有 LICENSE 文件。captain 已拍板照搬，本目录保留上游文件头与上面的出处。

## 本地改动

只改用户可见文案，未动逻辑：

- `main.js`：按钮与面板标题 `Hosts` → `机器资源`；`This computer` → `本机`；`Offline` → `离线`；
  `Reading…` → `读取中…`；`Last refresh failed:` → `上次刷新失败：`；`every 30s` → `每 30 秒刷新`；
  `RAM` / `Disk` 标签 → `内存` / `磁盘`；`load` → `负载`；`External disk:` → `外置磁盘：`；
  `problem()` 返回值与按钮提示语改成中文。
- `probe.js`：`uptime()` 的时长格式改成中文（`3 天 9 小时`）。
- `mod.json`：`title` → `机器资源`。

技术 id 保留上游的 `hostlight`：`shared` 键、面板栈 id、SVG 路径 `mods/hostlight/hosts.svg` 都不变，
安装时软链到 `~/.config/herdr-app/mods/hostlight` 即可。

## 安装

```sh
ln -s <仓库绝对路径>/mods/musey-hosts ~/.config/herdr-app/mods/hostlight
herdr-app check ~/.config/herdr-app/mods/hostlight
```

面板要在布局里出现：`panel-body` 栈加一个子块 `{ "id": "hostlight", "content": { "mod": "hostlight" } }`，
按钮放一个 `{ "id": "hostlight-button", "content": { "mod": "hostlight", "props": { "button": true } } }`。

