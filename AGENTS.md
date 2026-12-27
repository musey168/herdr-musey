# musey-workbench

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, managed with the `gh` CLI.

### Triage labels

Five canonical roles: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.

### Domain vocabulary

The repository vocabulary lives in the root `GLOSSARY.md`.

## 工程约束

- 以真实命令输出和真机运行结果验收，没跑过不说完成。
- 复用现成方案；抄用代码时标注来源与许可。
- 改代码保持最小范围，交付前复核实际 diff。

## 界面语言

所有用户可见文案一律简体中文；技术专用术语保留英文不译：agent、worktree、branch、prompt、PR、issue、session、space、tab、pane、repo、commit、diff、token、provider。

Herdr.app 自身的界面也要中文化：官方 mod 是 JS，克隆进本仓库改自己的副本（`mods/musey-zh/`），用布局接管，避免 app 升级把汉化冲掉。编译进 Rust 的 chrome（窗口按钮、应用菜单）无法汉化，接受英文。

## 合并授权

本仓库的 PR 由代理直接复核并合并，无需逐个确认；合并前仍要自己复核 diff 与验收证据。
