# 来源：herdr-auto-title（Go 源码）

- **上游仓库**：https://github.com/kryptamine/herdr-auto-title
- **许可**：MIT（原文见同目录 `LICENSE`，Copyright (c) 2026 Alexander Satretdinov）
- **抄取版本**：`7a60a11`（2026-12-14）
- **抄取路径**：上游 `cmd/`、`internal/`、`go.mod`、`go.sum`

## 本地改动

无。Go 源码逐文件原样抄入，未改一个字节。

## 为什么这样做

- 二进制不入库（19.5 MB），由 `mods/musey-auto-title/install.sh` 在本目录
  `go build ./cmd/herdr-auto-title` 现编。
- Go 侧的用户可见输出（终端输出、日志、命令名）保持英文，不汉化；汉化只在
  JS mod 侧。

## 构建

```sh
cd vendor/herdr-auto-title
go build -o /tmp/herdr-auto-title ./cmd/herdr-auto-title
```

需要 Go 1.27+ 与 `go.sum` 里的模块（默认从 proxy.golang.org 拉取）。
