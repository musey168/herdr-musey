# 只用 herdr-app mod 形态，不用 herdr 运行时插件形态

社区项目分两种扩展形态：桌面 App 侧的 JavaScript mod，和 herdr 运行时的插件（`herdr-plugin.toml` + Rust/Go 二进制）。
本项目只取前者，因为本机 herdr-core 是 0.1.23，没有 `plugin` 子命令，插件形态在本机装不了；
只有 App mod 能立刻安装、立刻验证、立刻卸载。

代价：reviewr、annotate、file-viewer、nvim、gitview、radar、agent-usage、dagr、herdr-plus、spreader、herdr-sidebar
这些项目的运行时插件版本我们用不了，只能看它们 App 侧那份或读思路自己写。
