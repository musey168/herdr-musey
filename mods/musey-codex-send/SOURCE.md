# 来源与许可

自研对话框，未复制第三方代码。

`lib/queue.js` 和 `lib/queue.test.js` 从同仓库 `mods/musey-todo/lib/queue.js`
复制一份（Herdr mod 之间不能 import）：校验 thread UUID、拼 `codex queue` 参数、
解析执行结果。会话列表走 `musey-codex/lib/codex_sessions.py`（同仓库另一个 mod 的脚本，
按路径 exec，不 import）。
