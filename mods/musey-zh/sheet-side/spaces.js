// Workspace spaces adapted from Herdr's shipped spaces mod, turned into a space tree:
// worktrees sit under their checkout, and each space carries its agents below it.
// One agent is written into the space's own row ("space · agent"); two or more fold
// under a chevron with counts (needs you / working / done). A quiet space greys out.
// Grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind.
// Click to switch, right-click for its menu, drag to reorder.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, spaces, machines, panes, run, openOverlay, exec, hc, shared, setShared, setAgentOrder, watchFolder, window, checking, layoutOptions } from "herdr";
import { AgentTree, duration } from "./tree.js";
import { InboxView } from "./inbox.js";

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
export function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

function spaceLocations(sp, ps) {
  const spaceByTab = new Map();
  const cwdBySpace = new Map();
  for (const s of sp) for (const tab of s.tabs ?? []) spaceByTab.set(tab.id, s.id);
  // Pane order decides the first live folder, even for a space with multiple tabs.
  for (const pane of ps) {
    const id = spaceByTab.get(pane.tab);
    if (id && pane.cwd && !cwdBySpace.has(id)) cwdBySpace.set(id, pane.cwd);
  }
  const locations = sp.map(s => {
    const machine = s.machine ?? null;
    const cwd = cwdBySpace.get(s.id) ?? s.folder;
    return { machine, cwd, key: JSON.stringify([machine, cwd]) };
  });
  return { spaceByTab, locations };
}
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
// 项目树里，项目行下面的 space 行缩进多少。
const PROJECT_INDENT = 16;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

export const PALETTE = [
  ["ansi6", "青色"], ["ansi3", "黄色"], ["ansi4", "蓝色"],
  ["ansi5", "品红"], ["ansi2", "绿色"], ["ansi1", "红色"],
];
export const DEFAULT_COLOR = PALETTE[0][0];
// A machine's state, as the list shows it.
const STATE_TEXT = {
  connected: "已连接", disconnected: "已断开", needs_login: "需要登录",
  asleep: "休眠", unreachable: "不可达", loading: "连接中", temporary: "临时",
};
// A colored square with the space's first letter, or its leading emoji. Theme colors can be
// too pale under a letter, so color names map to one strong color per hue, light and dark alike.
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const lettersOn = () => layoutOptions().space_marks === "letter";
// The color a space shows: the swatches in its menu use the same one.
export const markFill = (t, color) => lettersOn() && STRONG[color ?? DEFAULT_COLOR] || colorFill(t, color);
const luminance = hex => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const letterMark = (name, fill, size, text) => h_flex().size(size).flex_none().rounded(5).bg(fill)
  .items_center().justify_center().text_size(text).font_bold()
  // White on the strong colors; on a custom color, whichever of white or near-black reads better.
  .text_color(/^#[0-9a-f]{6}$/i.test(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18 ? "#1b1b1b" : "#ffffff")
  .child(EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?"));

const colorFill = (t, color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
  ? color : t[color ?? DEFAULT_COLOR] ?? t[DEFAULT_COLOR];

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

// A space speaks up only when something in it needs you.
function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

function tone(t, status) {
  return t[status] ?? t.unknown;
}

export async function coreMachines() {
  const result = await hc(["machine", "ls", "--json"]);
  return result.code === 0 ? (JSON.parse(result.stdout).machines ?? []).filter(m => !m.temporary) : null;
}

export class SpaceList {
  constructor(cx, persist) {
    this.persist = persist;
    this.git = {}; // location key -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // location key -> when it was last looked at
    this.unsure = new Set(); // locations git couldn't answer for (a machine away)
    this.pending = new Set(); // locations to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its location key at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    this.machinesLoaded = false;
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    try { this.agentFolded = new Set(JSON.parse(localStorage.getItem("tree.agents.folded") ?? "[]")); } catch { this.agentFolded = new Set(); }
    try { this.projFolded = new Set(JSON.parse(localStorage.getItem("tree.projects.folded") ?? "[]")); } catch { this.projFolded = new Set(); }
    this.tree = new AgentTree(cx, persist);
    this.inbox = new InboxView(cx, this.tree, persist);
    const view = localStorage.getItem("sidebar.view");
    this.inboxMode = view !== "tree" && view !== "spaces";
    this.bottomRows = []; // 固定在侧栏底部的行（其他机器、已归档）
    if (checking()) return;
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => { if (window()?.visible) this.refreshMachines(cx); });
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, cx => { if (window()?.visible) this.checkNew(cx); });
  }

  save(key, value) {
    if (this.persist) localStorage.setItem(key, JSON.stringify(value));
  }

  // 收件箱 ⇄ 项目树：注意力优先的收件箱，和按项目（git repo）组织的树。
  toggleView() {
    this.inboxMode = !this.inboxMode;
    if (this.persist) localStorage.setItem("sidebar.view", this.inboxMode ? "inbox" : "tree");
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces(), ms = machines();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes(), ms);
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now, ms)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps, ms) {
    // Moved there: what it knew of that place may be old.
    const { spaceByTab, locations } = spaceLocations(sp, ps);
    const at = Object.fromEntries(sp.map((s, i) => [s.id, locations[i].key]));
    const placeByKey = new Map();
    for (const loc of locations) if (loc.cwd) placeByKey.set(loc.key, loc.machine);
    const keys = new Set(placeByKey.keys());
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const busy = {};
    for (const p of ps) {
      const space = spaceByTab.get(p.tab);
      if (!p.terminal || !space) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[space], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    const returned = new Set();
    for (const m of ms) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) returned.add(m.name);
      this.ready[m.name] = ready;
    }
    const active = window()?.active;
    for (const [key, machine] of placeByKey) {
      if (returned.has(machine)) due.add(key);
      if (active && (this.git[key] || this.unsure.has(key)) && !this.folded.has(machine)
        && now - (this.checked[key] ?? 0) > FALLBACK) due.add(key);
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try {
        const known = await coreMachines();
        if (known) {
          this.machines = known;
          this.machinesLoaded = true;
          // Another version may have re-paired the machine while this store was inactive.
          let repaired = false;
          for (const machine of known) {
            if (machine.state !== "connected" || !Object.hasOwn(this.reconnecting, machine.name)) continue;
            if (this.reconnecting[machine.name].busy) continue;
            delete this.reconnecting[machine.name];
            repaired = true;
          }
          if (repaired) this.save("machines.reconnecting", this.reconnecting);
        }
      } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    this.save("machines.reconnecting", this.reconnecting);
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "无法连接。");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          this.save("machines.reconnecting", this.reconnecting);
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        this.save("machines.folded", [...this.folded]);
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      this.save("machines.reconnecting", this.reconnecting);
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    openOverlay({ mod: "musey-zh-sheet-side", kind: "popup", width: 216, height: 260, props: { menu: "space", space: w.id } });
  }

  orderingDue(now, ms) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => ms.some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered(sp, ms) {
    const { locations } = spaceLocations(sp, panes());
    const now = Date.now();
    const list = sp.map((w, i) => {
      const key = locations[i].key;
      if (!this.shown.has(w.id) && (key in this.git || now - (this.born[w.id] ??= now) > 1500))
        this.shown.add(w.id);
      return { w, i, g: this.git[key] ?? null };
    });
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const worktrees = new Map();
    for (const r of list) {
      if (!nested(r)) continue;
      if (!worktrees.has(r.g.repo)) worktrees.set(r.g.repo, []);
      worktrees.get(r.g.repo).push({ ...r, tree: true });
    }
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: false });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      for (const k of worktrees.get(r.g.repo) ?? []) out.push(k);
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, ms]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(now, ms)) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed, sp, ms, colors) {
    const rows = this.ordered(sp, ms);
    const display = collapsed ? rows : this.liftBlocked(rows);
    const fromIndex = this.pressed === null ? -1 : sp.findIndex(s => s.id === this.pressed);
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes, loading rows and agent rows count too.
    this.activeAt = -1;
    const out = [];
    const order = []; // 代理上下顺序跟树里一致（agent.next / agent.prev / agent.select 用）
    const emit = (r, indent = 0, guide = null) => {
      if (r.w.active) this.activeAt = out.length;
      const solo = collapsed ? null : this.soloAgent(r.w);
      if (solo) {
        out.push(this.soloRow(r, t, markFill(t, colors[r.w.id]), fromIndex, sp, solo, indent, guide));
        order.push(solo.address);
        return;
      }
      out.push(collapsed ? this.compact(r, t, markFill(t, colors[r.w.id])) : this.row(r, t, markFill(t, colors[r.w.id]), fromIndex, sp, indent, guide));
      for (const a of this.tree.listFor(r.w.id)) order.push(a.address);
      if (collapsed || this.agentFolded.has(r.w.id)) return;
      out.push(...this.tree.rowsFor(r.w.id, t, indent));
    };
    // 项目树：按项目（git repo）把 space 归到项目行下面；不在 repo 里的 space 排到最后。
    const emitTree = (mine) => {
      const groups = [];
      const byKey = new Map();
      const loose = [];
      for (const r of mine) {
        const key = r.g?.repo ?? null;
        if (!key) { loose.push(r); continue; }
        let group = byKey.get(key);
        if (!group) {
          group = { key, name: r.g.name || r.w.name, rows: [] };
          byKey.set(key, group);
          groups.push(group);
        }
        group.rows.push(r);
      }
      for (const group of groups) {
        const closed = this.projFolded.has(group.key);
        if (closed && group.rows.some((r) => r.w.active)) this.activeAt = out.length;
        out.push(this.projectRow(group, t, colors, closed));
        if (closed) {
          for (const r of group.rows) for (const a of this.tree.listFor(r.w.id)) order.push(a.address);
          continue;
        }
        const last = group.rows[group.rows.length - 1];
        for (const r of group.rows) emit(r, PROJECT_INDENT, { last: r === last });
      }
      for (const r of loose) emit(r);
    };
    const machineState = new Map(this.machines.map((m) => [m.name, m.state]));
    // 连不上的其他机器不占一行（它的 space 本来也列不出来）；需要登录的、正在重连的留着。
    const visibleMachine = (name) => {
      if (!name) return false;
      if (this.reconnecting[name]) return true;
      const state = machineState.get(name);
      return state === undefined || state === "connected" || state === "needs_login";
    };
    const remote = [...new Set([...display.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])]
      .filter(visibleMachine).sort();
    const loading = m => {
      const layout = ms.find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || sp.some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "加载中…");
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      if (collapsed) for (const r of display) emit(r);
      else emitTree(display);
      this.agentOrder = order;
      return out;
    }
    const machineNames = [null, ...remote];
    for (const m of machineNames) {
      const mine = display.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} 需要登录：请运行 ${login}。点击复制。` : m ? `${m} · ${connected ? "已连接" : STATE_TEXT[machine?.state ?? "asleep"]}` : "本机"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          this.save("machines.folded", [...this.folded]);
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("断开连接后代理会停止。点击查看解决办法。")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "musey-zh-machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "本机"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child(STATE_TEXT[machine?.state ?? "asleep"])))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "已重建 ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "连接中…" : "连接"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`在 ${m ?? "本机"} 上新建空间`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/musey-zh-workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/musey-zh-workspace-chrome/plus.svg").size(12)).child("在那里新建空间"));
      if (!collapsed && rebuilt) { out.push(head); continue; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("需要登录：请运行"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "已复制" : "复制")))] : [];
      out.push(cell(head), ...guidance);
      if (!folded) {
        if (!mine.length) out.push(loading(m) ? loadingRow(m) : cell(empty));
        else if (collapsed) for (const r of mine) emit(r);
        else emitTree(mine);
      }
    }
    this.agentOrder = order;
    return out;
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = same(raw) ? "" : raw; // 本地改动（captain 要求）：main/master 也显示分支，不再按上游规则隐藏
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_auto()
      .min_w(where ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).max_w(110).truncate().tooltip(where).child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().child(`\u2193${g.behind}`)));
  }

  // 有「需要你」agent 的 space（连同名下的 worktree）提到本机分组的最前面；其余保持原顺序。
  liftBlocked(rows) {
    const blocked = new Set(agents().filter((a) => a.status === "blocked").map((a) => a.space));
    if (!blocked.size) return rows;
    const fams = [];
    for (const r of rows) {
      if (r.tree && fams.length) fams[fams.length - 1].push(r);
      else fams.push([r]);
    }
    const on = (f) => f.some((r) => blocked.has(r.w.id));
    return [...fams.filter(on), ...fams.filter((f) => !on(f))].flat();
  }

  // 只有一个代理、而且它没挂 helper 的 space：把代理内联到 space 行里，不再单占一行。
  soloAgent(w) {
    const list = this.tree.listFor(w.id);
    if (list.length !== 1) return null;
    const a = list[0];
    return (this.tree.helpersFor.get(a.address) ?? []).length ? null : a;
  }

  // 有东西可折吗：≥2 个代理，或代理下面挂了 helper。
  foldable(w) {
    const list = this.tree.listFor(w.id);
    return list.length > 1 || list.some((a) => (this.tree.helpersFor.get(a.address) ?? []).length > 0);
  }

  // 一天没动静的 space：行变灰，不跟正在干事的抢眼。
  quiet(w) {
    let last = 0;
    for (const a of this.tree.listFor(w.id)) last = Math.max(last, this.tree.since(a) ?? 0);
    return last > 0 && this.tree.now - last > 24 * 60 * 60 * 1000;
  }

  // 项目树里 space 行读什么：起过名字的读名字，否则读分支（主仓和 worktree 都一样）。
  spaceLabel(r) {
    return r.w.named ? r.w.name : (r.g?.branch ?? r.w.name);
  }

  // 项目（repo）行：折叠箭头 + 色块 + 项目名；折叠后显示里面 ● 需要你 / ▶ 进行中 / ✓ 已完成 的计数。
  projectRow(group, t, colors, closed) {
    const lead = group.rows.find((r) => !r.g?.linked) ?? group.rows[0];
    const fill = markFill(t, colors[lead.w.id]);
    const c = { blocked: 0, working: 0, done: 0 };
    for (const r of group.rows) {
      const k = this.tree.counts(r.w.id);
      c.blocked += k.blocked;
      c.working += k.working;
      c.done += k.done;
    }
    const items = [];
    if (c.blocked) items.push(["●", c.blocked, t.blocked]);
    if (c.working) items.push(["▶", c.working, t.muted]);
    if (c.done) items.push(["✓", c.done, t.done]);
    return h_flex()
      .id(`project-${group.key}`)
      .h(30)
      .flex_none()
      .px(8)
      .gap(8)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(closed ? "展开项目" : "折叠项目")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (closed) this.projFolded.delete(group.key);
        else this.projFolded.add(group.key);
        this.save("tree.projects.folded", [...this.projFolded]);
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/chevron-${closed ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim))
      .child(letterMark(group.name, fill, 18, 10.5))
      .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.foreground).child(group.name))
      .when(closed, (el) => el.child(h_flex().flex_none().gap(4).items_center().text_size(10.5)
        .children(items.map(([glyph, n, color]) => h_flex().flex_none().items_center().gap(1).text_color(color ?? t.dim)
          .child(div().child(glyph)).child(div().child(String(n)))))))
      .when(!closed && group.rows.length > 1, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(String(group.rows.length))));
  }

  // A space's agent fold chevron; a plain spacer when the space has nothing to fold.
  agentChevron(t, w) {
    if (!this.foldable(w)) return div().w(12).flex_none();
    const open = !this.agentFolded.has(w.id);
    return div()
      .id(`space-fold-${w.id}`)
      .w(12)
      .h(22)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(4)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(open ? "折叠代理" : "展开代理")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (open) this.agentFolded.add(w.id);
        else this.agentFolded.delete(w.id);
        this.save("tree.agents.folded", [...this.agentFolded]);
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none());
  }

  // Counts after a space's name: ● needs you, ▶ working, ✓ done. Click jumps to the most urgent agent.
  // 展开时代理行自己带状态，所以只在折叠后显示计数。
  agentChips(t, w) {
    if (!this.agentFolded.has(w.id)) return div().flex_none();
    const c = this.tree.counts(w.id);
    const items = [];
    if (c.blocked) items.push(["blocked", "●", c.blocked, t.blocked]);
    if (c.working) items.push(["working", "▶", c.working, t.muted]);
    if (c.done) items.push(["done", "✓", c.done, t.done]);
    if (!items.length) return div().flex_none();
    return h_flex()
      .flex_none()
      .gap(4)
      .items_center()
      .text_size(10.5)
      .cursor_pointer()
      .tooltip("点一下跳到这个空间里最紧急的代理")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        const top = this.tree.listFor(w.id)[0];
        if (top) run("pane.focus", { pane: top.pane });
      })
      .children(items.map(([st, glyph, n, color]) => h_flex().flex_none().items_center().gap(1).text_color(color ?? t.dim)
        .child(div().child(glyph)).child(div().child(String(n)))));
  }

  // 空间行的外壳：选中、拖拽排序、右键菜单、按下的视觉反馈。
  shell({ w, i }, t, fromIndex, sp, body, onPick = () => run("space.select", { id: w.id }), guide = null) {
    const on = w.active;
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(30)
      .flex_none()
      .justify_center()
      .rounded(7)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        if (this.pressed === null) return;
        const source = sp.find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) onPick();
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .when(Boolean(guide), (el) => el.child(div().absolute().left(14).top(0).w(1.5).h(guide.last ? 15 : 30).bg(t.input)))
      .when(Boolean(guide), (el) => el.child(div().absolute().left(14).top(14).w(10).h(1.5).bg(t.input)))
      .child(body);
  }

  row(r, t, fill, fromIndex, sp, indent = 0, guide = null) {
    const { w, g } = r;
    const on = w.active;
    const label = this.spaceLabel(r);
    const emoji = EMOJI.exec(label)?.[0];
    const letters = lettersOn();
    const quiet = this.quiet(w);
    const body = h_flex()
      .gap(9)
      .items_center()
      .when(indent > 0, (el) => el.pl(indent))
      .child(this.agentChevron(t, w))
      .when(letters, el => el.child(letterMark(label, fill, 18, 10.5)))
      .when(!letters, el => el.child(h_flex().w(15).flex_none().items_center().justify_center()
        .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(fill))))
      .child(div().flex_initial().min_w(SIDE_MIN).truncate().font_medium().text_color(on ? t.foreground : quiet ? t.dim : t.muted).child(emoji ? label.slice(emoji.length).trimStart() : label))
      .child(g ? this.gitTail(g, true, label, t) : div().flex_1())
      .child(this.agentChips(t, w))
      .when(quiet && !on, (el) => el.opacity(0.6));
    return this.shell(r, t, fromIndex, sp, body, undefined, guide);
  }

  // 单代理 space 的一行：space 名 · 代理标题，右边是状态；悬停换成置顶 / 归档，
  // 分支和多久没变放进 tooltip（一行就这么宽，先让名字和标题读得全）。
  soloRow(r, t, fill, fromIndex, sp, a, indent = 0, guide = null) {
    const { w, g } = r;
    const on = w.active;
    const label = this.spaceLabel(r);
    const emoji = EMOJI.exec(label)?.[0];
    const letters = lettersOn();
    const hover = this.tree.hovered === a.address;
    const when = this.tree.since(a);
    const quiet = this.quiet(w);
    const where = g ? [g.name, g.branch].filter(Boolean).join(" · ") : null;
    const body = h_flex()
      .gap(8)
      .items_center()
      .when(indent > 0, (el) => el.pl(indent))
      .child(div().w(12).flex_none())
      .when(letters, el => el.child(letterMark(label, fill, 18, 10.5)))
      .when(!letters, el => el.child(h_flex().w(15).flex_none().items_center().justify_center()
        .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(fill))))
      .child(div().flex_none().max_w(140).truncate().font_medium().text_color(on ? t.foreground : quiet ? t.dim : t.muted)
        .when(Boolean(where), el => el.tooltip(where))
        .child(emoji ? label.slice(emoji.length).trimStart() : label))
      .child(div().flex_1().min_w(0).truncate().text_color(quiet ? t.dim : hover ? t.foreground : t.muted)
        .when(Boolean(when), el => el.tooltip(`${duration(this.tree.now - when)}前有变化`))
        .child(`· ${this.tree.nameOf(a)}`))
      .when(hover, el => el.child(this.tree.controls(t, a)))
      .child(this.tree.status(t, a, true))
      .when(quiet && !on && !hover, (el) => el.opacity(0.6));
    return this.shell(r, t, fromIndex, sp, body, () => run("pane.focus", { pane: a.pane }), guide)
      .on_hover((isOn, cx) => {
        if (isOn) this.tree.hovered = a.address;
        else if (this.tree.hovered === a.address) this.tree.hovered = null;
        cx.notify();
      });
  }

  compact({ w }, t, fill) {
    const emoji = EMOJI.exec(w.name)?.[0];
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .on_mouse_down("right", () => this.menu(w))
      .tooltip(w.name)
      // The same mark as the open list (the color dot a size up), so a folded space is still recognised.
      .child(lettersOn() ? letterMark(w.name, fill, 18, 10.5)
        : emoji ? div().text_size(14).child(emoji)
        : div().size(12).rounded(4).bg(fill).opacity(w.active ? 1 : 0.75))
      .child(div().absolute().right(2).text_size(10).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  rows(t, collapsed, sp) {
    const ms = machines();
    const colors = { ...(shared("space.colors") ?? {}) };
    let changed = false;
    // Absent spaces can be on a machine whose layout has not loaded yet.
    if (sp.length && this.machinesLoaded && ms.length && ms.every(m => m.layout === "ready")
      && this.machines.every(m => m.state === "connected" && ms.some(slot => slot.name === m.name))) {
      const ids = new Set(sp.map(p => p.id));
      for (const id of Object.keys(colors)) {
        if (ids.has(id)) continue;
        delete colors[id];
        changed = true;
      }
    }
    const counts = new Map(PALETTE.map(([token]) => [token, 0]));
    for (const color of Object.values(colors)) if (counts.has(color)) counts.set(color, counts.get(color) + 1);
    for (const p of sp) {
      if (colors[p.id] || p.name === "~") continue;
      let color = DEFAULT_COLOR;
      for (const [token, count] of counts) if (count < counts.get(color)) color = token;
      colors[p.id] = color;
      counts.set(color, counts.get(color) + 1);
      changed = true;
    }
    if (changed) setShared("space.colors", colors);
    this.tree.prepare(collapsed);
    if (this.inboxMode && !collapsed) {
      const list = this.inbox.rows(t, {
        sp,
        fill: (id) => markFill(t, colors[id]),
        letters: lettersOn(),
        spaceById: new Map(sp.map((s) => [s.id, s])),
        termByAddr: new Map(terminals().map((k) => [k.address, k])),
      });
      this.activeAt = this.inbox.activeAt;
      this.bottomRows = this.inbox.bottomRows ?? [];
      return list;
    }
    const list = this.grouped(t, collapsed, sp, ms, colors);
    if (collapsed) {
      this.bottomRows = [];
      return list;
    }
    const pinned = this.tree.pinnedSection(t);
    this.bottomRows = this.tree.shelf(t);
    setAgentOrder([...this.tree.pinned.map((a) => a.address), ...(this.agentOrder ?? [])]);
    if (!pinned.length) return list;
    if (this.activeAt >= 0) this.activeAt += pinned.length;
    return [...pinned, ...list];
  }
}
