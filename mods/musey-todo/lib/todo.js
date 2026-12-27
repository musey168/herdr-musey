// 待办的数据模型、自然语言解析、视图筛选。纯函数，不 import herdr / gpui-kit，
// 所以 `node --test` 能直接跑。设计参考 herdr 社区里最好用的几家：
// over9k-todo 的自然语言 + #标签、herdr-kanban 的优先级/标签/归档/搜索、
// herdr-taskr 的截止提醒和阶段、corral 的「挂到 agent + 人工确认」。

const DAY = 86_400_000;
const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];

const pad2 = (n) => String(n).padStart(2, "0");
export const dayStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const dayEnd = (ms) => dayStart(ms) + DAY - 1;
export const addDays = (ms, n) => { const d = new Date(ms); d.setDate(d.getDate() + n); return d.getTime(); };

let seq = 0;
export function newId(now = Date.now()) {
  seq = (seq + 1) % 4096;
  return `t${now.toString(36)}${seq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export const PRIORITY_LABEL = { 0: "", 1: "低", 2: "中", 3: "高" };

export function emptyStore() {
  return { version: 1, tasks: [] };
}

// 读进来的 JSON 什么样都接住：坏数据丢字段，不整份丢。
export function normalizeStore(raw) {
  let data = raw;
  if (typeof raw === "string") {
    try { data = JSON.parse(raw); } catch { return emptyStore(); }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return emptyStore();
  const tasks = Array.isArray(data.tasks) ? data.tasks : [];
  return {
    version: 1,
    tasks: tasks.filter((t) => t && typeof t === "object" && typeof t.title === "string").map((t) => ({
      id: typeof t.id === "string" ? t.id : newId(),
      title: t.title,
      notes: typeof t.notes === "string" ? t.notes : "",
      due: Number.isFinite(t.due) ? t.due : null,
      allDay: t.allDay !== false,
      priority: [0, 1, 2, 3].includes(t.priority) ? t.priority : 0,
      tags: Array.isArray(t.tags) ? t.tags.filter((x) => typeof x === "string" && x) : [],
      project: typeof t.project === "string" ? t.project : "",
      done: Boolean(t.done),
      doneAt: Number.isFinite(t.doneAt) ? t.doneAt : null,
      archived: Boolean(t.archived),
      createdAt: Number.isFinite(t.createdAt) ? t.createdAt : Date.now(),
      updatedAt: Number.isFinite(t.updatedAt) ? t.updatedAt : Date.now(),
      repeat: ["", "day", "weekday", "week", "month"].includes(t.repeat) ? t.repeat : "",
      subtasks: Array.isArray(t.subtasks)
        ? t.subtasks.filter((s) => s && typeof s.title === "string").map((s) => ({
            id: typeof s.id === "string" ? s.id : newId(),
            title: s.title,
            done: Boolean(s.done),
          }))
        : [],
      agent: t.agent && typeof t.agent === "object" ? { at: Number.isFinite(t.agent.at) ? t.agent.at : null, confirmed: Boolean(t.agent.confirmed) } : null,
      thread: t.thread && typeof t.thread === "object" && typeof t.thread.id === "string" && t.thread.id
        ? { id: t.thread.id, name: typeof t.thread.name === "string" ? t.thread.name : "" }
        : null,
    })),
  };
}

// ---- 自然语言 ----
// 支持：今天/明天/后天/大后天、周X、下周X、M月D日、YYYY-MM-DD、HH:MM、N点[半]、
// 上午/下午/晚上、每天/每周/每月、#标签、@项目、!高 !中 !低 / !1 !2 !3。
export function parseQuickAdd(text, now = Date.now()) {
  let rest = String(text ?? "");
  const take = (re) => { const m = re.exec(rest); if (!m) return null; rest = rest.replace(m[0], " "); return m; };

  const tags = [];
  const projectMatch = take(/\s@([^\s@#!]+)/);
  const project = projectMatch ? projectMatch[1] : "";
  for (let m; (m = take(/\s?#([^\s#@!]+)/)); ) tags.push(m[1]);

  let priority = 0;
  const pm = take(/\s?!(高|中|低|p?[123]|紧急)\s*/i);
  if (pm) {
    const v = pm[1].toLowerCase();
    priority = v === "高" || v === "紧急" || v === "1" || v === "p1" ? 3 : v === "中" || v === "2" || v === "p2" ? 2 : 1;
  }

  let repeat = "";
  const rm = take(/\s?(每天|每周|每月|每个工作日)\s*/);
  if (rm) repeat = { 每天: "day", 每周: "week", 每月: "month", 每个工作日: "weekday" }[rm[1]];

  // 日期：从具体到模糊。
  let date = null;
  const today = dayStart(now);
  const iso = take(/\s?(\d{4})-(\d{1,2})-(\d{1,2})\s*/);
  if (iso) date = new Date(+iso[1], +iso[2] - 1, +iso[3]).getTime();
  if (date == null) {
    const md = take(/\s?(\d{1,2})月(\d{1,2})[日号]?\s*/);
    if (md) {
      const d = new Date(new Date(now).getFullYear(), +md[1] - 1, +md[2]);
      if (d.getTime() < today) d.setFullYear(d.getFullYear() + 1);
      date = d.getTime();
    }
  }
  if (date == null) {
    const rel = take(/\s?(今天|明天|后天|大后天|昨天)\s*/);
    if (rel) date = addDays(today, { 今天: 0, 明天: 1, 后天: 2, 大后天: 3, 昨天: -1 }[rel[1]]);
  }
  if (date == null) {
    const wd = take(/\s?(下|本|这)?周([一二三四五六日天])\s*/);
    if (wd) {
      const want = wd[2] === "天" ? 0 : "一二三四五六日".indexOf(wd[2]) + 1;
      const cur = new Date(today).getDay();
      // 周一是一周的第一天：「下周一」从下个周一起算。
      const ahead = wd[1] === "下"
        ? 7 - ((cur + 6) % 7) + ((want + 6) % 7)
        : (want - cur + 7) % 7;
      date = addDays(today, ahead);
    }
  }

  // 时间：HH:MM 或 N点[半]，可带 上午/下午/晚上。
  let minutes = null;
  const ampm = /\s?(上午|下午|晚上|今晚|中午|早上|凌晨|傍晚)\s*/.exec(rest);
  const hm = take(/\s?(\d{1,2})[:：](\d{2})\s*/);
  const dian = hm ? null : take(/\s?(\d{1,2})点(半)?\s*/);
  if (hm) minutes = +hm[1] * 60 + +hm[2];
  else if (dian) minutes = +dian[1] * 60 + (dian[2] ? 30 : 0);
  if (minutes != null && ampm) {
    const part = ampm[1];
    rest = rest.replace(ampm[0], " ");
    if (["下午", "晚上", "今晚", "傍晚"].includes(part) && minutes < 12 * 60) minutes += 12 * 60;
    if (part === "中午" && minutes < 11 * 60) minutes += 12 * 60;
  }
  if (minutes != null && (minutes < 0 || minutes > 23 * 60 + 59)) minutes = null;

  let due = null, allDay = true;
  if (date != null) due = date;
  if (minutes != null) {
    if (due == null) {
      // 只写了时间：今天，已经过了就算明天。
      due = today + minutes * 60_000;
      if (due <= now) due += DAY;
    } else {
      due = due + minutes * 60_000;
    }
    allDay = false;
  }

  const title = rest.replace(/\s+/g, " ").trim();
  return { title, due, allDay, priority, tags, project, repeat };
}

// ---- 增删改 ----
export function addTask(store, text, now = Date.now()) {
  const parsed = parseQuickAdd(text, now);
  if (!parsed.title) throw new Error("待办内容不能为空");
  const task = {
    id: newId(now), title: parsed.title, notes: "", due: parsed.due, allDay: parsed.allDay,
    priority: parsed.priority, tags: parsed.tags, project: parsed.project, done: false, doneAt: null,
    archived: false, createdAt: now, updatedAt: now, repeat: parsed.repeat, subtasks: [], agent: null, thread: null,
  };
  return { store: { ...store, tasks: [task, ...store.tasks] }, task };
}

const patchTask = (store, id, patch, now) => ({
  ...store,
  tasks: store.tasks.map((t) => (t.id === id ? { ...t, ...patch, updatedAt: now } : t)),
});

// 下一个重复日期：从 `due` 起往后推，直到落在 `now` 之后。
export function nextRepeat(due, repeat, now) {
  if (!repeat) return null;
  let at = due ?? now;
  for (let i = 0; i < 400; i++) {
    if (repeat === "day") at = addDays(at, 1);
    else if (repeat === "week") at = addDays(at, 7);
    else if (repeat === "month") { const d = new Date(at); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + 1); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); at = d.getTime(); }
    else if (repeat === "weekday") { do { at = addDays(at, 1); } while ([0, 6].includes(new Date(at).getDay())); }
    if (at > now) return at;
  }
  return at;
}

// 勾选 / 取消。重复任务完成时，自动生成下一条（原任务留在已完成里）。
export function toggleTask(store, id, now = Date.now()) {
  const t = store.tasks.find((x) => x.id === id);
  if (!t) return store;
  if (t.done) return patchTask(store, id, { done: false, doneAt: null }, now);
  const next = patchTask(store, id, { done: true, doneAt: now }, now);
  if (!t.repeat) return next;
  const due = nextRepeat(t.due, t.repeat, now);
  const copy = { ...t, id: newId(now), due, done: false, doneAt: null, archived: false, createdAt: now, updatedAt: now, agent: null, thread: null };
  copy.subtasks = t.subtasks.map((s) => ({ ...s, id: newId(now), done: false }));
  return { ...next, tasks: [copy, ...next.tasks] };
}

export const updateTask = (store, id, patch, now = Date.now()) => patchTask(store, id, patch, now);
export const archiveTask = (store, id, archived = true, now = Date.now()) => patchTask(store, id, { archived }, now);
export const deleteTask = (store, id) => ({ ...store, tasks: store.tasks.filter((t) => t.id !== id) });
export const setAgent = (store, id, agent, now = Date.now()) => patchTask(store, id, { agent }, now);

// 同组里手动上移/下移：把任务和相邻的那条换位置。
export function moveTask(store, id, dir) {
  const list = [...store.tasks], i = list.findIndex((t) => t.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return store;
  [list[i], list[j]] = [list[j], list[i]];
  return { ...store, tasks: list };
}

// ---- 视图 ----
function matchQuery(t, q) {
  if (!q) return true;
  const hay = `${t.title} ${t.notes} ${t.tags.join(" ")} ${t.project}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}

export function counts(store, now = Date.now()) {
  const live = store.tasks.filter((t) => !t.archived);
  const end = dayEnd(now);
  return {
    today: live.filter((t) => !t.done && t.due != null && t.due <= end).length,
    upcoming: live.filter((t) => !t.done && t.due != null && t.due > end).length,
    all: live.filter((t) => !t.done).length,
    done: live.filter((t) => t.done).length,
    archived: store.tasks.filter((t) => t.archived).length,
  };
}

const byUrgency = (a, b) => (b.priority - a.priority)
  || ((a.due ?? Infinity) - (b.due ?? Infinity))
  || (a.createdAt - b.createdAt);

const stampDate = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()}`; };

// 一组标签页下的分组：`[{ key, title, tasks }]`。空组不返回。
export function groupsFor(store, view, { now = Date.now(), query = "", tag = "", project = "" } = {}) {
  const start = dayStart(now), end = dayEnd(now);
  let pool = store.tasks.filter((t) => matchQuery(t, query) && (!tag || t.tags.includes(tag)) && (!project || t.project === project));
  const out = [];
  const push = (key, title, tasks) => { if (tasks.length) out.push({ key, title, tasks: [...tasks].sort(byUrgency) }); };

  if (view === "today") {
    pool = pool.filter((t) => !t.archived && !t.done && t.due != null && t.due <= end);
    push("overdue", "已逾期", pool.filter((t) => t.due < start));
    push("today", "今天", pool.filter((t) => t.due >= start));
    return out;
  }
  if (view === "upcoming") {
    pool = pool.filter((t) => !t.archived && !t.done && t.due != null && t.due > end).sort(byUrgency);
    const days = new Map();
    for (const t of pool) {
      const d = dayStart(t.due);
      if (!days.has(d)) days.set(d, []);
      days.get(d).push(t);
    }
    for (const [d, tasks] of [...days.entries()].sort((a, b) => a[0] - b[0])) {
      const label = d === addDays(start, 1) ? "明天" : `周${WEEKDAY[new Date(d).getDay()]} ${stampDate(d)}`;
      out.push({ key: `d${d}`, title: label, tasks });
    }
    return out;
  }
  if (view === "done") {
    pool = pool.filter((t) => !t.archived && t.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
    push("done", "已完成", pool);
    return out;
  }
  if (view === "archived") {
    pool = pool.filter((t) => t.archived).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    push("archived", "已归档", pool);
    return out;
  }
  // all
  pool = pool.filter((t) => !t.archived && !t.done);
  push("overdue", "已逾期", pool.filter((t) => t.due != null && t.due < start));
  push("today", "今天", pool.filter((t) => t.due != null && t.due >= start && t.due <= end));
  push("tomorrow", "明天", pool.filter((t) => t.due != null && t.due > end && t.due <= dayEnd(addDays(start, 1))));
  push("later", "之后", pool.filter((t) => t.due != null && t.due > dayEnd(addDays(start, 1))));
  push("someday", "无日期", pool.filter((t) => t.due == null));
  return out;
}

export function allTags(store) {
  const set = new Set();
  for (const t of store.tasks) if (!t.archived) for (const tag of t.tags) set.add(tag);
  return [...set].sort();
}

export function allProjects(store) {
  const set = new Set();
  for (const t of store.tasks) if (!t.archived) if (t.project) set.add(t.project);
  return [...set].sort();
}

// 一条待办交给 agent 时用的 prompt：说明边界，要求人工确认后才勾完成。
export function agentPrompt(task) {
  const lines = [`处理这条待办：${task.title}`];
  if (task.notes?.trim()) lines.push(`备注：${task.notes.trim()}`);
  if (task.due != null) {
    const d = new Date(task.due);
    lines.push(`截止：${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}${task.allDay ? "" : ` ${pad2(d.getHours())}:${pad2(d.getMinutes())}`}`);
  }
  if (task.tags.length) lines.push(`标签：${task.tags.map((x) => `#${x}`).join(" ")}`);
  if (task.project) lines.push(`项目：${task.project}`);
  if (task.subtasks.length) lines.push(`子任务：\n${task.subtasks.map((s) => `- [${s.done ? "x" : " "}] ${s.title}`).join("\n")}`);
  lines.push("", "做完请简述结果。完成状态由我自己确认，不要替我勾选。");
  return lines.join("\n");
}

// 给界面用：把时间戳写成「今天 15:00 / 明天 / 1/5」。
export function dueLabel(task, now = Date.now()) {
  if (task.due == null) return "";
  const d = new Date(task.due), start = dayStart(now);
  const at = dayStart(task.due);
  const day = at === start ? "今天" : at === addDays(start, 1) ? "明天" : at === addDays(start, -1) ? "昨天"
    : at < start ? `${d.getMonth() + 1}/${d.getDate()}（已逾期）` : `${d.getMonth() + 1}/${d.getDate()}`;
  if (task.allDay) return day;
  return `${day} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export { WEEKDAY };
