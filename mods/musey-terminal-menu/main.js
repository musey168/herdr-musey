// 终端右键菜单（布局 root 的 "terminal_menu"）。基于 Herdr 官方 menu（0.1.21）
// 的窗格段克隆，保留全部原有动作，另加两项：
//   - 发给 Codex 会话…：选中文本（没选区就取屏幕最后几行）→ musey-codex-send
//   - 新建待办：选中文本（没选区就留空）→ musey-quick 快速加待办浮层
// 动作永远针对右击的那个终端（props().target.terminal / pane），不跟着焦点走。
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, keys, window, terminals, panes, focused, terminalRows } from "herdr";
import { SCREEN_LINES, rowsText, selectionBounds, selectionText } from "./lib/selection.js";

const SEND_WIDTH = 560;
const SEND_HEIGHT = 440;
const QUICK_WIDTH = 560;
const QUICK_HEIGHT = 172;

function targetOf(p) {
  const tg = p?.target ?? {};
  return { pane: tg.pane ?? null, terminal: tg.terminal ?? null };
}

// 右击终端的选区：focused() 描述接收 terminal 命令的那个终端，优先用它；
// 点的是别的终端时退回 terminals() 里该地址的 selection。
function selectionOf(terminal) {
  const f = focused();
  if (f && f.terminal === terminal && f.selection) return f.selection;
  return terminals().find((t) => t.address === terminal)?.selection ?? null;
}

// 取终端里的文字：有选区就按选区切片；screen 为真且没选区时，读屏幕最后 SCREEN_LINES 行。
function readText(terminal, { screen = false } = {}) {
  if (!terminal) return "";
  const box = selectionBounds(selectionOf(terminal));
  if (box) {
    const count = Math.min(128, box.end.row - box.start.row + 1);
    const read = terminalRows(terminal, box.start.row, count);
    if (read) return selectionText(read.rows, box.start.col, box.end.col);
  }
  if (!screen) return "";
  const probe = terminalRows(terminal, 0, 1);
  if (!probe || !probe.total) return "";
  const from = Math.max(0, probe.total - SCREEN_LINES);
  const read = terminalRows(terminal, from, probe.total - from);
  return read ? rowsText(read.rows) : "";
}

function items(p) {
  const tg = targetOf(p);
  const all = terminals();
  const term = all.find((t) => t.address === tg.terminal);
  const parent = term?.parent && all.find((t) => t.address === term.parent);
  const toProgram = term?.labels?.["herdr.right-click"] === "program";
  const inTab = panes().some((pane) => pane.pane === tg.pane);
  return [
    ...(inTab
      ? [
          { label: "重命名", command: "pane.rename", args: { pane: tg.pane } },
          { label: "向右拆分", command: "pane.split", args: { direction: "right", pane: tg.pane } },
          { label: "向下拆分", command: "pane.split", args: { direction: "down", pane: tg.pane } },
          { label: "放大", command: "pane.zoom", args: { pane: tg.pane } },
        ]
      : []),
    ...(term
      ? [
          {
            label: toProgram ? "使用 Herdr 右键菜单" : "把右键发给程序",
            command: "terminal.right_click",
            args: { terminal: term.address, to: toProgram ? "menu" : "program" },
          },
        ]
      : []),
    ...(parent ? [{ label: `退回 ${parent.name || parent.address}`, command: "terminal.park", args: { terminal: term.address } }] : []),
    { label: "发给 Codex 会话…", action: "send-codex", icon: "mods/musey-codex/codex.svg", sep: true },
    { label: "新建待办", action: "new-todo", icon: "mods/musey-todo/todo.svg" },
    ...(inTab ? [{ label: "关闭 pane", command: "pane.close", args: { pane: tg.pane }, sep: true }] : []),
  ];
}

function iconOf(it) {
  if (it.icon) return it.icon;
  const name =
    it.command === "pane.close"
      ? "x"
      : it.command === "pane.rename"
        ? "square-pen"
        : it.command === "pane.split"
          ? it.args?.direction === "down"
            ? "panel-bottom"
            : "panel-right"
          : it.command === "pane.zoom"
            ? "square"
            : "terminal";
  return `mods/musey-zh-workspace-chrome/${name}.svg`;
}

function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

// 右侧的快捷键提示；自定义动作只看有没有绑定。
function shortcutOf(it) {
  const mac = window()?.platform === "macos";
  if (it.action === "new-todo") {
    return formatShortcut(keys().find((b) => b.section === "global" && b.action === "mod.open:musey-quick")?.keys, mac);
  }
  if (it.action) return "";
  const value = it.args && Object.values(it.args)[0];
  const k = keys().find((b) => b.section === "global" && (b.action === it.command || b.action === `${it.command}:${value}`));
  return formatShortcut(k?.keys, mac);
}

export default class TerminalMenu extends View {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(i, cx) {
    const p = props() ?? {};
    const it = items(p)[i];
    if (!it) return;
    const tg = targetOf(p);
    if (it.action === "send-codex") {
      const text = readText(tg.terminal, { screen: true });
      const cwd = terminals().find((t) => t.address === tg.terminal)?.cwd ?? focused()?.cwd ?? null;
      closeOverlay(p.overlay);
      openOverlay({ mod: "musey-codex-send", kind: "dialog", width: SEND_WIDTH, height: SEND_HEIGHT, props: { text, cwd } });
      return;
    }
    if (it.action === "new-todo") {
      const text = readText(tg.terminal);
      closeOverlay(p.overlay);
      openOverlay({ mod: "musey-quick", kind: "popup", width: QUICK_WIDTH, height: QUICK_HEIGHT, props: { text } });
      return;
    }
    closeOverlay(p.overlay);
    run(it.command, it.args);
  }

  render(cx) {
    const t = theme();
    const list = items(props());
    if (this.at >= list.length) this.at = 0;
    return v_flex()
      .id("terminal-menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(
        list.map((it, i) =>
          v_flex()
            .when(Boolean(it.sep), (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .child(
              h_flex()
                .id(`tm-${i}`)
                .h(31)
                .px(8)
                .gap(9)
                .rounded(7)
                .items_center()
                .justify_between()
                .text_color(t.foreground)
                .when(i === this.at, (el) => el.bg(t.selected))
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => this.choose(i, cx))
                .child(svg(iconOf(it)).size(14).flex_none().text_color(t.muted))
                .child(div().flex_1().child(it.label))
                .child(div().text_size(11).text_color(t.dim).child(shortcutOf(it))),
            ),
        ),
      );
  }
}
