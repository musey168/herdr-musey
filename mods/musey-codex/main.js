// Codex 会话：Herdr 版的 /agents。会话列表走 Codex 官方 app-server 的 thread/list，
// 已开在 Herdr 标签里的会话带出来源标签状态，点一下跳过去；没开的在新标签里 codex resume。
// 行内「发话」调官方 codex queue 排队消息（不带 --resume / --no-daemon，不写 sqlite）。
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { agents, appHome, checking, exec, home, knownAgents, layout, panes, run, shared, theme, watchFolder, window, writeTextFile } from "herdr";
import * as fs from "fs/promises";
import { parseQueueResult, queueArgs, targetPlan } from "./lib/message.js";
import { planLine } from "./lib/plan.js";

const MOD = "musey-codex";
const TICK_MS = 2000;
const ENSURE_MS = 30000;
const STATUS_MS = 10000;
const STALE_MS = 60000;
const LEGACY_MS = 60000;
const WATCH_RETRY_MS = 2000;
const VIEWS = [["recent", "最近"], ["open", "已打开"], ["archived", "已归档"]];
const STATE_WORD = { working: "运行中", blocked: "等你", done: "完成", idle: "空闲", unknown: "未知" };
const EMPTY = { updatedAt: 0, archived: false, source: null, hasMore: false, error: null, threads: [] };

const message = (e) => (e instanceof Error ? e.message : String(e));
const DATA_DIR = () => `${appHome()}/data/${MOD}`;
const SNAPSHOT_FILE = () => `${DATA_DIR()}/threads.json`;
const TARGETS_FILE = () => `${DATA_DIR()}/targets.json`;
const WAKE_FILE = () => `${DATA_DIR()}/wake.json`;
const STATUS_FILE = () => `${DATA_DIR()}/helper.json`;
const HELPER_SCRIPT = () => `${appHome()}/mods/${MOD}/lib/codex_snapshot.py`;

/** 这个 mod 的块现在是否真的画在窗口里（栈只认激活的那一项，隐藏的祖先不算）。 */
function shownIn(node, mod) {
  if (!node || typeof node !== "object" || node.hidden) return false;
  if (node.content?.mod === mod) return true;
  if (!Array.isArray(node.children)) return false;
  if (node.type === "stack") {
    const active = node.children.find((child) => child.id === node.active) ?? node.children[0];
    return shownIn(active, mod);
  }
  return node.children.some((child) => shownIn(child, mod));
}

function ago(ms, now = Date.now()) {
  if (!ms) return "";
  const minutes = Math.floor(Math.max(0, now - ms) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shortCwd(cwd, homeDir) {
  if (!cwd) return "";
  if (homeDir && (cwd === homeDir || cwd.startsWith(`${homeDir}/`))) return `~${cwd.slice(homeDir.length)}`;
  return cwd;
}

export default class CodexSessions extends View {
  init(_props, cx) {
    this.data = { recent: null, archived: null };
    this.view = "recent";
    this.busy = false;
    this.error = null;
    this.wasShown = false;
    this.codexBin = null;
    this.agentRun = null;
    this.snapshotText = null;
    this.targetsText = null;
    this.helperStatus = null;
    this.statusAt = 0;
    this.ensureAt = 0;
    this.legacyAt = 0;
    this.search = InputState.new({ placeholder: "搜索标题、目录或模型…" });
    this.search.on("change", (_e, cx) => cx.notify());
    this.msgTarget = null;
    this.msgArchivedAtOpen = false;
    this.msgDraft = TextareaState.new({ placeholder: "给这个会话发一句话…", rows: 3 });
    this.msgDraft.on("change", (_e, cx) => cx.notify());
    this.msgBusy = false;
    this.msgNotice = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      this.codexBin = await this.resolveCodex();
      try {
        this.agentRun = (await knownAgents()).find((a) => a.key === "codex")?.run ?? null;
      } catch {
        this.agentRun = null;
      }
      await fs.mkdir(DATA_DIR(), { recursive: true }).catch(() => {});
      this.ensureAt = Date.now();
      this.ensureHelper();
      this.syncTargets();
      await this.loadSnapshot(cx);
      cx.notify();
    });
    cx.spawn(async (cx) => {
      await fs.mkdir(DATA_DIR(), { recursive: true }).catch(() => {});
      for (;;) {
        try {
          await watchFolder(DATA_DIR());
        } catch {
          await cx.sleep(WATCH_RETRY_MS);
          continue;
        }
        await this.loadSnapshot(cx);
      }
    });
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    this.tick(cx);
  }

  async resolveCodex() {
    for (const candidate of ["codex", `${home()}/.local/bin/codex`]) {
      try {
        await exec(candidate, ["--version"], { timeout: 5000 });
        return candidate;
      } catch {}
    }
    return null;
  }

  shown() {
    const w = window();
    if (w !== null && !w.visible) return false;
    return shownIn(layout(), MOD);
  }

  dataKey() {
    return this.view === "archived" ? "archived" : "recent";
  }

  tick(cx) {
    if (checking()) return;
    if (!this.shown()) {
      this.wasShown = false;
      return;
    }
    const now = Date.now();
    if (!this.wasShown) {
      this.wasShown = true;
      this.statusAt = 0;
      this.ensureAt = 0;
      this.loadSnapshot(cx);
    }
    if (now - this.ensureAt >= ENSURE_MS) {
      this.ensureAt = now;
      this.ensureHelper();
    }
    if (now - this.statusAt >= STATUS_MS) {
      this.statusAt = now;
      this.checkHelper(cx);
    }
    this.syncTargets();
  }

  helperHealthy() {
    const beat = Number(this.helperStatus?.heartbeatAt ?? 0);
    return beat > 0 && Date.now() - beat <= STALE_MS;
  }

  async ensureHelper() {
    try {
      await exec("python3", ["-u", HELPER_SCRIPT(), "--ensure", "--app-home", appHome()], { timeout: 15000 });
    } catch {}
  }

  async syncTargets() {
    const text = JSON.stringify({ targets: this.targets() });
    if (text === this.targetsText) return;
    try {
      await fs.mkdir(DATA_DIR(), { recursive: true });
      const current = await fs.readFile(TARGETS_FILE(), "utf8").catch(() => null);
      await writeTextFile(TARGETS_FILE(), text, current);
      this.targetsText = text;
    } catch {}
  }

  async wakeHelper() {
    try {
      await fs.mkdir(DATA_DIR(), { recursive: true });
      const text = JSON.stringify({ at: Date.now() });
      const current = await fs.readFile(WAKE_FILE(), "utf8").catch(() => null);
      await writeTextFile(WAKE_FILE(), text, current);
    } catch {}
  }

  async loadSnapshot(cx) {
    let text;
    try {
      text = await fs.readFile(SNAPSHOT_FILE(), "utf8");
    } catch {
      return false;
    }
    if (text === this.snapshotText) return false;
    let snap;
    try {
      snap = JSON.parse(text);
    } catch {
      return false;
    }
    const views = snap?.views;
    if (!views || typeof views !== "object") return false;
    this.snapshotText = text;
    this.data.recent = views.recent ?? null;
    this.data.archived = views.archived ?? null;
    this.error = views.recent?.error ?? null;
    cx?.notify();
    return true;
  }

  async checkHelper(cx) {
    let status = null;
    try {
      status = JSON.parse(await fs.readFile(STATUS_FILE(), "utf8"));
    } catch {}
    this.helperStatus = status;
    if (!this.helperHealthy()) {
      const now = Date.now();
      if (!this.busy && now - this.legacyAt >= LEGACY_MS) {
        this.legacyAt = now;
        this.refresh(cx, this.dataKey());
      }
    }
    await this.loadSnapshot(cx);
    cx.notify();
  }

  targets() {
    const paneById = new Map(panes().map((pane) => [pane.pane, pane]));
    const out = [];
    for (const agent of agents()) {
      if (String(agent.app ?? "").toLowerCase() !== "codex") continue;
      out.push({
        terminal: agent.address,
        focused: agent.focused,
        title: agent.title,
        cwd: paneById.get(agent.pane)?.cwd ?? null,
        status: agent.status,
        pane: agent.pane,
        space: agent.space,
        tab: agent.tab,
      });
    }
    return out;
  }

  async fetch(archived, targets) {
    const script = `${appHome()}/mods/${MOD}/lib/codex_sessions.py`;
    const args = ["-u", script, "--app-home", appHome(), "--targets-json", JSON.stringify(targets)];
    if (archived) args.push("--archived");
    const result = await exec("python3", args, { timeout: 15000 });
    return JSON.parse(result.stdout);
  }

  refresh(cx, key = this.dataKey()) {
    if (this.busy) return;
    this.busy = true;
    const archived = key === "archived";
    const targets = this.targets();
    cx.spawn(async (cx) => {
      try {
        const data = await this.fetch(archived, targets);
        this.data[key] = data;
        this.error = data?.error ?? null;
      } catch (e) {
        this.error = message(e);
      }
      this.busy = false;
      cx.notify();
    });
  }

  setView(key, cx) {
    this.view = key;
    if (!this.data[this.dataKey()] && !this.busy) this.refresh(cx, this.dataKey());
    cx.notify();
  }

  openThread(thread) {
    const live = thread.open ? agents().find((a) => a.address === thread.open.terminal) : null;
    if (live) {
      run("pane.focus", { pane: live.pane });
      return;
    }
    if (thread.open?.pane) {
      run("pane.focus", { pane: thread.open.pane });
      return;
    }
    const base = this.agentRun ?? [this.codexBin ?? "codex", "--no-daemon"];
    run("tab.new", {
      name: (thread.name || "Codex").slice(0, 40),
      folder: thread.cwd || home(),
      argv: [...base, "resume", thread.id],
    });
  }

  liveAgent(thread) {
    return thread.open ? agents().find((a) => a.address === thread.open.terminal) ?? null : null;
  }

  threadState(thread) {
    return this.liveAgent(thread)?.status ?? thread.open?.state ?? null;
  }

  msgThread() {
    const target = this.msgTarget;
    if (!target) return null;
    const all = [...(this.data.recent?.threads ?? []), ...(this.data.archived?.threads ?? [])];
    return all.find((thread) => thread.id === target.id) ?? target;
  }

  msgArchived() {
    const id = this.msgTarget?.id;
    if (!id) return false;
    if ((this.data.recent?.threads ?? []).some((thread) => thread.id === id)) return false;
    if ((this.data.archived?.threads ?? []).some((thread) => thread.id === id)) return true;
    return this.msgArchivedAtOpen;
  }

  openComposer(thread, cx) {
    if (this.msgBusy) return;
    if (this.msgTarget?.id !== thread.id) {
      this.msgTarget = thread;
      this.msgArchivedAtOpen = this.view === "archived";
      this.msgDraft.set_value("");
      this.msgNotice = null;
    }
    this.msgDraft.focus();
    cx.timer.after(120, () => {
      if (this.msgTarget?.id === thread.id) this.msgDraft.focus();
    });
    cx.notify();
  }

  closeComposer(cx) {
    if (this.msgBusy) return;
    this.msgDraft.blur();
    this.msgTarget = null;
    this.msgArchivedAtOpen = false;
    this.msgNotice = null;
    cx.notify();
  }

  sendMessage(thread, openAfter, cx) {
    if (this.msgBusy) return;
    const state = this.threadState(thread);
    const plan = targetPlan(thread, state, this.msgArchived());
    if (!plan.allowed) {
      this.msgNotice = { ok: false, text: plan.hint };
      cx.notify();
      return;
    }
    let args;
    try {
      args = queueArgs(thread.id, this.msgDraft.value());
    } catch (e) {
      this.msgNotice = { ok: false, text: message(e) };
      cx.notify();
      return;
    }
    const bin = this.agentRun?.[0] ?? this.codexBin ?? "codex";
    this.msgBusy = true;
    this.msgNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let parsed;
      try {
        parsed = parseQueueResult(await exec(bin, args, { cwd: thread.cwd || home(), timeout: 20000 }));
      } catch (e) {
        parsed = parseQueueResult(e);
      }
      this.msgBusy = false;
      if (!parsed.ok) {
        this.msgNotice = { ok: false, text: parsed.error };
        cx.notify();
        return;
      }
      if (openAfter) this.openThread(thread);
      this.msgNotice = {
        ok: true,
        text: !thread.open
          ? openAfter ? "已排队并打开会话，打开后执行" : "已排队，打开会话后执行"
          : state === "working"
            ? "已排队，当前 turn 结束后执行"
            : "已排队，目标空闲时开始",
      };
      this.msgDraft.set_value("");
      cx.notify();
    });
  }

  toggleArchive(thread, cx) {
    const command = this.view === "archived" ? "unarchive" : "archive";
    const bin = this.codexBin ?? "codex";
    cx.spawn(async (cx) => {
      try {
        await exec(bin, [command, thread.id], { timeout: 15000 });
        this.error = null;
        this.wakeHelper();
        if (!this.helperHealthy()) this.refresh(cx, this.dataKey());
      } catch (e) {
        this.error = message(e);
      }
      cx.notify();
    });
  }

  manualRefresh(cx) {
    this.ensureAt = Date.now();
    this.ensureHelper();
    this.wakeHelper();
    if (!this.helperHealthy() || !this.data[this.dataKey()]) this.refresh(cx, this.dataKey());
  }

  newThread() {
    const base = this.agentRun ?? [this.codexBin ?? "codex", "--no-daemon"];
    run("tab.new", { name: "Codex", folder: home(), argv: base });
  }

  visibleThreads() {
    const data = this.data[this.dataKey()];
    if (!data || !Array.isArray(data.threads)) return [];
    let threads = data.threads;
    if (this.view === "open") threads = threads.filter((thread) => Boolean(thread.open));
    const query = this.search.value().trim().toLowerCase();
    if (query) {
      threads = threads.filter((thread) =>
        [thread.name, thread.preview, thread.cwd, thread.model, thread.reasoning, thread.id]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(query),
      );
    }
    return threads;
  }

  textButton(id, label, t, onClick, solid = false, enabled = true) {
    return h_flex().id(id).h(26).px(9).flex_none().items_center().justify_center().rounded(7).text_size(11.5)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85)))
      .when(!enabled, (el) => el.opacity(0.45))
      .bg(solid ? t.solid : t.raised).text_color(solid ? t.solid_foreground : t.muted)
      .border_1().border_color(solid ? t.solid : t.border)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .when(enabled, (el) => el.on_click((_e, cx) => onClick(cx))).child(label);
  }

  input(id, state, t, height = 28) {
    return div().id(id).h(height).px(9).flex().items_center().rounded(7).border_1().border_color(t.input).bg(t.background)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Input.new(state).h_full().w_full().text_size(12));
  }

  composer(t) {
    const thread = this.msgThread();
    if (!thread) return null;
    const state = this.threadState(thread);
    const plan = targetPlan(thread, state, this.msgArchived());
    const canSend = plan.allowed && !this.msgBusy && this.msgDraft.value().trim().length > 0;
    const canOpen = plan.canOpen && !this.msgBusy;
    const parts = [];
    if (state) parts.push(STATE_WORD[state] ?? state);
    if (thread.cwd) parts.push(shortCwd(thread.cwd, home()));
    if (thread.model) parts.push(thread.reasoning ? `${thread.model} ${thread.reasoning}` : thread.model);
    const notice = this.msgNotice;
    return v_flex().id("cx-composer").flex_none().mx(8).mb(6).p(10).gap(6).rounded(8).bg(t.raised).border_1().border_color(t.border)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().child(`发话给「${thread.name}」`))
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child(thread.id)))
      .child(div().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(parts.join(" · ")))
      .child(div().text_size(10.5).text_color(plan.allowed ? t.muted : t.ansi3).child(plan.hint))
      .child(div().id("cx-msg-input").p(8).rounded(7).border_1().border_color(t.input).bg(t.background)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(Textarea.new(this.msgDraft).w_full().text_size(12)))
      .when(Boolean(notice), (el) => el.child(div().text_size(11).text_color(notice.ok ? t.ansi2 : t.ansi1).child(notice.text)))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1())
        .when(plan.canOpen, (el) => el.child(this.textButton("cx-msg-open", "排队并打开", t, (cx) => this.sendMessage(thread, true, cx), false, canOpen)))
        .child(this.textButton("cx-msg-cancel", "取消", t, (cx) => this.closeComposer(cx), false, !this.msgBusy))
        .child(this.textButton("cx-msg-send", "确认发话", t, (cx) => this.sendMessage(thread, false, cx), true, canSend)));
  }

  render() {
    const t = theme();
    const data = this.data[this.dataKey()];
    const threads = this.visibleThreads();
    const now = Date.now();
    const rawPlans = shared("hooks.plans");
    const latestPlan = shared("hooks.plan");
    const sourcePlans = Array.isArray(rawPlans) && rawPlans.length > 0 ? rawPlans : (latestPlan ? [latestPlan] : []);
    const plans = sourcePlans.map(planLine).filter(Boolean);
    return v_flex().id("musey-codex").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background)
      .border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(this.header(t))
      .child(this.searchRow(t))
      .when(Boolean(this.msgTarget), (el) => el.child(this.composer(t)))
      .child(this.list(t, data, threads, now, plans))
      .child(this.footer(t, data, threads));
  }

  header(t) {
    return h_flex().h(42).flex_none().px(14).gap(6).items_center().border_b(1).border_color(t.border)
      .child(div().font_semibold().child("Codex 会话"))
      .child(div().flex_1())
      .children(VIEWS.map(([key, label]) => {
        const on = this.view === key;
        return h_flex().id(`cx-view-${key}`).h(24).px(8).items_center().rounded(7).text_size(11.5).cursor_pointer()
          .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted)
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => this.setView(key, cx)).child(label);
      }));
  }

  searchRow(t) {
    return h_flex().flex_none().px(12).pt(8).pb(4).gap(6).items_center()
      .child(div().flex_1().child(this.input("cx-search", this.search, t, 28)))
      .child(this.textButton("cx-refresh", "刷新", t, (cx) => this.manualRefresh(cx)));
  }

  list(t, data, threads, now, plans) {
    const loading = data === null;
    return div().id("cx-list").flex_1().min_h(0).mt(4).overflow_y_scrollbar()
      .when(Boolean(this.error), (el) => el.child(div().px(14).pb(6).text_size(11.5).text_color(t.ansi3).child(this.error)))
      .when(loading, (el) => el.child(div().p(16).text_size(12).text_color(t.muted).child("正在读取 Codex 会话…")))
      .when(!loading && threads.length === 0, (el) => el.child(this.empty(t)))
      .when(!loading && threads.length > 0, (el) => el.children(threads.map((thread) => this.row(thread, t, now, plans))));
  }

  empty(t) {
    if (this.search.value().trim()) return div().p(16).text_size(12).text_color(t.muted).child("没有匹配的会话。");
    if (this.view === "open") return div().p(16).text_size(12).text_color(t.muted).child("现在没有开着的 Codex 标签。");
    if (this.view === "archived") return div().p(16).text_size(12).text_color(t.muted).child("没有已归档的会话。");
    return div().p(16).text_size(12).text_color(t.muted).child("没有 Codex 会话。");
  }

  row(thread, t, now, plans) {
    const plan = Array.isArray(plans) ? plans.find((item) => item.sessionId === thread.id) : null;
    const state = this.threadState(thread);
    const dot = state === "working" ? t.working : state === "blocked" ? t.blocked : state === "done" ? t.done : state === "idle" ? t.idle : null;
    const ctx = thread.context;
    const pct = ctx && typeof ctx.usedPercent === "number" ? ctx.usedPercent : null;
    const pctTone = pct === null ? t.dim : pct >= 80 ? t.ansi1 : pct >= 60 ? t.ansi3 : t.muted;
    const parts = [];
    if (state) parts.push(STATE_WORD[state] ?? state);
    if (thread.cwd) parts.push(shortCwd(thread.cwd, home()));
    if (thread.model) parts.push(thread.reasoning ? `${thread.model} ${thread.reasoning}` : thread.model);
    const detail = parts.join(" · ");
    const archivedView = this.view === "archived";
    return h_flex().id(`cx-row-${thread.id}`).mx(6).px(8).py(6).gap(8).items_start().rounded(8).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.openThread(thread))
      .tooltip(`${thread.name}\n${thread.id}\n${thread.cwd ?? ""}`)
      .child(div().size(7).flex_none().mt(5).rounded(4).bg(dot ?? t.raised).border_1().border_color(dot ?? t.border))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(thread.name))
          .when(pct !== null, (el) => el.child(div().flex_none().text_size(10.5).text_color(pctTone).child(`${pct}%`))))
        .child(h_flex().gap(6).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(detail))
          .child(div().flex_none().text_size(10.5).text_color(t.dim).child(ago(thread.updatedAt, now))))
        .when(Boolean(plan), (el) =>
          el.child(div().min_w(0).truncate().text_size(10.5).text_color(t.working).tooltip(plan.detail).child(plan.text))))
      .child(h_flex().id(`cx-msg-${thread.id}`).h(22).px(6).flex_none().items_center().rounded(6).text_size(10.5).cursor_pointer()
        .text_color(t.muted).hover((s) => s.bg(t.selected).text_color(t.foreground))
        .when(this.msgTarget?.id === thread.id, (el) => el.bg(t.selected).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.openComposer(thread, cx); })
        .child("发话"))
      .child(h_flex().id(`cx-arch-${thread.id}`).h(22).px(6).flex_none().items_center().rounded(6).text_size(10.5).cursor_pointer()
        .text_color(t.muted).hover((s) => s.bg(t.selected).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggleArchive(thread, cx); })
        .child(archivedView ? "恢复" : "归档"));
  }

  footer(t, data, threads) {
    const shown = threads.length;
    const total = data && Array.isArray(data.threads) ? data.threads.length : 0;
    const count = (shown === total ? `${total} 条` : `${shown} / ${total} 条`) + (data?.hasMore ? " · 还有更多" : "");
    return h_flex().h(36).flex_none().px(12).gap(8).items_center().border_t(1).border_color(t.border)
      .child(div().text_size(10.5).text_color(t.dim).child(count))
      .when(data?.source === "sqlite", (el) => el.child(div().text_size(10.5).text_color(t.ansi3).child("app-server 不可用，读的 sqlite")))
      .child(div().flex_1())
      .child(this.textButton("cx-new", "新建会话", t, () => this.newThread(), true));
  }
}
