// 待办：本机个人待办清单，吸收 herdr 社区里几家最好用的设计——
// over9k-todo 的自然语言快速添加和 #标签、herdr-kanban 的优先级/搜索/归档/撤销、
// herdr-taskr 的今天/即将到期的分组、corral 的「交给 agent 跑 + 人工确认完成」。
// 数据存在 app home 的 data/musey-todo/tasks.json，不联网。
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { appHome, checking, theme, run, settings, exec, focused, readTextFile, writeTextFile, knownAgents, home, pickFolder, shared, watchFolder } from "herdr";
import * as fs from "fs/promises";
import { PLAN_STATUS_LABEL, PLAN_STATUS_MARK, activePlans, formatPlanTime, planLabel, planProgress } from "./lib/plan.js";
import { parseQueueResult, parseThreadsResult, queueArgs, shortThreadId } from "./lib/queue.js";
import { TODO_NAMES, parseTodoMd, setDone, suggestions } from "./lib/todomd.js";
import {
  emptyStore, normalizeStore, addTask, toggleTask, updateTask, archiveTask, deleteTask, moveTask,
  setAgent, groupsFor, counts, allTags, allProjects, parseQuickAdd, agentPrompt, dueLabel, PRIORITY_LABEL,
} from "./lib/todo.js";

const DIR = () => `${appHome()}/data/musey-todo`;
const FILE = () => `${DIR()}/tasks.json`;
const VIEWS = [["today", "今天"], ["upcoming", "即将到来"], ["all", "全部"], ["done", "已完成"], ["archived", "已归档"]];
const PRI = [[0, "无"], [1, "低"], [2, "中"], [3, "高"]];
const REPEATS = [["", "不重复"], ["day", "每天"], ["weekday", "工作日"], ["week", "每周"], ["month", "每月"]];
const pad2 = (n) => String(n).padStart(2, "0");

// 编辑框里显示的截止时间：整天写日期，带时间再加 HH:MM。
function dueInput(task) {
  if (task.due == null) return "";
  const d = new Date(task.due);
  const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return task.allDay ? date : `${date} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function parseDueText(text, now = Date.now()) {
  const s = String(text ?? "").trim();
  if (!s) return { due: null, allDay: true };
  const p = parseQuickAdd(s, now);
  return { due: p.due, allDay: p.allDay };
}

const parseTags = (text) => [...new Set(String(text ?? "").split(/[\s,，]+/).map((x) => x.replace(/^#/, "").trim()).filter(Boolean))];

export default class Todo extends View {
  init(_props, cx) {
    this.store = null; // 读盘之前是 null
    this.raw = null; // 上次读 / 写的文本，写回时做 CAS
    this.view = "today";
    this.open = null; // 打开的任务 id
    this.draft = null; // 编辑中的输入状态
    this.tag = "";
    this.project = "";
    this.undo = null; // 最近一次改动前的快照
    this.error = null;
    this.agents = []; // 能启动的 agent
    this.agentKey = null;
    this.agentFolder = null;
    this.threads = null; // 可发话的 Codex 会话；null = 还没拉过
    this.threadsBusy = false;
    this.threadsError = null;
    this.threadId = null; // 选中的会话
    this.queueBusy = false; // 正在向已有会话发话
    this.saving = Promise.resolve();
    this.md = { folder: null, file: null, items: [] }; // 当前项目自己的 TODO.md
    this.mdAt = 0; // 上次读 TODO.md 的时间
    this.rev = shared("musey-todo.rev"); // 快速加待办写盘后 bump，这里据此重读
    this.quick = InputState.new({ placeholder: "添加待办：明天 15:00 交报告 #工作 !高" });
    this.quick.on("change", (_e, cx) => cx.notify());
    this.quick.on("submit", (_e, cx) => this.add(cx));
    this.search = InputState.new({ placeholder: "搜索待办…" });
    this.search.on("change", (_e, cx) => cx.notify());
    cx.spawn(async (cx) => {
      try { this.raw = await readTextFile(FILE()); } catch { this.raw = null; }
      this.store = normalizeStore(this.raw);
      cx.notify();
    });
    // 外部也会写 tasks.json（musey-quick 浮层、MCP 的 todo_add、手工编辑）：盯住目录，变了就重读。
    cx.spawn(async (cx) => {
      for (;;) {
        try {
          await watchFolder(DIR());
        } catch {
          await cx.sleep(2000);
        }
        await this.reloadFromDisk(cx);
      }
    });
    // 每分钟重画一次：「今天/已逾期」的分组跟着日期走。
    cx.timer.every(60_000, (cx) => { if (!this.open) cx.notify(); });
    // 项目自己的 TODO.md：每 15 秒看一眼（换目录立刻看）。
    cx.timer.every(15_000, (cx) => this.readTodoMd(cx));
    this.readTodoMd(cx);
  }

  task(id = this.open) { return this.store?.tasks.find((t) => t.id === id) ?? null; }

  // 盘上文件变了（外部写入）：内容和内存里一致就不动，避免覆盖正在编辑的状态。
  async reloadFromDisk(cx) {
    await this.saving.catch(() => {});
    let text = null;
    try { text = await readTextFile(FILE()); } catch { text = null; }
    if (text === this.raw) return;
    this.raw = text;
    this.store = normalizeStore(text);
    this.undo = null;
    cx.notify();
  }

  // 改 store：记一份撤销快照，然后写盘。
  mutate(fn) {
    if (!this.store) return null;
    const before = this.store;
    const next = fn(before);
    if (!next || next === before) return null;
    this.undo = { store: before, at: Date.now() };
    this.store = next;
    this.error = null;
    this.persist(next);
    return next;
  }

  // 写盘串行做，写失败（别的副本刚改过）就重读一次再写，最后以内存为准。
  persist(store) {
    if (checking()) return; // `herdr-app check` 不能留下文件
    const text = `${JSON.stringify(store, null, 2)}\n`;
    this.saving = this.saving.then(async () => {
      try {
        await fs.mkdir(DIR(), { recursive: true });
        try {
          await writeTextFile(FILE(), text, this.raw);
        } catch {
          this.raw = await readTextFile(FILE()).catch(() => null);
          await writeTextFile(FILE(), text, this.raw);
        }
        this.raw = text;
      } catch (e) {
        this.error = `保存失败：${e?.message ?? e}`;
      }
    });
  }

  add(cx) {
    const text = this.quick.value().trim();
    if (!text) return;
    try {
      let created = null;
      this.mutate((s) => { const r = addTask(s, text, Date.now()); created = r.task; return r.store; });
      this.quick.set_value("");
      // 加了条没日期的待办时，今天视图里看不到——切到全部。
      if (created && created.due == null && (this.view === "today" || this.view === "upcoming")) this.view = "all";
      if (created && created.due != null && this.view === "archived") this.view = "today";
    } catch (e) { this.error = String(e.message ?? e); }
    cx.notify();
  }

  undoLast(cx) {
    if (!this.undo) return;
    const prev = this.undo.store;
    this.undo = null;
    this.store = prev;
    this.persist(prev);
    cx.notify();
  }

  openTask(id, cx) {
    const t = this.task(id);
    if (!t) return;
    this.open = id;
    this.error = null;
    this.threadId = null;
    const input = (value, placeholder) => InputState.new({ value: value ?? "", placeholder });
    this.draft = {
      title: input(t.title, "标题"),
      notes: TextareaState.new({ value: t.notes ?? "", placeholder: "备注…" }),
      due: input(dueInput(t), "明天 15:00 / 2027-01-05"),
      tags: input(t.tags.map((x) => `#${x}`).join(" "), "#工作 #个人"),
      project: input(t.project ?? "", "@项目"),
      sub: input("", "加子任务，回车确认"),
    };
    this.draft.notes.set_auto_grow?.(3, 10);
    for (const s of Object.values(this.draft)) s.on?.("change", (_e, cx) => cx.notify());
    this.draft.sub.on?.("submit", (_e, cx) => this.addSubtask(cx));
    this.draft.title.on?.("submit", (_e, cx) => this.saveDraft(cx));
    if (!this.agents.length) cx.spawn(async (cx) => {
      try { this.agents = (await knownAgents()).filter((a) => a.installed); } catch { this.agents = []; }
      this.agentKey ??= this.agents[0]?.key ?? null;
      cx.notify();
    });
    this.loadThreads(cx);
    cx.notify();
  }

  closeTask(cx) { this.open = null; this.draft = null; this.error = null; cx.notify(); }

  saveDraft(cx) {
    const t = this.task();
    if (!t || !this.draft) return;
    const title = this.draft.title.value().trim();
    if (!title) { this.error = "标题不能为空"; return cx.notify(); }
    const { due, allDay } = parseDueText(this.draft.due.value());
    const patch = {
      title,
      notes: this.draft.notes.value(),
      due, allDay,
      tags: parseTags(this.draft.tags.value()),
      project: this.draft.project.value().replace(/^@/, "").trim(),
    };
    this.mutate((s) => updateTask(s, t.id, patch, Date.now()));
    this.error = null;
    cx.notify();
  }

  addSubtask(cx) {
    const t = this.task();
    const title = this.draft?.sub.value().trim();
    if (!t || !title) return;
    const subtasks = [...t.subtasks, { id: `s${Date.now().toString(36)}`, title, done: false }];
    this.mutate((s) => updateTask(s, t.id, { subtasks }, Date.now()));
    this.draft.sub.set_value("");
    cx.notify();
  }

  toggleSubtask(subId, cx) {
    const t = this.task();
    if (!t) return;
    const subtasks = t.subtasks.map((s) => (s.id === subId ? { ...s, done: !s.done } : s));
    this.mutate((s) => updateTask(s, t.id, { subtasks }, Date.now()));
    cx.notify();
  }

  removeSubtask(subId, cx) {
    const t = this.task();
    if (!t) return;
    this.mutate((s) => updateTask(s, t.id, { subtasks: t.subtasks.filter((x) => x.id !== subId) }, Date.now()));
    cx.notify();
  }

  sendToAgent(cx) {
    const t = this.task();
    if (!t) return;
    const agent = this.agents.find((a) => a.key === this.agentKey);
    if (!agent) { this.error = "没有可用的 agent（先在 Herdr 里装一个）"; return cx.notify(); }
    this.saveDraft(cx);
    const fresh = this.task() ?? t;
    run("tab.new", {
      name: `待办：${fresh.title}`.slice(0, 60),
      folder: this.agentFolder ?? home(),
      argv: agent.run,
      task: agentPrompt(fresh),
    });
    this.mutate((s) => setAgent(s, fresh.id, { at: Date.now(), confirmed: false }, Date.now()));
    this.error = null;
    cx.notify();
  }

  // 拉取可发话的 Codex 会话：会话列表由 musey-codex 的脚本走官方 app-server 取。
  loadThreads(cx) {
    if (this.threadsBusy) return;
    this.threadsBusy = true;
    this.threadsError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let parsed;
      try {
        const script = `${appHome()}/mods/musey-codex/lib/codex_sessions.py`;
        const args = ["-u", script, "--app-home", appHome(), "--targets-json", "[]"];
        parsed = parseThreadsResult(await exec("python3", args, { timeout: 15000 }));
      } catch (e) {
        parsed = parseThreadsResult(e);
      }
      this.threadsBusy = false;
      this.threads = parsed.threads;
      this.threadsError = parsed.error;
      if (this.threadId && !this.threads.some((th) => th.id === this.threadId)) this.threadId = null;
      cx.notify();
    });
  }

  sendToThread(cx) {
    const t = this.task();
    if (!t || this.queueBusy) return;
    const thread = this.threads?.find((x) => x.id === this.threadId);
    if (!thread) { this.error = "先选一个 Codex 会话"; return cx.notify(); }
    this.saveDraft(cx);
    if (this.error) return cx.notify();
    const fresh = this.task() ?? t;
    let args;
    try {
      args = queueArgs(thread.id, agentPrompt(fresh));
    } catch (e) {
      this.error = String(e?.message ?? e);
      return cx.notify();
    }
    this.queueBusy = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let parsed;
      try {
        parsed = parseQueueResult(await exec("codex", args, { cwd: thread.cwd || home(), timeout: 20000 }));
      } catch (e) {
        parsed = parseQueueResult(e);
      }
      this.queueBusy = false;
      if (!parsed.ok) {
        this.error = parsed.error;
        cx.notify();
        return;
      }
      this.mutate((s) => updateTask(s, fresh.id, {
        agent: { at: Date.now(), confirmed: false },
        thread: { id: thread.id, name: thread.name },
      }, Date.now()));
      this.error = null;
      cx.notify();
    });
  }

  confirmAgentDone(cx) {
    const t = this.task();
    if (!t) return;
    this.mutate((s) => {
      const done = toggleTask(s, t.id, Date.now());
      return updateTask(done, t.id, { agent: { ...(t.agent ?? {}), confirmed: true } }, Date.now());
    });
    const next = this.task(t.id);
    if (next) this.tickTodoMd(next.title, next.done);
    cx.notify();
  }

  // ---- 项目自己的 TODO.md（抄 over9k-todo 的切片）----
  readTodoMd(cx) {
    if (checking()) return;
    const folder = focused()?.cwd ?? this.agentFolder ?? home();
    if (!folder) return;
    if (this.md.folder === folder && Date.now() - this.mdAt < 15_000) return;
    if (this.md.folder !== folder) {
      this.md = { folder, file: null, items: [] };
    }
    this.mdAt = Date.now();
    cx.spawn(async (cx) => {
      let file = null;
      let text = "";
      for (const name of TODO_NAMES) {
        try {
          text = await fs.readFile(`${folder}/${name}`, "utf8");
          file = name;
          break;
        } catch {
          // 试下一个候选名
        }
      }
      if (this.md.folder !== folder) return;
      const items = file ? parseTodoMd(text) : [];
      if (file === this.md.file && JSON.stringify(items) === JSON.stringify(this.md.items)) return;
      this.md = { folder, file, items };
      cx.notify();
    });
  }

  addFromMd(text, cx) {
    try {
      this.mutate((s) => addTask(s, text, Date.now()).store);
      cx.notify();
    } catch (e) {
      this.error = String(e?.message ?? e);
      cx.notify();
    }
  }

  addAllFromMd(cx) {
    try {
      for (const text of suggestions(this.store, this.md.items)) this.mutate((s) => addTask(s, text, Date.now()).store);
      cx.notify();
    } catch (e) {
      this.error = String(e?.message ?? e);
      cx.notify();
    }
  }

  // 勾上 / 取消待办时，项目 TODO.md 里同名的 checkbox 行跟着变。
  tickTodoMd(title, done) {
    if (checking() || !this.md.file || !this.md.folder) return;
    const path = `${this.md.folder}/${this.md.file}`;
    const folder = this.md.folder;
    (async () => {
      try {
        const text = await fs.readFile(path, "utf8");
        const next = setDone(text, title, done);
        if (next == null) return;
        await writeTextFile(path, next, text);
        if (this.md.folder === folder) this.md.items = parseTodoMd(next);
      } catch {
        // 读不到或被别人刚改过：下一轮 15 秒重读会拿到最新
      }
    })();
  }

  toggle(task, cx) {
    this.mutate((s) => toggleTask(s, task.id, Date.now()));
    const next = this.task(task.id);
    if (next) this.tickTodoMd(next.title, next.done);
    cx.notify();
  }

  mdBlock(t, cx) {
    const sug = suggestions(this.store, this.md.items);
    const header = h_flex().gap(6).items_center()
      .child(div().font_semibold().text_size(11.5).child("项目 TODO.md"))
      .child(div().text_size(10).text_color(t.dim).child(this.md.file ?? ""))
      .child(div().flex_1())
      .when(sug.length > 0, (el) => el.child(this.textButton("todo-md-all", "全部加入", t, (cx) => this.addAllFromMd(cx))));
    return v_flex().id("todo-md").flex_none().px(12).pt(10).pb(10).gap(6).border_b(1).border_color(t.border)
      .child(header)
      .when(sug.length === 0, (el) => el.child(div().text_size(10.5).text_color(t.dim).child("TODO.md 的条目都已在待办里。")))
      .children(sug.slice(0, 5).map((text, i) => h_flex().id(`todo-md-item-${i}`).gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(text))
        .child(this.textButton(`todo-md-add-${i}`, "加入待办", t, (cx) => this.addFromMd(text, cx)))))
      .when(sug.length > 5, (el) => el.child(div().text_size(10.5).text_color(t.dim).child(`还有 ${sug.length - 5} 条`)));
  }

  // ---- 画面 ----
  render(cx) {
    const t = theme();
    if (this.store === null) return this.shell(t, div().p(14).text_color(t.dim).child("加载中…"));
    this.syncExternal(cx);
    return this.shell(t, this.open ? this.detail(t) : this.body(t, cx));
  }

  // 快速加待办（musey-quick）直接写同一个 tasks.json：它写完后 bump shared("musey-todo.rev")，
  // 这里跟着重读一次，免得内存里的旧 store 压过新加的那条。
  syncExternal(cx) {
    const rev = shared("musey-todo.rev");
    if (rev === undefined || rev === this.rev) return;
    this.rev = rev;
    cx.spawn(async (cx) => {
      await this.saving.catch(() => {});
      try { this.raw = await readTextFile(FILE()); } catch { this.raw = null; }
      this.store = normalizeStore(this.raw);
      this.undo = null;
      cx.notify();
    });
  }

  shell(t, body) {
    const c = this.store ? counts(this.store, Date.now()) : { all: 0 };
    const plans = this.store && !this.open ? this.livePlans() : [];
    return v_flex().id("musey-todo").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background)
      .border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(this.open), (el) => el.child(this.iconButton("td-back", "‹", t, (cx) => this.closeTask(cx))))
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(this.open ? "待办详情" : "待办"))
        .when(!this.open && Boolean(this.store), (el) => el.child(h_flex().gap(6).items_center()
          .child(div().text_size(11).text_color(t.dim).child(`我的待办 ${c.all}`))
          .when(plans.length > 0, (x) => x.child(h_flex().id("todo-codex-count").h(20).px(7).items_center().rounded_full()
            .bg(t.selected).text_size(10.5).text_color(t.accent).child(`Codex 正在做 ${plans.length}`)))))
        .when(Boolean(this.undo), (el) => el.child(this.textButton("td-undo", "撤销", t, (cx) => this.undoLast(cx)))))
      .child(body);
  }

  iconButton(id, label, t, onClick) {
    return h_flex().id(id).h(24).px(7).flex_none().items_center().justify_center().rounded(6).text_size(15).text_color(t.muted)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => onClick(cx)).child(label);
  }

  textButton(id, label, t, onClick, solid = false, disabled = false) {
    return h_flex().id(id).h(26).px(9).flex_none().items_center().justify_center().rounded(7).text_size(11.5).cursor_pointer()
      .bg(solid ? t.solid : t.raised).text_color(solid ? t.solid_foreground : t.muted)
      .border_1().border_color(solid ? t.solid : t.border).hover((s) => s.opacity(0.85))
      .when(disabled, (s) => s.opacity(0.45))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { if (!disabled) onClick(cx); }).child(label);
  }

  input(id, state, t, height = 30) {
    return div().id(id).h(height).px(9).flex().items_center().rounded(7).border_1().border_color(t.input).bg(t.background)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Input.new(state).h_full().w_full().text_size(12));
  }

  body(t, cx) {
    this.readTodoMd(cx); // 换了目录立刻读，不等 15 秒的定时器
    const now = Date.now(), c = counts(this.store, now);
    const groups = groupsFor(this.store, this.view, { now, query: this.search.value(), tag: this.tag, project: this.project });
    const tags = allTags(this.store), projects = allProjects(this.store);
    const hint = this.quickHint(now);
    const plans = this.livePlans(now);
    return v_flex().flex_1().min_h(0)
      // Codex 自己的计划放在最上面：自动同步，不用人操作。
      .when(plans.length > 0, (el) => el.child(this.plansBlock(plans, t, now)))
      // 项目自己的 TODO.md：只列还没进待办的条目。
      .when(Boolean(this.md.file), (el) => el.child(this.mdBlock(t, cx)))
      // 视图切换
      .child(h_flex().px(12).pt(10).gap(4).flex_wrap().children(VIEWS.map(([key, label]) => {
        const on = this.view === key;
        const n = { today: c.today, upcoming: c.upcoming, all: c.all, done: c.done, archived: c.archived }[key];
        return h_flex().id(`todo-view-${key}`).h(26).px(8).gap(5).items_center().rounded(7).cursor_pointer()
          .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.view = key; cx.notify(); })
          .child(label)
          .child(div().text_size(10.5).text_color(t.dim).child(String(n)));
      })))
      // 快速添加
      .child(v_flex().px(12).pt(8).gap(4)
        .child(h_flex().gap(6).items_center()
          .child(div().flex_1().child(this.input("todo-quick", this.quick, t, 32)))
          .child(this.textButton("todo-add", "添加", t, (cx) => this.add(cx), true)))
        .when(Boolean(hint), (el) => el.child(div().px(2).text_size(10.5).text_color(t.dim).child(hint))))
      // 搜索 + 筛选
      .child(h_flex().px(12).pt(8).gap(6).items_center()
        .child(div().flex_1().child(this.input("todo-search", this.search, t, 26)))
        .when(tags.length > 0, (el) => el.child(h_flex().gap(4).flex_wrap().children(tags.slice(0, 4).map((tag) =>
          h_flex().id(`todo-tag-${tag}`).h(24).px(7).items_center().rounded(12).text_size(11).cursor_pointer()
            .bg(this.tag === tag ? t.selected : t.raised).text_color(this.tag === tag ? t.foreground : t.muted)
            .border_1().border_color(this.tag === tag ? t.accent : t.border)
            .on_click((_e, cx) => { this.tag = this.tag === tag ? "" : tag; cx.notify(); }).child(`#${tag}`))))))
      .when(projects.length > 0, (el) => el.child(h_flex().px(12).pt(6).gap(4).flex_wrap().children(projects.map((p) =>
        h_flex().id(`todo-proj-${p}`).h(22).px(7).items_center().rounded(6).text_size(11).cursor_pointer()
          .bg(this.project === p ? t.selected : t.raised).text_color(this.project === p ? t.foreground : t.muted)
          .on_click((_e, cx) => { this.project = this.project === p ? "" : p; cx.notify(); }).child(`@${p}`)))))
      .when(Boolean(this.error), (el) => el.child(div().px(14).pt(6).text_size(11.5).text_color(t.ansi1).child(this.error)))
      // 列表
      .child(div().id("todo-list").flex_1().min_h(0).mt(6).overflow_y_scrollbar()
        .when(groups.length === 0, (el) => el.child(this.empty(t)))
        .children(groups.flatMap((g) => [
          h_flex().px(16).pt(10).pb(3).gap(6).text_size(10.5).font_semibold().text_color(t.dim)
            .child(g.title).child(div().font_normal().child(String(g.tasks.length))),
          ...g.tasks.map((task) => this.row(task, t)),
        ])));
  }

  // Codex 正在跑的会话的当前计划：读 hooks.plans（hooks 模块自动写），只读、自动刷新。
  livePlans(now = Date.now()) {
    const raw = shared("hooks.plans");
    const list = Array.isArray(raw) && raw.length > 0 ? raw : (shared("hooks.plan") ? [shared("hooks.plan")] : []);
    return activePlans(list, shared("hooks.sessions"), now);
  }

  plansBlock(plans, t, now = Date.now()) {
    const shown = plans.slice(0, 3);
    const hidden = plans.length - shown.length;
    return v_flex().id("todo-codex-plans").flex_none().px(12).pt(10).pb(10).gap(6).border_b(1).border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().font_semibold().text_size(11.5).child("Codex 正在做"))
        .child(div().text_size(10).text_color(t.dim).child("自动跟随计划，不用手动导入"))
        .child(div().flex_1())
        .child(div().text_size(10.5).text_color(t.dim).child(`${plans.length} 个会话`)))
      .children(shown.map((plan) => this.planCard(plan, t, now)))
      .when(hidden > 0, (el) => el.child(div().text_size(10.5).text_color(t.dim).child(`还有 ${hidden} 个会话的计划`)));
  }

  planCard(plan, t, now = Date.now()) {
    const tone = (status) => (status === "completed" ? t.ansi2 : status === "in_progress" ? t.working : t.dim);
    const { done, total } = planProgress(plan);
    const session = plan.session;
    const meta = [
      plan.terminal,
      planLabel(plan),
      formatPlanTime(plan.at, now) ? `${formatPlanTime(plan.at, now)} 更新` : "",
      session?.last_tool ? `最近 ${session.last_tool}` : "",
    ].filter(Boolean).join(" · ");
    return v_flex().id(`todo-plan-${plan.sessionId}`).p(8).gap(4).rounded(8).bg(t.raised).border_1().border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(meta))
        .child(div().flex_1())
        .child(div().text_size(10).text_color(t.muted).child(`${done}/${total}`)))
      .child(v_flex().id(`todo-plan-steps-${plan.sessionId}`).gap(2).children(plan.steps.map((step) =>
        h_flex().gap(5).items_start()
          .child(div().flex_none().text_size(11).text_color(tone(step.status)).child(PLAN_STATUS_MARK[step.status]))
          .child(div().flex_1().min_w(0).text_size(11.5)
            .when(step.status === "completed", (x) => x.line_through().text_color(t.dim))
            .child(step.step))
          .child(div().flex_none().text_size(10).text_color(tone(step.status)).child(PLAN_STATUS_LABEL[step.status])))));
  }

  // 快速添加框下面的实时解析提示。
  quickHint(now) {
    const text = this.quick.value().trim();
    if (!text) return "";
    try {
      const p = parseQuickAdd(text, now);
      if (!p.title) return "";
      const bits = [p.title];
      if (p.due != null) bits.push(dueLabel({ due: p.due, allDay: p.allDay }, now));
      if (p.priority) bits.push(`优先级 ${PRIORITY_LABEL[p.priority]}`);
      for (const tag of p.tags) bits.push(`#${tag}`);
      if (p.project) bits.push(`@${p.project}`);
      if (p.repeat) bits.push({ day: "每天", weekday: "工作日", week: "每周", month: "每月" }[p.repeat]);
      return bits.join(" · ");
    } catch { return ""; }
  }

  empty(t) {
    if (this.search.value().trim() || this.tag || this.project) return div().p(16).text_size(12).text_color(t.muted).child("没有匹配的待办。");
    if (this.view === "today") return div().p(16).text_size(12).text_color(t.muted)
      .child("我的待办里今天没有到期的任务。在上面的输入框里写一句，例如「明天 15:00 交报告 #工作 !高」。");
    if (this.view === "upcoming") return div().p(16).text_size(12).text_color(t.muted).child("接下来没有排期的我的待办。");
    if (this.view === "archived") return div().p(16).text_size(12).text_color(t.muted).child("还没有归档的我的待办。");
    return div().p(16).text_size(12).text_color(t.muted).child("我的待办还是空的。");
  }

  row(task, t) {
    const now = Date.now();
    const overdue = !task.done && task.due != null && task.due < now;
    const priColor = task.priority === 3 ? t.ansi1 : task.priority === 2 ? t.ansi3 : task.priority === 1 ? t.dim : null;
    return h_flex().id(`todo-row-${task.id}`).mx(8).px(8).py(6).gap(8).items_start().rounded(8).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.openTask(task.id, cx))
      .child(h_flex().id(`todo-check-${task.id}`).size(18).flex_none().mt(1).items_center().justify_center().rounded_full()
        .border_1().border_color(task.done ? t.ansi2 : overdue ? t.ansi1 : t.input).cursor_pointer()
        .when(task.done, (el) => el.bg(t.ansi2))
        .tooltip(task.done ? "取消完成" : "完成")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggle(task, cx); })
        .when(task.done, (el) => el.child(svg("mods/musey-todo/check.svg").size(11).text_color(t.solid_foreground))))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(12.5).when(task.done, (el) => el.line_through().text_color(t.dim)).child(task.title))
        .when(Boolean(task.notes.trim()) || task.due != null || task.tags.length || task.project || task.subtasks.length || task.agent, (el) => el
          .child(h_flex().gap(6).flex_wrap().text_size(10.5).text_color(t.muted)
            .when(task.due != null, (x) => x.child(div().text_color(overdue ? t.ansi1 : t.muted).child(dueLabel(task, now))))
            .when(task.subtasks.length > 0, (x) => x.child(div().child(`${task.subtasks.filter((s) => s.done).length}/${task.subtasks.length} 子任务`)))
            .when(Boolean(task.project), (x) => x.child(div().text_color(t.accent).child(`@${task.project}`)))
            .children(task.tags.map((tag) => div().child(`#${tag}`)))
            .when(Boolean(task.repeat), (x) => x.child(div().child({ day: "每天", weekday: "工作日", week: "每周", month: "每月" }[task.repeat])))
            .when(Boolean(task.agent) && !task.agent.confirmed, (x) => x.child(div().text_color(t.working).child("已交给 agent · 待确认"))))))
      .when(Boolean(priColor), (el) => el.child(div().flex_none().mt(2).h(16).px(5).items_center().justify_center().rounded(4)
        .bg(t.raised).text_size(10).text_color(priColor).child(PRIORITY_LABEL[task.priority])));
  }

  // 详情页：编辑、子任务、交给 agent、归档、删除。
  detail(t) {
    const task = this.task();
    if (!task || !this.draft) return div().p(14).text_color(t.dim).child("这条待办不见了。");
    const d = this.draft;
    const label = (text) => div().text_size(11).font_semibold().text_color(t.dim).child(text);
    const section = (text, control) => v_flex().gap(4).child(label(text)).child(control);
    const pill = (id, on, text, onClick, accent = false) => h_flex().id(id).h(24).px(8).items_center().rounded(6).text_size(11.5).cursor_pointer()
      .bg(on ? t.selected : t.raised).text_color(on ? t.foreground : t.muted)
      .border_1().border_color(on ? (accent ? accent : t.accent) : t.border).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { onClick(cx); cx.notify(); }).child(text);
    return div().id("todo-detail").flex_1().min_h(0).overflow_y_scrollbar().p(12)
      .child(v_flex().gap(10)
        .child(section("标题", this.input("td-title", d.title, t)))
        .child(section("备注", div().p(8).rounded(7).border_1().border_color(t.input).bg(t.background)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Textarea.new(d.notes).w_full().text_size(12))))
        .child(h_flex().gap(8)
          .child(div().flex_1().child(section("截止（留空 = 没日期）", this.input("td-due", d.due, t))))
          .child(div().flex_1().child(section("项目", this.input("td-project", d.project, t)))))
        .child(section("标签（空格分开）", this.input("td-tags", d.tags, t)))
        .child(section("优先级", h_flex().gap(5).children(PRI.map(([v, name]) =>
          pill(`td-pri-${v}`, task.priority === v, name, () => this.mutate((s) => updateTask(s, task.id, { priority: v }, Date.now())))))))
        .child(section("重复", h_flex().gap(5).flex_wrap().children(REPEATS.map(([v, name]) =>
          pill(`td-repeat-${v || "none"}`, task.repeat === v, name, () => this.mutate((s) => updateTask(s, task.id, { repeat: v }, Date.now())))))))
        .child(v_flex().gap(4).child(label(`子任务`))
          .when(task.subtasks.length > 0, (el) => el.child(v_flex().gap(2).children(task.subtasks.map((sub) =>
            h_flex().id(`td-sub-${sub.id}`).gap(7).items_center().py(2)
              .child(h_flex().id(`td-sub-check-${sub.id}`).size(15).flex_none().items_center().justify_center().rounded_full().cursor_pointer()
                .border_1().border_color(sub.done ? t.ansi2 : t.input).when(sub.done, (x) => x.bg(t.ansi2))
                .on_click((_e, cx) => this.toggleSubtask(sub.id, cx)))
              .child(div().flex_1().min_w(0).truncate().text_size(12).when(sub.done, (x) => x.line_through().text_color(t.dim)).child(sub.title))
              .child(this.iconButton(`td-sub-rm-${sub.id}`, "×", t, (cx) => this.removeSubtask(sub.id, cx)))))))
          .child(this.input("td-sub-new", d.sub, t)))
        .when(Boolean(this.error), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(this.error)))
        .child(h_flex().gap(6).items_center()
          .child(this.textButton("td-save", "保存修改", t, (cx) => this.saveDraft(cx), true))
          .child(div().flex_1())
          .child(this.textButton("td-up", "↑", t, (cx) => { this.mutate((s) => moveTask(s, task.id, -1)); cx.notify(); }))
          .child(this.textButton("td-down", "↓", t, (cx) => { this.mutate((s) => moveTask(s, task.id, 1)); cx.notify(); })))
        .child(v_flex().gap(6).p(10).rounded(10).bg(t.raised)
          .child(label("交给 agent 去做"))
          .when(this.agents.length > 0, (el) => el.child(h_flex().gap(5).flex_wrap().children(this.agents.map((a) =>
            pill(`td-agent-${a.key}`, this.agentKey === a.key, a.name, () => { this.agentKey = a.key; })))))
          .when(this.agents.length === 0, (el) => el.child(div().text_size(11).text_color(t.muted).child("没有找到可启动的 agent。")))
          .child(h_flex().gap(6).items_center()
            .child(this.textButton("td-folder", this.agentFolder ? `📁 ${this.agentFolder}` : "选文件夹（默认主目录）", t, (cx) => cx.spawn(async (cx) => {
              const dir = await pickFolder({ prompt: "待办交给 agent 时在哪个文件夹跑" });
              if (dir) this.agentFolder = dir;
              cx.notify();
            })))
            .child(this.textButton("td-send", "新建 tab 交给 agent", t, (cx) => this.sendToAgent(cx), true)))
          .when(Boolean(task.agent) && !task.agent.confirmed, (el) => el
            .child(div().text_size(11).text_color(t.working).child("已经交给 agent 了。它说做完了之后，按这里确认："))
            .child(this.textButton("td-confirm", "确认完成这条待办", t, (cx) => this.confirmAgentDone(cx), true))))
        .child(v_flex().gap(6).p(10).rounded(10).bg(t.raised)
          .child(h_flex().gap(6).items_center()
            .child(label("发给已有 Codex 会话"))
            .child(div().flex_1())
            .child(this.textButton("td-thread-refresh", this.threadsBusy ? "刷新中…" : "刷新", t, (cx) => this.loadThreads(cx), false, this.threadsBusy)))
          .when(this.threadsBusy && !(this.threads?.length), (el) => el
            .child(div().text_size(11).text_color(t.muted).child("正在拉取 Codex 会话…")))
          .when(Boolean(this.threadsError), (el) => el
            .child(div().text_size(11).text_color(t.ansi1).child(this.threadsError)))
          .when(Boolean(this.threads?.length), (el) => el
            .child(v_flex().id("td-thread-list").gap(4).max_h(180).overflow_y_scrollbar().children(this.threads.map((thread) => {
              const on = this.threadId === thread.id;
              return v_flex().id(`td-thread-${thread.id}`).gap(1).px(8).py(5).rounded(6).cursor_pointer()
                .bg(on ? t.selected : t.background).border_1().border_color(on ? t.accent : t.border)
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => { this.threadId = thread.id; cx.notify(); })
                .child(h_flex().gap(6).items_center()
                  .child(div().flex_1().min_w(0).truncate().text_size(11.5).child(thread.name))
                  .child(div().flex_none().text_size(10).text_color(t.dim).child(shortThreadId(thread.id))))
                .child(div().min_w(0).truncate().text_size(10).text_color(t.dim).child(thread.cwd || "（未知目录）"));
            }))))
          .child(h_flex().gap(6).items_center()
            .child(this.textButton("td-queue-send", this.queueBusy ? "发送中…" : "发到该会话", t, (cx) => this.sendToThread(cx), true, this.queueBusy))
            .when(Boolean(task.thread), (el) => el
              .child(div().min_w(0).truncate().text_size(10.5).text_color(t.dim)
                .child(`上次发给：${task.thread.name || "未命名会话"} · ${shortThreadId(task.thread.id)}`)))))
        .child(h_flex().gap(6)
          .child(this.textButton("td-toggle", task.done ? "恢复未完成" : "标记完成", t, (cx) => this.toggle(task, cx)))
          .child(this.textButton("td-archive", task.archived ? "取消归档" : "归档", t, (cx) => { this.mutate((s) => archiveTask(s, task.id, !task.archived, Date.now())); cx.notify(); }))
          .child(div().flex_1())
          .child(this.textButton("td-delete", "删除", t, (cx) => {
            this.mutate((s) => deleteTask(s, task.id));
            this.closeTask(cx);
          }))));
  }
}
