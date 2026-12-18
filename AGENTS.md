# herdr-musey

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical roles: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.

## 工程铁律

本项目的开发铁律全文见 `docs/engineering-rules.md`（A 真实性 / B 意图表达与文档纪律 / C 结构与熵 / D 性能 / E 交付与运维 / F 进度与地图 / G 拍板与自主决策 / H 参考项目复用）。它优先于本文件其它段落。

## 开发流程

每一次开发都走 firstmate（编排人力）+ mattpocock 技能（定方法）：会话开始跑 `fm-session-start.sh`，项目写操作交给船员 worktree，交付前过 code-review。见 `docs/agents/firstmate-workflow.md`。

## 界面语言

所有用户可见文案一律简体中文；技术专用术语保留英文不译：agent、worktree、branch、prompt、PR、issue、session、space、tab、pane、repo、commit、diff、token、provider。

Herdr.app 自身的界面也要中文化：官方 mod 是 JS，克隆进本仓库改自己的副本（`mods/musey-zh/`），用布局接管，避免 app 升级把汉化冲掉。编译进 Rust 的 chrome（窗口按钮、应用菜单）无法汉化，接受英文。

## 合并授权

captain 已授予常驻合并权：本仓库的 PR 由代理直接复核并合并（firstmate 项目注册为 `[direct-PR +yolo]`），无需再逐个请 captain 点头。合并前仍要自己复核 diff 与验收证据。
