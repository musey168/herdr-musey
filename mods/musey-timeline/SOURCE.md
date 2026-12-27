# 来源与许可

思路抄自 [herunan/herdr-over9k](https://github.com/herunan/herdr-over9k) 的 `over9k-timeline`
（MIT，© herunan）：按 prompt 列出用时、输出 token、改的文件、跑的命令和回复开头，新的在前。

- 数据源不是 Claude Code 的 transcript，而是本仓库 `codex/hooks/event-bridge.js` 写的
  `~/.config/herdr-app/data/musey-hooks/events.jsonl`（对应关系见 `lib/timeline.js`）：
  `UserPromptSubmit` 开一轮，`PostModelRequest` 累加输出 token，`PreToolUse` 数工具/命令/改的文件，
  `Stop` / `Interrupt` 收尾。
- 只显示当前聚焦终端对应的 Codex 会话；不读屏幕、不改任何数据。
- 界面样式跟随 `mods/musey-approvals`，文案简体中文。
