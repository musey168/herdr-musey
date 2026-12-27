// 待办的数据模型和自然语言解析 —— 从同仓库 mods/musey-todo/lib/todo.js 复制
// （mod 之间不能 import，保持一致的行为；上游改动时同步）。
// 纯函数，不 import herdr / gpui-kit，所以 `node --test` 能直接跑。

const DAY = 86_400_000;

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
