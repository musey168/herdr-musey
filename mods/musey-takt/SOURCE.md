# 来源与许可

- 上游仓库：https://github.com/crmne/takt
- 抄用范围：上游 `extensions/herdr/desktop/mods/takt/` 整个目录
  - `main.js` ← 上游 `extensions/herdr/desktop/mods/takt/main.js`
  - `mod.json` ← 上游 `extensions/herdr/desktop/mods/takt/mod.json`
  - `icon-add.svg` / `icon-clean.svg` / `icon-settings.svg` / `mark-light.svg` / `mark-dark.svg`
    ← 上游同目录同名文件
- 上游提交：`303f68dc036bf4a43047d6b1c886a687846cd2a4`（takt 0.3.0）
- 许可：AGPL-3.0，许可证副本见本目录 `LICENSE`，署名见 `NOTICE`

## 本地改动

只改用户可见文案与本仓库的 id，逻辑、命令、事件名、数据结构一律没动。

- `main.js`
  - 所有界面文案改成简体中文（状态点、任务卡片字段名、资源分配条、机器行、
    事件日志、机队视图、账号视图、确认框、侧栏 overlay 等共 129 处）。
  - mod id `takt` 改成 `musey-takt`：图标路径 `mods/takt/*` → `mods/musey-takt/*`，
    侧栏布局块 id `takt` / `takt-row` → `musey-takt` / `musey-takt-row`，
    `layout.toggle` 的 id 同步改名。
  - 标签页按钮文案由视图名改成「机队 / 账号」（原来是 Fleet / Accounts）。
  - 事件日志的筛选按钮改成中文，但筛选值仍是 `all` / `done` / `failed` / `cancelled`，
    与上游数据结构一致。
  - 未改的英文：来自 takt CLI 的数据（任务名、等待原因、机器名、事件详情等）
    保持原样，那是上游输出的内容，不是本仓库的界面文案。
- `mod.json`：`title` → `Takt 机队`，三个 palette 条目的标题与 `words` 改中文，
  `args.mod` / `args.name` 改成 `musey-takt`。

## 依赖

面板本身是个壳，数据全靠本机的 `takt` CLI 出：

```sh
takt panel --json fleet      # 机队视图
takt panel --json accounts   # 账号视图
```

没装 `takt` 时面板会显示「加载不了 …」。装法：`brew install crmne/tap/takt`
（上游是第三方 tap，`brew install takt` 装到的是同名的另一个项目）。

## 安装

本仓库的 `install.sh` 会把它装到 `~/.config/herdr-app/mods/musey-takt/`，
并在 `layouts/musey.json` 的右面板栈里挂一个块：

```json
{ "id": "musey-takt", "type": "block", "content": { "mod": "musey-takt" } }
```

自检：

```sh
herdr-app check ~/.config/herdr-app/mods/musey-takt
```
