# 来源与设计参考

代码自研，只用了 Herdr mod 的公开接口（`hc get/read/send`、`tab.close`、`space.*`、`tab.*`、
`shared`）。归档的语义和边界参考了 Herdr 社区里几个做真归档的项目：

- https://github.com/yigitkonur/herdr-archive —— 记录目录、命令和 Claude 会话 id，关掉终端释放内存，
  恢复时 `claude --resume`；文档里写清了会丢 scrollback、分屏和正在跑的非 agent 进程。
- https://github.com/yavuzhansarmaz/herdr-archive —— 记录布局、目录、agent 会话 id 和命令；
  agent 正在 working 时拒绝归档。
- https://github.com/francocalvo/herdr-settle —— 先快照再关 workspace，恢复时跑
  `pi --session` / `claude --resume` / `codex resume`；working 或 blocked 时拒绝。

没有复制这些项目的代码，只沿用了它们验证过的行为约定。
