# 来源与许可

抄用自 [stefanoginella/herdr-powertools](https://github.com/stefanoginella/herdr-powertools) 的 `packages/issues`
（Apache-2.0，© stefanoginella）。

- 取的最小切片：用 `gh` 读当前 repo 的 open issues → 按状态分组 → 展开正文 →
  「起 agent / 复制给 agent / 在 GitHub 打开」。
- 没抄的部分：GraphQL 的 `blockedBy` / sub-issue 关系、Priority/Area/Type 多种分组、
  写 GitHub 的操作（改 label、改标题/正文）、键盘导航与右键菜单。
- 原来的 `data.js` 用一条 GraphQL 查询；这里改成 `gh issue list --json` 一次拿全，
  分组只看 label（`blocked` / `in progress` 等常见写法），优先级用 `priorityOf` 认 P0–P3 和常见词。
- 图标 `issues.svg`、`refresh.svg` 直接来自上游（Apache-2.0）。
- 界面文案简体中文，样式跟随 `mods/musey-approvals`。
