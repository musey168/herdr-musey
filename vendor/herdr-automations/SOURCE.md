# 来源与许可

- 上游仓库：https://github.com/DnzzL/herdr-automations（MIT，见本目录 `LICENSE`，Copyright (c) 2026 Thomas Legrand）
- 上游版本：`dbb3e7d release: v0.15.0`（`herdr-plugin.toml` 的 `version = "0.15.0"`）
- 抄用范围：上游仓库根目录的 Go 源码，原样抄入
  - `main.go`、`main_test.go` ← 上游同名文件
  - `internal/` ← 上游 `internal/` 整个目录（api / cleanup / config / daemon / detach / hc / herdr / history / host / hostpath / notify / pane / runner / schedule / service / shim / wizard）
  - `go.mod`、`go.sum` ← 上游同名文件（module `github.com/DnzzL/herdr-automations`，go 1.26）
  - `README.md` ← 上游同名文件，末尾追加「本仓库里的安装方式」一节
  - `LICENSE` ← 上游 MIT 许可证原文
- **没有抄**：`scripts/install.sh`（上游版走 GitHub Release 预编译二进制）、`herdr-plugin.toml`、`skills/`、`docs/`、`automations.example.yaml`、`devenv.*`

## 本地改动

- 新增 `install.sh`：现编二进制 + 软链面板与 CLI（上游的安装脚本不抄，因为我们要本地现编）
- `README.md` 末尾追加「本仓库里的安装方式（本地改动）」一节
- Go 源码本身零改动：命令行输出与帮助保持英文，不汉化

## 编译

```sh
cd vendor/herdr-automations
go build -o bin/herdr-automations .   # 二进制不入库（.gitignore）
```

本机实测：`go version go1.27.5 darwin/arm64` → 产物 7,311,938 字节，`--help` 正常输出。
