# vendor/ 外部资产台账

这里存**外部开源资产在本机的快照**：上游删库、断网或换机器时，照着这里能装回去。
每项带 `SOURCE.md`（上游、版本、commit、许可）。二进制和大件只记版本与重装方式，不入库。

## 已入库的快照

| 目录 | 是什么 | 版本 | 上游 | 许可 |
| --- | --- | --- | --- | --- |
| `mattpocock-skills/` | mattpocock 的 39 个工程 skill（插件 `mattpocock-skills@mattpocock`） | 1.3.2（`a4351dd`） | https://github.com/mattpocock/skills | MIT |
| `herdr-skills/` | `herdr-app`、`herdr-core` 的 `SKILL.md` | herdr-core 0.1.23 / herdr-app 0.1.21 | https://github.com/herdrdev/herdr-core · herdrdev/herdr-app | Apache-2.0 |
| `ego-browser-skill/` | `ego-browser` skill | Ego lite 0.6.5.39 | 本机 `/Applications/ego lite.app` 内置 | 未声明 |
| `herdr-auto-title/` | 标签自动改名 mod 的 Go 源码 | 见该目录 `SOURCE.md` | — | 见该目录 `LICENSE` |

## 只记版本、不入库的（二进制 / 大件）

| 资产 | 版本 | 来源 / 重装 |
| --- | --- | --- |
| Herdr.app（含 24 个官方 mod） | 0.1.21 | herdr.dev 安装包 |
| herdr-core（`hc`） | 0.1.23 | https://github.com/herdrdev/herdr-core 发布 |
| herdr-app CLI | 0.1.21 | 随 Herdr.app |
| Codex CLI | codex-cli 0.180.0 | Codex 自身安装 |
| `gh-axi` | 0.1.58 | `npm i -g gh-axi` |
| `chrome-devtools-axi` | 0.1.46 | `npm i -g chrome-devtools-axi` |
| `tasks-axi` | 0.2.6 | `npm i -g tasks-axi` |
| `quota-axi` | 0.1.77 | `npm i -g quota-axi` |
| `lavish-axi` | 0.1.104 | `npm i -g lavish-axi` |
| `bailian-cli` | 2.25.0 | `npm i -g bailian-cli` |
| `treehouse` | v3.1.8 | firstmate 依赖，https://github.com/kunchenguid/treehouse |
| `terminal-notifier` | 3.1.0 | `brew install terminal-notifier`（`install.sh` 拷成 `~/Applications/Herdr Notify.app`） |
| Go 工具链 | go1.27.5 | `brew install go`（只编译 `vendor/herdr-auto-title` 用） |
| firstmate | commit `edd45d8` | 镜像 https://github.com/musey168/firstmate （上游 kunchenguid/firstmate，MIT） |
| Ego lite | 0.6.5.39 | `/Applications/ego lite.app` |
