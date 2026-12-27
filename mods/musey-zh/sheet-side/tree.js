// 项目树里的代理：每个 space 的代理挂在它那一行下面。
// 代理行从 musey-zh-agents 搬来（状态、耗时、置顶、helper 嵌套、已归档），
// 分组不再按「需要你 / 已完成 / 进行中 / 空闲」，而是跟着 space 走。

import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, terminals, panes, spaces, focused, run, shared, openOverlay, window } from "herdr";

export const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function agentTitle(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}

export function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1 分";
  if (m < 60) return `${m} 分`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} 小时` : `${Math.floor(h / 24)} 天`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function agentIcon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export class AgentTree {
  constructor(cx, persist) {
    this.persist = persist;
    this.hovered = null; // 悬停的 agent：露出置顶 / 归档按钮
    this.folded = new Set(); // 折叠了 helper 的 agent
    this.bySpace = new Map();
    this.pinned = [];
    this.listed = new Map(); // address -> agents() 里的状态
    this.helpersFor = new Map();
    this.eff = new Map(); // address -> 含 helper 的最紧急等级
    this.label = new Map();
    this.now = 0;
    try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    this.archiveOpen = localStorage.getItem("archiveOpen") === "1";
    if (persist) cx.timer.every(30000, (cx) => { if (window()?.visible && agents().length) cx.notify(); });
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    if (this.persist) localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  helpers(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.helpers(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  // A sub-agent without a pane isn't in agents(): its raw word, error counting as
  // blocked. It's never done: it reports to its parent, and the parent's done is the news.
  kidStatus(k) {
    if (this.listed.has(k.address)) return this.listed.get(k.address);
    const s = k.status;
    return s === "error" ? "blocked" : s === "done" ? "idle" : s;
  }

  // 每次渲染算一遍：labels、每个 space 里的代理（按紧急程度排序）、helper 树。
  prepare(collapsed) {
    const all = terminals();
    const raw = agents();
    const now = Date.now();
    this.now = now;
    this.listed = new Map(raw.map((a) => [a.address, a.status]));
    this.track(raw, now);
    this.helpersFor = new Map(raw.map((a) => [a.address, collapsed ? [] : this.helpers(all, a.address)]));
    const nested = new Set([...this.helpersFor.values()].flatMap((s) => s.map((k) => k.t.address)));
    const list = raw.filter((a) => a.pinned || !nested.has(a.address));
    const kidRank = (k) => { const s = this.kidStatus(k); return RANK[s === "done" ? "idle" : s] ?? 0; };
    this.eff = new Map(list.map((a) => [a.address,
      Math.max(this.rank(a), ...(this.helpersFor.get(a.address) ?? []).map((s) => kidRank(s.t)))]));
    const rankOf = (a) => this.eff.get(a.address) ?? 0;

    // What a row reads: the tab's name or the agent's own title; an automatic tab
    // number says nothing, so the program's name takes its place.
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap((s) => s.tabs).map((tab) => [tab.id, tab]));
    this.tabs = tabs;
    this.list = list;
    this.label = new Map(list.map((a) => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? agentTitle(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));

    const sort = (x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq;
    this.pinned = list.filter((a) => a.pinned).sort(sort);
    this.bySpace = new Map();
    for (const a of list) {
      if (a.pinned) continue;
      if (!this.bySpace.has(a.space)) this.bySpace.set(a.space, []);
      this.bySpace.get(a.space).push(a);
    }
    for (const arr of this.bySpace.values()) arr.sort(sort);
  }

  // 这个 space 里列出来的代理（不含置顶的，也不含折起来藏在别的代理下面的 helper）。
  listFor(spaceId) {
    return this.bySpace.get(spaceId) ?? [];
  }

  has(spaceId) {
    return this.listFor(spaceId).length > 0;
  }

  tabOf(a) {
    return this.tabs?.get(a.tab) ?? null;
  }

  // 这一行读什么：tab 名或代理自己的标题；自动编号的 tab 什么都不说明，就用程序名。
  nameOf(a) {
    const raw = this.label.get(a.address) ?? (a.title || a.program?.name || "");
    return /^\d+$/.test(raw) ? a.program?.name || raw : raw;
  }

  // 空间行右侧的计数：● 需要你、▶ 进行中、✓ 已完成。
  counts(spaceId) {
    const out = { blocked: 0, working: 0, done: 0 };
    for (const a of this.listFor(spaceId)) {
      const r = this.eff.get(a.address) ?? 0;
      if (r === RANK.blocked) out.blocked++;
      else if (r === RANK.working) out.working++;
      else if (r === RANK.done) out.done++;
    }
    return out;
  }

  status(t, a, compact = false) {
    if (a.status === "working") return svg("mods/musey-zh-sheet-side/pinwheel.svg").size(13).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("需要你");
    if (a.status === "idle") return svg("mods/musey-zh-sheet-side/pinwheel-ready.svg").size(12).mx(1).flex_none().text_color(t.idle ?? t.muted);
    if (a.status === "done") return svg("mods/musey-zh-sheet-side/pinwheel-done.svg").size(11).mx(1).flex_none().text_color(t.ansi1);
    return div().size(7).mx(3).flex_none().rounded(4).bg(t.dim + "00");
  }

  // The fold chevron of an agent's helpers; folded, the count too, colored by the most urgent one.
  fold(t, a, subs) {
    const sts = subs.map((s) => this.kidStatus(s.t));
    const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
    const open = !this.folded.has(a.address);
    return div()
      .id(`fold-${a.address}`)
      .h(18)
      .px(3)
      .gap(3)
      .flex()
      .items_center()
      .rounded(4)
      .text_size(11)
      .text_color(open ? t.dim : (t[top] ?? t.dim))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        open ? this.folded.add(a.address) : this.folded.delete(a.address);
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
      .when(!open, (el) => el.child(String(subs.length)));
  }

  // 悬停时才出现的置顶 / 归档按钮（代理行和并进 space 行的单代理共用）。
  controls(t, a) {
    const isPinned = a.pinned;
    const pin = div()
      .id(`pin-${a.address}`)
      .flex_none()
      .p(2)
      .rounded(4)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(isPinned ? "取消置顶" : "置顶")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run("terminal.pin", { terminal: a.address, pinned: !isPinned });
        // The row moves away from under the pointer, and no hover-out comes.
        this.hovered = null;
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
    const archive = div()
      .id(`arch-${a.address}`)
      .flex_none()
      .p(2)
      .rounded(4)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip("归档（关闭终端、释放内存，可随时恢复）")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.hovered = null;
        run(`musey-archive.archive-tab-${a.tab}`);
        cx.notify();
      })
      .child(svg("mods/workspace-chrome/archive.svg").size(13));
    return h_flex().flex_none().gap(2).items_center().child(pin).child(archive);
  }

  row(t, a, subs, indent = 0) {
    const pic = agentIcon(a.program, 16, t.foreground);
    // An agent on another machine (`vps/t7`) says which.
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    const when = this.since(a);
    const idle = a.status === "idle" && !a.focused;
    const name = this.nameOf(a);
    return h_flex()
      .id(`ag-${a.address}`)
      .pl(32 + indent)
      .pr(8)
      .h(30)
      .flex_none()
      .rounded(8)
      .items_center()
      .gap(8)
      .when(a.focused, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "musey-zh-menu", kind: "popup", width: 210, props: { tab: "tab", target: { id: a.tab, space: a.space } } });
      })
      .on_hover((on, cx) => {
        if (on) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .when(Boolean(pic), (el) => el.child(div().id(`agent-fold-${a.address}`)
        .when(subs.length > 0, (el) => el.on_click((_e, cx) => {
          cx.stop_propagation();
          this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
          cx.notify();
        })).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_color(idle ? t.muted : t.foreground).child(name))
      .when(Boolean(machine), (el) => el.child(div().text_size(10).text_color(t.dim).child(machine)))
      .when(subs.length > 0, (el) => el.child(this.fold(t, a, subs)))
      .when(this.hovered === a.address, (el) => el.child(this.controls(t, a)))
      .when(this.hovered !== a.address && Boolean(when), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(this.now - when))))
      .child(this.status(t, a));
  }

  subRow(t, s, indent = 0) {
    const k = s.t;
    const st = this.kidStatus(k);
    const pic = agentIcon(k.program, 14, t.foreground);
    const on = k.address === focused()?.agent;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(46 + indent)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s2) => s2.bg(t.hover))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : run("terminal.peek", { terminal: k.address })))
      .children(s.lines.map((l) => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), (el) => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, true));
  }

  rowsFor(spaceId, t, indent = 0) {
    const out = [];
    for (const a of this.listFor(spaceId)) {
      const subs = this.helpersFor.get(a.address) ?? [];
      out.push(this.row(t, a, subs, indent));
      if (this.folded.has(a.address)) continue;
      for (const s of subs) out.push(this.subRow(t, s, indent));
    }
    return out;
  }

  // 已置顶的代理：永远在最上面，不跟着 space 折叠。
  pinnedSection(t) {
    if (!this.pinned.length) return [];
    const head = h_flex()
      .id("tree-pinned")
      .px(16)
      .pt(6)
      .h(28)
      .flex_none()
      .gap(6)
      .items_center()
      .text_size(11)
      .font_medium()
      .text_color(t.dim)
      .child("已置顶");
    const rows = this.pinned.flatMap((a) => {
      const subs = this.helpersFor.get(a.address) ?? [];
      return [this.row(t, a, subs), ...(this.folded.has(a.address) ? [] : subs.map((s) => this.subRow(t, s)))];
    });
    return [head, ...rows];
  }

  // 「已归档」分区：放到最底下，读 musey-archive 的记录。
  shelf(t) {
    const archivedRaw = shared("musey.archive");
    const archived = Array.isArray(archivedRaw) ? archivedRaw : [];
    if (!archived.length) return [];
    const open = this.archiveOpen;
    const now = Date.now();
    return [v_flex()
      .flex_none()
      .child(h_flex()
        .id("archived-header")
        .h(32)
        .mx(2)
        .px(8)
        .gap(8)
        .flex_none()
        .items_center()
        .rounded(6)
        .text_size(12)
        .font_medium()
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          this.archiveOpen = !this.archiveOpen;
          if (this.persist) localStorage.setItem("archiveOpen", this.archiveOpen ? "1" : "0");
          cx.notify();
        })
        .child(div().flex_1().tooltip("已归档：终端已关闭、内存已释放；点开恢复会重新拉起并 resume 会话").child("已归档"))
        .child(div().font_normal().child(String(archived.length)))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none()))
      .when(open, (el) => el.child(v_flex()
        .id("archived-list")
        .max_h(232)
        .px(8)
        .pb(8)
        .gap(2)
        .overflow_y_scrollbar()
        .children(archived.map((it) => h_flex()
          .id(`archived-${it.id}`)
          .h(30)
          .px(8)
          .gap(8)
          .rounded(8)
          .flex_none()
          .items_center()
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .tooltip("点击恢复：重新打开终端并 resume 会话")
          .on_click(() => run(`musey-archive.restore-${it.id}`))
          .on_mouse_down("right", (_e, cx) => {
            cx.stop_propagation();
            openOverlay({ mod: "musey-zh-agents", kind: "popup", width: 180, height: 80, props: { archiveItem: it.id } });
          })
          .child(svg("mods/workspace-chrome/archive.svg").size(13).flex_none().text_color(t.dim))
          .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(it.title || it.tabName || ""))
          .when(Boolean(it.spaceNamed) && Boolean(it.spaceName), (el) => el.child(div().flex_none().max_w(70).truncate().text_size(10.5).text_color(t.dim).child(it.spaceName)))
          .when(it.at, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(duration(now - it.at))))))))];
  }
}
