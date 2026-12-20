# Takt 面板放最右独立一列，不塞进右侧面板栈

## 背景

`mods/musey-takt` 是 Takt 上游自带的 Herdr 面板（机队 + 账号），抄来后要挂在 `musey` 布局里。
布局里已有一个右侧面板栈 `panel-body`（文件 / 变更 / 机器资源 / 定时任务），宽度 368px。

先按「同一个栈里多一个页签」的做法试过：

```json
{ "id": "musey-takt", "type": "block", "content": { "mod": "musey-takt" } }
```

实测（独立 home 起实例截图）：Takt 面板自己的表头（logo + 机队/账号页签）画在栈的页签行
位置上，**把「文件 / 变更 / 机器资源 / 定时任务」那一行盖住了**，切回别的面板的入口没了。

## 决定

- Takt 面板作为**根行的第三个子块**（最右一列，354px，可拖宽 260~800），
  与左侧栏、工作区并列，不进 `panel-body` 栈。
- 块 id 固定为 `musey-takt`，内容 `{"mod": "musey-takt"}`。
  固定 id 是为了让 Takt 面板自带的「Takt 侧栏」浮层能认出来：它按 id 找这个块，
  给「移除 / 切换显示 / 从侧栏移除」三个按钮。
- `cmd-shift-t` 用 `layout.toggle {"id":"musey-takt"}` 开关这一列。

## 后果

- 工作区宽度少 354px，窗口窄的时候主区会挤；嫌挤就 `cmd-shift-t` 关掉，或拖分隔条调窄。
- 换来右面板栈的页签行不被盖住，机器资源、定时任务这些照常用。
- Takt 面板的浮层（`mod.open`）在这个布局里可用：实测能显示「取消 / 切换显示 / 从侧栏移除」。

## 附带决定：AGPL 上游怎么抄

Takt 上游是 AGPL-3.0，本仓库第一次引入 copyleft 代码。处理办法：

- 抄的只有面板（`extensions/herdr/desktop/mods/takt/`），Go 主体不 vendor、不改写。
- `mods/musey-takt/` 里保留上游 `LICENSE`（AGPL-3.0 全文）、`NOTICE`（署名与改动说明）、
  `SOURCE.md`（来源提交与逐条改动），满足 AGPL 的署名与源码可得要求。
- 上游 mod id 是 `takt`，本仓库用 `musey-takt`（图标路径、侧栏布局块 id 都写死了名字，
  换 id 必须同步改这三处）。只改文案与 id，不改逻辑。
- 上游 CLI 用 `brew install crmne/tap/takt` 装；`brew install takt` 是同名的另一个项目。
