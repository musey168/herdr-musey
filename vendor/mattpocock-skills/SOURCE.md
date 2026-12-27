# mattpocock-skills 快照

- 上游：https://github.com/mattpocock/skills
- 本机原址：`~/.codex/plugins/cache/mattpocock/mattpocock-skills/1.3.2/`
- 版本：1.3.2（插件 `mattpocock-skills@mattpocock`，git revision `a4351dd7ce7ab86cc94a183efb05abaccbae2470`）
- 许可：MIT（见同目录 `LICENSE`）
- 快照日期：2026-12-28；去掉了 `.git/` 和机器相关的 `.codex-marketplace-install.json`

## 恢复

- 正常：`codex plugin add mattpocock-skills@mattpocock`（marketplace 已配在 `~/.codex/config.toml`）
- 上游没了：`codex plugin marketplace add <本目录的绝对路径>`（marketplace 名见 `.claude-plugin/marketplace.json` 的 `name`：`mattpocock`），
  再 `codex plugin add mattpocock-skills@mattpocock`
