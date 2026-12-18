# 来源：herdr-auto-title（JS mod）

- **上游仓库**：https://github.com/kryptamine/herdr-auto-title
- **许可**：MIT
- **抄取版本**：`7a60a11`（2026-12-14）
- **抄取路径**：上游 `mod/mods/auto-title/` 下的 `mod.json`、`main.js`、
  `service.js`、`install.sh`、`install.cmd`、`install.ps1`

## 本地改动

1. **用户可见文案中文化**：`main.js`、`service.js` 里弹窗上出现的按钮与提示
   文字改成简体中文。技术术语（agent、worktree、branch、prompt、PR、issue、
   session、space、tab、pane、repo、commit、diff、token）保留英文不译。
2. **`install.sh` 改为现编**：上游从 GitHub release 下载二进制并校验
   `SHA256SUMS`；本仓库改为从 `vendor/herdr-auto-title/` 用 `go build` 编译
   再执行 `desktop install`，二进制不入库。脚本对外协议不变（写 `$2/status`，
   成功为 `0`，失败为 `1` 加原因），所以 `service.js` 不用改。
3. **mod 目录名**：仓库里叫 `mods/musey-auto-title/`，安装到 Herdr 时仍放在
   `~/.config/herdr-app/mods/auto-title/`——Go 侧 `internal/desktop/releases.go`
   里的 `modName = "auto-title"` 写死了这个名字，改名会让「有新版本」的弹窗
   打不开；二进制名 `herdr-auto-title` 也保持上游不变。

Go 源码在 `vendor/herdr-auto-title/`，来源见那里的 `SOURCE.md`。
