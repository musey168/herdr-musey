# 来源与许可

自研（项目 TODO.md 同步一处抄用了 over9k-todo 的代码，见下）。设计参考了 Herdr 社区里几个待办 mod 的做法：

- `herunan/herdr-over9k`（MIT）的 `over9k-todo`：自然语言截止、`#project`、收件箱式列表。
- `YOIMIYA66/herdr-kanban`（MIT）：优先级、标签、搜索、归档浏览器、撤销。
- `alex-roc/herdr-taskr`（MIT）：今天 / 即将到来的分组、到期提醒。
- `martinkozle/herdr-corral`（MIT）：把任务挂到 agent、完成后人工确认。
- `SuperLuckAo/herdr-todos`（MIT）：搜索、评论、归档恢复、agent 完成后人工确认。

实现完全独立：数据存 `~/.config/herdr-app/data/musey-todo/tasks.json`，
逻辑在 `lib/todo.js`（纯函数，`node --test` 可跑），界面在 `main.js`。

**项目 TODO.md 同步**（`lib/todomd.js`，抄用 `herunan/herdr-over9k`，MIT，© herunan）：
`over9k-todo` 的 `fileItems()` 解析和 `todo-cross.py` 的勾选逻辑，取最小切片——
把项目 `TODO.md` 的未完成条目作为建议列在待办面板里，一键加入待办；
待办勾上 / 取消时，同名 checkbox 行跟着变。只勾选，不新建或删除 `TODO.md` 的行。
