# 来源与许可

自研，未复制任何第三方代码。

- 数据由本仓库 `codex/hooks/event-bridge.js` 在 Codex 的 `PermissionRequest` hook 里写入
  `~/.config/herdr-app/data/musey-approvals/pending/<id>.json`，本 mod 读它、写 `decisions/<id>.json`
  回给 hook；hook 再把 allow / deny 作为 Codex 的 hook 输出返回。
- 接口依据 Codex CLI 0.180.0 的 `PermissionRequest` hook schema
  （`permission-request.command.output`：`hookSpecificOutput.decision.behavior` = `allow` / `deny`）。
- 界面样式跟随 `mods/musey-todo` / `mods/musey-hooks`。
