# herdr-musey

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical roles: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.

## 开发流程

每一次开发都走 firstmate（编排人力）+ mattpocock 技能（定方法）：会话开始跑 `fm-session-start.sh`，项目写操作交给船员 worktree，交付前过 code-review。见 `docs/agents/firstmate-workflow.md`。
