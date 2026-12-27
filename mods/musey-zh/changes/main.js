import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, v_virtual_list } from "gpui-base";
import { spaces, panes, focused, exec, run, readTextFile, watchFolder, theme, settings, window, props, home } from "herdr";
import { reviewTab } from "./lib/review.js";
import { parseWorktreeList, worktreeLabel, shortPath, parseStatusEntries, statusLetter, parseNumstat } from "./lib/workspaces.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

// What the panel follows: the focused terminal's folder plus every live terminal/space folder,
// so changes made by other sessions (usually in worktrees) are not hidden behind one clean repo.
function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  const cwd = pane?.cwd || f?.cwd || space?.folder;
  const list = [];
  const add = (p, m = null) => { if (p && !list.some((x) => x.cwd === p && x.on === m)) list.push({ cwd: p, on: m }); };
  add(cwd, on);
  for (const p of panes()) if (p.cwd) add(p.cwd);
  for (const s of spaces()) if (s.folder && !s.machine) add(s.folder);
  return { cwd, on, space: space?.id, list };
}
const key = () => JSON.stringify(location());

// Every worktree of every repo a live terminal is in, and worktrees under ~/.worktrees as a fallback
// for sessions whose terminal stays in the home folder while their tools work in a worktree.
async function discover(snap, current) {
  const roots = [];
  const addRoot = (root, on) => { if (root && !roots.some((r) => r.root === root && r.on === on)) roots.push({ root, on }); };
  for (const { cwd, on } of snap.list) {
    if (!current()) return [];
    const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on, timeout: 8000 }).catch(() => null);
    if (top?.code === 0 && top.stdout.trim()) addRoot(top.stdout.trim(), on);
  }
  if (current() && !(window()?.platform === "windows" && !settings()?.wsl)) {
    const r = await exec("sh", ["-c", 'for d in "$1"/.worktrees/*/*; do [ -f "$d/.git" ] && printf "%s\\0" "$d"; done', "wt", home()], { timeout: 8000 }).catch(() => null);
    for (const p of r?.code === 0 ? r.stdout.split("\0").filter(Boolean) : []) addRoot(p, null);
  }
  const out = new Map();
  for (const repo of roots) {
    if (!current()) return [];
    const list = await exec("git", ["worktree", "list", "--porcelain"], { cwd: repo.root, on: repo.on, timeout: 8000 }).catch(() => null);
    const worktrees = list?.code === 0 ? parseWorktreeList(list.stdout) : [];
    if (!worktrees.length) worktrees.push({ path: repo.root, branch: "", head: "", detached: false, bare: false });
    worktrees.forEach((w, i) => {
      const k = `${repo.on ?? ""}\0${w.path}`;
      if (!out.has(k)) out.set(k, { root: w.path, on: repo.on, branch: w.branch || "", main: i === 0, repoRoot: worktrees[0].path });
    });
  }
  return [...out.values()].slice(0, 24);
}
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

// Keep room for spacing marks and give wide glyphs at least two columns.
function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns++;
  }
  return columns;
}

// The diff was laid out for 11px text: 20px rows, 7px characters.
const rowHeight = size => Math.ceil(size * 1.8), charWidth = size => size * 0.64;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
}

export default class Changes extends View {
  init(_props, cx) {
    this.files = []; this.rows = []; this.longest = 0; this.gutterChars = 4; this.message = ""; this.handle = cx.focus_handle();
    this.workspaces = []; this.groups = []; this.activeRoot = null; this.focusedRoot = null; this.scanned = 0;
    this.input = InputState.new({ placeholder: "提交信息" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watches?.size)) context.catchUp = true;
    if (!active || this.loading || this.busy) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || !root) return;
    context.watches ??= new Map();
    if (context.watches.has(root)) return;
    const watch = { root };
    context.watches.set(root, watch);
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watches?.get(root) === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watches?.get(root) === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watches?.get(root) === watch) context.watches.delete(root);
      }
    });
  }

  // One visit to a folder: results from an earlier visit to the same folder are stale too.
  current(context) {
    return this.context === context && key() === context.key;
  }

  refresh(cx, force = false) {
    const snap = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      for (const w of this.context?.watches?.values() ?? []) w.pending?.cancel();
      this.context = { key: next, on: snap.on, dirtyAt: 0, watches: new Map() };
      this.workspaces = []; this.groups = []; this.files = []; this.open = null; this.activeRoot = null; this.focusedRoot = null; this.scanned = 0;
      this.setLines([]); this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.closed = false; this.limited = false;
      this.loading = false;
    }
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    const context = this.context;
    const now = Date.now();
    if (!snap.cwd && !snap.list.length) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading || this.busy) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || 0,
      visiting,
      urgent: force || visiting || context.catchUp,
      allowInactive: force || visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const trees = await discover(snap, () => this.context === context);
        if (!this.current(context)) return;
        const scans = await Promise.all(trees.map((w) => repoStatus(w.root, w.on, request, cx, () => this.context === context)));
        if (!this.current(context)) return;
        const workspaces = [];
        let limited = false;
        for (let i = 0; i < trees.length; i++) {
          const w = trees[i], scan = scans[i];
          if (!scan) continue;
          if (scan.error) { workspaces.push({ ...w, files: [], error: String(scan.error) }); continue; }
          if (scan.status?.code !== 0) { workspaces.push({ ...w, files: [], error: (scan.status?.stderr || "git status 失败").trim() }); continue; }
          const allEntries = parseStatusEntries(scan.status.stdout);
          if (allEntries.length > 1000) limited = true;
          const shown = allEntries.slice(0, 1000);
          const tracked = shown.some((e) => !e.fresh);
          const git = (args) => exec("git", [...READ, ...args], { cwd: w.root, on: w.on });
          const hasHead = tracked && (await git(["rev-parse", "--verify", "HEAD"])).code === 0;
          const stats = {};
          if (tracked) {
            const results = hasHead ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])]
              : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
            for (const result of results) {
              if (result.code !== 0) throw new Error(result.stderr);
              for (const [path, s] of Object.entries(parseNumstat(result.stdout))) {
                const old = stats[path] ?? { add: 0, del: 0, binary: false };
                stats[path] = { add: old.add + s.add, del: old.del + s.del, binary: old.binary || s.binary };
              }
            }
          }
          const files = shown.map((e) => {
            const stat = stats[e.path] ?? { add: 0, del: 0, binary: false };
            return { root: w.root, on: w.on, path: e.path, status: statusLetter(e.code), fresh: e.fresh,
              add: stat.add, del: stat.del, binary: stat.binary, hasHead, key: `${w.on ?? ""}\0${w.root}\0${e.path}` };
          });
          workspaces.push({ ...w, files, hasHead, error: null });
        }
        if (!this.current(context)) return;
        const dirty = workspaces.filter((w) => w.files.length);
        const focusedWs = snap.cwd
          ? workspaces.filter((w) => snap.cwd === w.root || snap.cwd.startsWith(w.root.replace(/[\\/]+$/, "") + "/")).sort((a, b) => b.root.length - a.root.length)[0]
          : null;
        this.workspaces = workspaces; this.groups = dirty; this.scanned = workspaces.length; this.limited = limited;
        this.focusedRoot = focusedWs?.root ?? null;
        this.files = dirty.flatMap((w) => w.files);
        if (!dirty.some((w) => w.root === this.activeRoot)) {
          this.activeRoot = dirty.find((w) => w.root === this.focusedRoot)?.root ?? dirty[0]?.root ?? focusedWs?.root ?? workspaces[0]?.root ?? null;
        }
        const failed = workspaces.find((w) => w.error);
        this.error = workspaces.length ? (dirty.length === 0 && failed ? failed.error : null) : "没有找到 git 工作区";
        const pollAt = scans.filter(Boolean).reduce((m, s) => Math.min(m, s.pollAt ?? Infinity), now + 10000);
        const watchAt = scans.filter(Boolean).reduce((m, s) => Math.min(m, s.watchAt ?? Infinity), now);
        context.pollAt = Number.isFinite(pollAt) ? pollAt : now + 10000;
        context.watchAt = Number.isFinite(watchAt) ? watchAt : now;
        for (const w of dirty.slice(0, 8)) this.watch(w.root, context, cx);
        if (this.open && !this.files.some((f) => f.key === this.open)) { this.open = null; this.setLines([]); }
        // The first file's diff shows until you pick another.
        if (!this.open && !this.closed && this.files.length) {
          const first = this.files.find((f) => f.root === this.activeRoot) ?? this.files[0];
          this.open = first.key; this.activeRoot = first.root;
        }
        if (this.open) {
          const file = this.files.find((f) => f.key === this.open);
          if (file) { try { await this.load(file, context); } catch { if (this.current(context)) this.setLines(["无法预览这个 diff（体积过大或无法读取）"]); } }
        }
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  async load(file, context) {
    const root = file.root, on = file.on, path = file.path;
    let lines;
    if (file.fresh || (!file.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["无法预览这个文件（二进制、体积过大或无法读取）"];
      else if (text.includes("\0")) lines = ["二进制文件 · 无文本 diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(file.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      const all = r.stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
      lines = first < 0 ? [file.binary ? "二进制文件已变更" : "没有可用的文本 diff"] : all.slice(first);
    }
    if (this.current(context) && this.open === file.key) this.setLines(lines.slice(0, 1500).map(line => line.length > 4000 ? line.slice(0, 4000) + "… （该行已截断）" : line));
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.longest = Math.max(0, ...this.rows.map(row => displayColumns(row.text)));
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map(row => row.number ?? 0))).length);
  }

  pick(key, cx) {
    const file = this.files.find((f) => f.key === key);
    if (!file) return;
    this.activeRoot = file.root;
    this.open = this.open === key ? null : key; this.setLines([]); this.note = null;
    this.closed = !this.open;
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(file, context); }
      catch (e) { if (this.current(context) && this.open === key) this.note = `无法预览这个 diff（体积过大或无法读取）：${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  pickWorkspace(root, cx) {
    this.activeRoot = root;
    const first = this.files.find((f) => f.root === root);
    if (first && first.key !== this.open) {
      this.open = first.key; this.closed = false; this.setLines([]); this.note = null;
      const context = this.context;
      cx.spawn(async (cx) => {
        try { await this.load(first, context); }
        catch (e) { if (this.current(context) && this.open === first.key) this.note = `无法预览这个 diff（体积过大或无法读取）：${e}`; }
        cx.notify();
      });
    }
    cx.notify();
  }

  commit(cx) {
    if (!this.message.trim() || !this.activeRoot || this.busy || this.loading || this.context?.key !== key()) return;
    const ws = this.workspaces.find((w) => w.root === this.activeRoot);
    if (!ws || !ws.files.length) return;
    const root = ws.root, on = ws.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.current(context)) this.note = `提交失败：${e}`; }
      finally { this.busy = false; this.refresh(cx, true); cx.notify(); }
    });
    cx.notify();
  }

  review() {
    const root = this.activeRoot || this.focusedRoot || this.workspaces[0]?.root;
    if (!root) return;
    run("tab.new", reviewTab(root, spaces().find((s) => s.active)?.id));
  }

  gutter(size) { return Math.ceil(this.gutterChars * charWidth(size)) + 2; }

  diffRow({ kind, number, text }, t, size) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(height).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme(), size = settings().font_size, add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const activeWs = this.workspaces.find((w) => w.root === this.activeRoot);
    const enabled = Boolean(this.message.trim() && activeWs?.files.length && !this.busy && !this.loading);
    const reviewRoot = this.activeRoot || this.focusedRoot || this.workspaces[0]?.root || null;
    const bare = props()?.bare === true;
    const listHeight = this.files.length * 28 + this.groups.length * 26 + 12;
    return v_flex().id("changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).child("变更"))
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(`${this.files.length} 个文件`))
        .child(div().flex_1()).child(div().text_size(11).text_color(t.ansi2).child(`+${add}`)).child(div().text_size(11).text_color(t.ansi1).child(`−${del}`))
        .when(Boolean(reviewRoot), (el) => el.child(div().id("codex-review").h(22).px(8).flex().items_center().rounded(6).border_1().border_color(t.border)
          .bg(t.raised).text_color(t.muted).text_size(11).cursor_pointer().hover((s) => s.bg(t.hover))
          .tooltip(`在 ${shortPath(reviewRoot, home())} 上跑 codex review --uncommitted`)
          .on_click(() => this.review()).child("Codex 审查"))))
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      .child(div().flex_1().min_h(44).max_h(listHeight).relative().border_b(1).border_color(t.border)
        .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6)
          .children(this.groups.flatMap((w) => {
            const selected = w.root === this.activeRoot, label = worktreeLabel(w);
            return [
              h_flex().id(`ws-${w.root}`).h(24).flex_none().px(8).gap(6).items_center().rounded(6).cursor_pointer()
                .when(selected, (e) => e.bg(t.raised)).hover((s) => s.bg(t.hover))
                .tooltip(`${shortPath(w.root, home())}${w.branch ? ` · ${w.branch}` : ""}`)
                .on_click((_e, cx) => this.pickWorkspace(w.root, cx))
                .child(div().max_w(168).truncate().text_size(11.5).font_medium().text_color(selected ? t.foreground : t.muted).child(label))
                .child(div().flex_1().min_w(0).truncate().text_size(10).text_color(t.dim).child(shortPath(w.root, home())))
                .child(div().flex_none().text_size(10).text_color(t.dim).child(String(w.files.length))),
              ...w.files.map((f) => {
                const parts = f.path.split("/"), name = parts.pop();
                return h_flex().id(`change-${f.root}:${f.path}`).h(28).flex_none().pl(16).pr(8).gap(8).items_center().rounded(7).cursor_pointer()
                  .when(this.open === f.key, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(f.key, cx))
                  .child(div().w(14).text_size(11).text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "U" ? t.ansi1 : t.blocked).child(f.status))
                  .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name)))
                  .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`))).when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
              }),
            ];
          }))
          .when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.loading ? "正在加载变更…" : this.error || (this.scanned ? `没有未提交的变更 · 已检查 ${this.scanned} 个工作区` : "没有目录")))))
        .child(Scrollbar.vertical("changes-list").absolute().inset_0()))
      .when(this.limited, el => el.child(div().px(12).py(4).text_size(11).text_color(t.dim).child("只显示前 1,000 个变更文件")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 20)).h_full().child(v_virtual_list("changes-diff", this.rows.length, rowHeight(size), (i) => String(i),
            (range) => this.rows.slice(range.start, range.end).map((row) => this.diffRow(row, t, size))).size_full())))
        .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
        .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(t.dim).child("选择文件以查看它的变更"))))
      .when(Boolean(this.note), (e) => e.child(div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .when(this.groups.length > 1 && Boolean(this.activeRoot), (e) => e.child(div().flex_none().max_w(160).truncate().rounded(6).px(6).py(2).bg(t.raised).text_size(10.5).text_color(t.muted)
          .tooltip(shortPath(this.activeRoot, home())).child(worktreeLabel(activeWs ?? { path: this.activeRoot }))))
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "提交中…" : "提交")));
  }
}
