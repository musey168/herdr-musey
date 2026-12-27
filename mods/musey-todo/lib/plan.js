// Codex hooks 的 update_plan 计划（shared("hooks.plan")）：规整数据、格式化时间、导入为待办。
// 纯函数，不 import herdr / gpui-kit，`node --test` 能直接跑。
import { newId } from "./todo.js";

export const PLAN_STATUS_ORDER = ["pending", "in_progress", "completed"];
export const PLAN_STATUS_LABEL = { pending: "待处理", in_progress: "进行中", completed: "已完成" };

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const pad2 = (value) => String(value).padStart(2, "0");

export function shortSession(sessionId) {
  return clean(sessionId).replace(/-/g, "").slice(0, 8);
}

export function formatPlanTime(at, now = Date.now()) {
  const ms = Number(at);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const date = new Date(ms);
  const current = new Date(now);
  const hm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const sameDay =
    date.getFullYear() === current.getFullYear() &&
    date.getMonth() === current.getMonth() &&
    date.getDate() === current.getDate();
  return sameDay ? hm : `${date.getMonth() + 1}/${date.getDate()} ${hm}`;
}

export function normalizeHookPlan(value) {
  if (!isObject(value) || !Array.isArray(value.plan)) return null;
  const steps = [];
  for (const raw of value.plan) {
    if (!isObject(raw)) continue;
    const step = clean(raw.step);
    if (!step) continue;
    const status = PLAN_STATUS_ORDER.includes(raw.status) ? raw.status : "pending";
    steps.push({ step, status });
  }
  if (steps.length === 0) return null;
  const sessionId = clean(value.session_id) || null;
  const terminal = clean(value.terminal) || null;
  const at = Number(value.at);
  return {
    sessionId,
    sessionShort: sessionId ? shortSession(sessionId) : "",
    terminal,
    explanation: clean(value.explanation),
    steps,
    at: Number.isFinite(at) ? at : 0,
  };
}

// 计划是不是「现在这个会话」的：terminal 还在就认；没记 terminal 的旧数据按时间窗口兜底。
// 会话关掉（terminal 没了）或 SessionEnd 后，待办面板不该再把旧计划当「当前计划」。
export const PLAN_STALE_MS = 30 * 60_000;

export function isPlanLive(plan, terminalAddresses = [], now = Date.now()) {
  if (!plan) return false;
  if (plan.terminal) return terminalAddresses.includes(plan.terminal);
  return plan.at > 0 && now - plan.at <= PLAN_STALE_MS;
}

// 把计划里还没完成的步骤加进待办；已有同名（未归档）待办或已完成步骤跳过。
export function importPlanAsTasks(store, value, now = Date.now()) {
  const plan = normalizeHookPlan(value);
  if (!plan || !store || !Array.isArray(store.tasks)) return { store, added: 0 };
  const seen = new Set(store.tasks.filter((task) => task && !task.archived).map((task) => clean(task.title)));
  const steps = [];
  for (const step of plan.steps) {
    if (step.status === "completed" || seen.has(step.step)) continue;
    seen.add(step.step);
    steps.push(step);
  }
  if (steps.length === 0) return { store, added: 0 };
  const notes = `来自 Codex 计划${plan.sessionShort ? `（${plan.sessionShort}）` : ""}`;
  const tasks = steps.map((step) => ({
    id: newId(now),
    title: step.step,
    notes,
    due: null,
    allDay: true,
    priority: 0,
    tags: ["codex"],
    project: "",
    done: false,
    doneAt: null,
    archived: false,
    createdAt: now,
    updatedAt: now,
    repeat: "",
    subtasks: [],
    agent: null,
    thread: null,
  }));
  return { store: { ...store, tasks: [...tasks, ...store.tasks] }, added: tasks.length };
}
