# 来源：herdr-usage-limits（JS mod）

- **上游仓库**：https://github.com/nozikov/herdr-usage-limits
- **许可**：MIT（Copyright (c) 2026 Anton Nozikov，全文见同目录 `LICENSE`）
- **抄取版本**：`9d71b43`（2026-12-17）
- **抄取路径**：上游 `mods/usage-limits/` 下的 `main.js`、`mod.json`、`actions.js`、
  `providers/`、`lib/`、`io/`、`ui/`、`icons/`、`helpers/`（只取 MiniMax 用到的）
  每个文件首行标注了对应的上游文件路径。

## 本地改动

1. **只留 MiniMax 一个 provider**：删掉 claude / codex / agy / opencode / opencode-go / pi
   及其读本地会话文件的 helper；`providers/minimax.js` 按上游 `providers/pi.js` 的形状写
   （`parse(text, now)` + `default {id, name, icon, helper, parse}`）。
2. **数据直连 MiniMax 官方接口**：`helpers/minimax-quota.sh` 用 `curl` 调
   `backend/account/token_plan/remains_percent`（主）与 `v1/api/openplatform/coding_plan/remains`（兜底），
   计划名取 `charge/combo/cycle_audio_resource_package`。凭据只读
   `~/.config/magpie/plugin-auth.json` 的 `minimax-code.access`，不入库；取不到就报错，面板显示数据不可用。
3. **面板口径**：`percent` 一律是「剩余」百分比（上游是已用百分比），两个窗口：5 小时窗口、7 天窗口。
4. **界面中文化**：所有用户可见文案简体中文；技术术语保留英文。
5. **额度面板放左下角**：`ui/bar.js` 的 `.anchor("bottom_right")` 改 `bottom_left`，状态条内容左对齐。
6. **技术 id 沿用上游 `usage-limits`**：装到 Herdr 时目录名仍是 `mods/usage-limits`，
   共享键 `usage-limits.state` / `usage-limits.prefs` / `usage-limits.refresh` 不变，图标路径 `mods/usage-limits/icons/` 不变。
