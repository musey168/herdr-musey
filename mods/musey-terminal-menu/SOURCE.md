# 来源与许可

基于 Herdr.app 官方 `menu` mod（0.1.21，中文副本见本仓库 `mods/musey-zh/menu/`）
的窗格段克隆：菜单结构、键盘导航、快捷键提示与图标逻辑照抄并保留原有动作
（重命名 / 拆分 / 放大 / 右键路由 / 退回父终端 / 关闭 pane）。许可见
`mods/musey-zh/LICENSE`（抄自 Herdr.app 的 LICENSE）。

## 本地改动

- 只保留终端右键用到的窗格段（`terminal_menu` 只传 `{tab: "pane", target}`）。
