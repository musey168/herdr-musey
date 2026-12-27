// 收件箱：T3 Code 的 Inbox 风，注意力优先。
// 置顶的、等你处理的（需要你 / 已完成）排在上面；干活的收进「进行中」；
// 「已收起」用 Herdr 自己的 tab.settle（还在跑，点一下就回来）；「已归档」还是 musey-archive。
// 参考 pingdotgg/t3code 的 Sidebar.tsx、threadList.ts、threadInbox.ts（MIT）。

import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, setAgentOrder, openOverlay } from "herdr";
import { duration } from "./tree.js";

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

// 「需要你」的具体说法：终端报告里带了 permission / question 就说细一点。
function attentionKind(a, termByAddr) {
  const k = termByAddr.get(a.address);
  const report = k?.report?.state === k?.status ? k.report : null;
  const kind = report?.kind;
  return kind === "permission" ? "需要审批" : kind === "question" ? "需要输入" : "需要你";
}

export class InboxView {
  constructor(cx, tree, persist) {
    this.tree = tree;
    this.persist = persist;
    this.hovered = null; // 悬停的卡片（address）或已收起行（tab:<id>）
    this.activeAt = -1; // 正在看的代理卡在列表里的下标，滚动跟随用
    this.bottomRows = []; // 固定在侧栏底部（不随列表滚）的行：其他机器、已归档
    this.workOpen = localStorage.getItem("inbox.working.open") === "1";
    this.settledOpen = localStorage.getItem("inbox.settled.open") === "1";
  }

  save(key, on) {
    if (this.persist) localStorage.setItem(key, on ? "1" : "0");
  }

  // 空间色块：默认是一个小方块，没开「首字母」时也不占地方。
  mark(t, spaceId, size, ctx) {
    const fill = ctx.fill(spaceId);
    if (ctx.letters) {
      const name = ctx.spaceById.get(spaceId)?.name ?? "";
      return h_flex().size(size).flex_none().rounded(4).bg(fill).items_center().justify_center()
        .text_size(size * 0.52).font_bold().text_color("#ffffff").child([...name][0]?.toUpperCase() ?? "?");
    }
    return h_flex().size(size).flex_none().items_center().justify_center()
      .child(div().size(9).rounded(3).bg(fill));
  }

  label(t, text) {
    return h_flex().h(28).px(16).flex_none().items_center().text_size(11).font_medium().text_color(t.dim).child(text);
  }

  shelfHeader(t, id, label, count, open, toggle) {
    return h_flex().id(id).h(32).mx(2).px(8).gap(8).flex_none().items_center().rounded(6)
      .text_size(12).font_medium().text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        toggle();
        cx.notify();
      })
      .child(div().flex_1().child(label))
      .child(div().font_normal().child(String(count)))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none());
  }

  // 卡片右上角的样子：状态 / 多久没变；悬停时换成操作按钮。
  pill(t, a, when, startedAt, kind) {
    const now = this.tree.now;
    if (a.status === "working") {
      return h_flex().flex_none().gap(4).items_center().text_size(12).font_medium().text_color(t.working)
        .child(svg("mods/musey-zh-sheet-side/pinwheel.svg").size(14).flex_none().text_color(t.working).spin(900))
        .child("进行中")
        .child(div().font_normal().text_color(t.dim).child(duration(Math.max(0, now - startedAt))));
    }
    if (a.status === "blocked") {
      return h_flex().flex_none().gap(4).items_center().text_size(12).font_medium().text_color(t.blocked)
        .child(div().size(14).rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().flex().items_center().justify_center().child("!"))
        .child(kind);
    }
    if (a.status === "done") {
      return h_flex().flex_none().gap(4).items_center().text_size(12).font_medium().text_color(t.done)
        .child(svg("mods/musey-zh-sheet-side/pinwheel-done.svg").size(13).flex_none().text_color(t.done))
        .child("已完成");
    }
    return div().flex_none().text_size(12).text_color(t.dim).child(when ? duration(Math.max(0, now - when)) : "");
  }

  pinButton(t, a) {
    return div().id(`inbox-pin-${a.address}`).size(20).flex_none().rounded(5).flex().items_center().justify_center()
      .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(a.pinned ? "取消置顶" : "置顶")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run("terminal.pin", { terminal: a.address, pinned: !a.pinned });
        this.hovered = null;
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/${a.pinned ? "pin-off" : "pin"}.svg`).size(13).flex_none());
  }

  settleButton(t, a) {
    return h_flex().id(`inbox-settle-${a.address}`).h(20).px(6).flex_none().gap(4).items_center().rounded(6).cursor_pointer()
      .text_size(12).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip("收起：从列表里拿开，还在跑；点它或在「已收起」里点回来")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.hovered = null;
        run("tab.settle", { id: a.tab });
        cx.notify();
      })
      .child(svg("mods/workspace-chrome/check.svg").size(13).flex_none())
      .child("收起");
  }

  // 一张卡片：第一行 space + 状态，第二行标题，有分支就第三行。
  card(t, a, ctx) {
    const tree = this.tree;
    const st = a.status;
    const on = a.focused;
    const hover = this.hovered === a.address;
    const title = tree.nameOf(a);
    const when = a.since || tree.since(a) || 0;
    const tab = tree.tabOf(a);
    const startedAt = tab?.working_since ?? when;
    const space = ctx.spaceById.get(a.space);
    const branch = space?.branch ?? null;
    const machine = space?.machine ?? (a.address.includes("/") ? a.address.split("/")[0] : null);
    const subs = tree.helpersFor.get(a.address) ?? [];
    const leads = on || st === "blocked" || st === "done";
    const busy = st === "working" || st === "blocked";
    const pic = a.program?.icon ? (a.program.tint
      ? svg(a.program.icon).size(14).flex_none().text_color(t.dim)
      : image(a.program.icon).w(14).h(14).flex_none()) : null;
    const controls = h_flex().flex_none().gap(2).items_center()
      .child(this.pinButton(t, a))
      .when(!busy, (el) => el.child(this.settleButton(t, a)));
    return v_flex()
      .id(`card-${a.address}`)
      .px(8).py(8).flex_none().rounded(6)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(st === "working" && !on && !hover, (el) => el.opacity(0.7))
      .cursor_pointer()
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "musey-zh-menu", kind: "popup", width: 210, props: { tab: "tab", target: { id: a.tab, space: a.space } } });
      })
      .on_hover((isOn, cx) => {
        if (isOn) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .child(h_flex().h(20).gap(6).items_center().text_size(12).text_color(t.dim)
        .child(this.mark(t, a.space, 16, ctx))
        .child(div().flex_1().min_w(0).truncate().child(a.space_name || space?.name || ""))
        .when(Boolean(machine), (el) => el.child(svg("mods/workspace-chrome/server.svg").size(12).flex_none().tooltip(machine)))
        .when(hover, (el) => el.child(controls))
        .when(!hover, (el) => el.child(this.pill(t, a, when, startedAt, st === "blocked" ? attentionKind(a, ctx.termByAddr) : null))))
      .child(h_flex().h(20).mt(4).gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(14).when(leads, (el) => el.font_medium())
          .text_color(leads || hover ? t.foreground : t.muted).child(title))
        .when(subs.length > 0, (el) => el.child(tree.fold(t, a, subs)))
        .when(Boolean(pic), (el) => el.child(pic)))
      .when(Boolean(branch), (el) => el.child(h_flex().h(16).mt(2).gap(6).items_center().text_size(12).text_color(t.dim)
        .child(svg("mods/workspace-chrome/branch.svg").size(12).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).truncate().child(branch))));
  }

  // 已收起的一行：一个 tab 一行（tab.settle 收的是整个 tab）。
  settledRow(t, s, ctx) {
    const { tab, space, lead } = s;
    const label = lead ? this.tree.nameOf(lead) : (tab.name || "tab");
    const key = `tab:${tab.id}`;
    const hover = this.hovered === key;
    const when = tab.settled_at ?? 0;
    const open = () => {
      run("tab.unsettle", { id: tab.id });
      run("space.select", { id: space.id });
      run("tab.select", { id: tab.id });
    };
    return h_flex().id(`settled-tab-${tab.id}`).h(36).px(8).gap(10).flex_none().items_center().rounded(6)
      .hover((s2) => s2.bg(t.hover))
      .cursor_pointer()
      .on_click(open)
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "musey-zh-menu", kind: "popup", width: 210, props: { tab: "tab", target: { id: tab.id, space: space.id } } });
      })
      .on_hover((isOn, cx) => {
        if (isOn) this.hovered = key;
        else if (this.hovered === key) this.hovered = null;
        cx.notify();
      })
      .child(div().opacity(0.55).child(this.mark(t, space.id, 16, ctx)))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(hover ? t.foreground : t.muted).child(label))
      .when(hover, (el) => el.child(h_flex().id(`unsettle-${tab.id}`).h(20).px(6).flex_none().gap(4).items_center().rounded(6)
        .text_size(11.5).text_color(t.muted).hover((s2) => s2.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .tooltip("取消收起")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.hovered = null;
          run("tab.unsettle", { id: tab.id });
          cx.notify();
        })
        .child(svg("mods/workspace-chrome/chevron-left.svg").size(12).flex_none())
        .child("取消收起")))
      .when(!hover, (el) => el.child(div().flex_none().text_size(12).text_color(t.dim).child(when ? duration(Math.max(0, this.tree.now - when)) : "")));
  }

  rows(t, ctx) {
    const tree = this.tree;
    const now = tree.now;
    const all = tree.list ?? [];
    const when = (a) => a.since || tree.since(a) || 0;
    const settledTabs = new Set();
    for (const s of ctx.sp) for (const tab of s.tabs) if (tab.settled) settledTabs.add(tab.id);
    const inSettled = (a) => settledTabs.has(a.tab);

    const pinned = tree.pinned.filter((a) => !inSettled(a));
    const rest = all.filter((a) => !a.pinned && !inSettled(a));
    const byRecent = (x, y) => when(y) - when(x) || y.seq - x.seq;
    // 等你处理的先来：需要你 > 已完成 > 空闲，同一档里最近回来的在前。
    const byCard = (x, y) => Number(y.status === "blocked") - Number(x.status === "blocked") || byRecent(x, y);
    const active = rest.filter((a) => a.status !== "working").sort(byCard);
    const working = rest.filter((a) => a.status === "working").sort((x, y) =>
      (tree.tabOf(y)?.working_since ?? when(y)) - (tree.tabOf(x)?.working_since ?? when(x)) || byRecent(x, y));

    const out = [];
    this.activeAt = -1;
    const pushCard = (a) => {
      if (a.focused) this.activeAt = out.length;
      out.push(this.card(t, a, ctx));
      const subs = tree.helpersFor.get(a.address) ?? [];
      if (tree.folded.has(a.address)) return;
      for (const s of subs) out.push(tree.subRow(t, s));
    };

    if (pinned.length) {
      out.push(this.label(t, "置顶"));
      for (const a of pinned) pushCard(a);
    }
    for (const a of active) pushCard(a);
    if (!all.length) {
      out.push(v_flex().px(8).py(24).gap(4).items_center().text_center().text_size(12).line_height("18px").text_color(t.dim)
        .child("还没有代理。代理上报状态后会出现在这里。"));
    }

    // 底部架子：够高时贴底（中间留空），内容长了就自然往下排。
    const shelves = [];
    if (working.length) {
      shelves.push(this.shelfHeader(t, "inbox-working", "进行中", working.length, this.workOpen, () => {
        this.workOpen = !this.workOpen;
        this.save("inbox.working.open", this.workOpen);
      }));
      // 折叠时也让正在看的那个露出来。
      const shown = this.workOpen ? working : working.filter((a) => a.focused);
      for (const a of shown) {
        if (a.focused) this.activeAt = out.length + shelves.length;
        shelves.push(this.card(t, a, ctx));
        const subs = tree.helpersFor.get(a.address) ?? [];
        if (!tree.folded.has(a.address)) for (const s of subs) shelves.push(tree.subRow(t, s));
      }
    }
    const settled = [];
    for (const s of ctx.sp) for (const tab of s.tabs) {
      if (!tab.settled) continue;
      const inside = all.filter((a) => a.tab === tab.id);
      const lead = inside.slice().sort((x, y) => (RANK[y.status] ?? 0) - (RANK[x.status] ?? 0) || when(y) - when(x))[0] ?? null;
      settled.push({ tab, space: s, lead });
    }
    settled.sort((x, y) => (y.tab.settled_at ?? 0) - (x.tab.settled_at ?? 0));
    if (settled.length) {
      shelves.push(this.shelfHeader(t, "inbox-settled", "已收起", settled.length, this.settledOpen, () => {
        this.settledOpen = !this.settledOpen;
        this.save("inbox.settled.open", this.settledOpen);
      }));
      const shown = this.settledOpen ? settled : settled.filter((r) => r.lead?.focused);
      for (const r of shown) shelves.push(this.settledRow(t, r, ctx));
    }
    // 固定在侧栏最底部：其他机器（连不上的留一行，不然它上面的 space 全不见了还不知道为什么）、已归档。
    const bottom = [];
    for (const m of ctx.machines ?? []) {
      if (!m.name || !m.state || m.state === "connected" || m.state === "loading") continue;
      bottom.push(h_flex().h(28).px(8).gap(8).flex_none().items_center().text_size(11.5).text_color(t.dim)
        .child(svg("mods/workspace-chrome/server.svg").size(13).flex_none())
        .child(div().flex_1().min_w(0).truncate().child(m.name))
        .child(div().child(ctx.stateText?.[m.state] ?? m.state)));
    }
    // 已归档永远是最后一个。
    bottom.push(...tree.shelf(t));
    this.bottomRows = bottom;

    out.push(...shelves);

    setAgentOrder([...pinned, ...active, ...working].map((a) => a.address));
    return out;
  }
}
