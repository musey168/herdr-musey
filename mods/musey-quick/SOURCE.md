# 来源与许可

自研浮层，未复制第三方代码。

`lib/todo.js` 里 `parseQuickAdd`、`addTask`、`normalizeStore`、`emptyStore`、
`dueLabel`、`newId` 从同仓库 `mods/musey-todo/lib/todo.js` 复制一份
（Herdr mod 之间不能 import）。上游改动时同步这两份；数据文件是同一个
`~/.config/herdr-app/data/musey-todo/tasks.json`，字段完全一致。
