// Codex hooks 的 update_plan 计划（shared("hooks.plans")）：规整、挑出还在跑的会话、压成进度。
// 纯函数，不 import herdr / gpui-kit，`node --test` 能直接跑。

export const PLAN_STATUS_LABEL = { pending: "待处理", in_progress: "进行中", completed: "已完成" };
export const PLAN_STATUS_MARK = { pending: "○", in_progress: "◐", completed: "✓" };
export const PLAN_LIVE_MS = 30 * 60_000;

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const pad2 = (value) => String(value).padStart(2, "0");

export function normalizeHookPlan(value) {
  if (!isObject(value) || !Array.isArray(value.plan)) return null;
  const steps = [];
  for (const raw of value.plan) {
    if (!isObject(raw)) continue;
    const step = clean(raw.step);
    if (!step) continue;
    const status = raw.status === "completed" || raw.status === "in_progress" ? raw.status : "pending";
    steps.push({ step, status });
  }
  if (steps.length === 0) return null;
  return {
    sessionId: clean(value.session_id) || null,
    terminal: clean(value.terminal) || null,
    cwd: clean(value.cwd),
    explanation: clean(value.explanation),
    steps,
    at: Number.isFinite(Number(value.at)) ? Number(value.at) : 0,
  };
}

// 只在跑的会话的计划才显示：session 没 ended_at 且最近 30 分钟有活动；找不到 session 时按计划时间兜底。
export function activePlans(plans, sessions, now = Date.now()) {
  const list = Array.isArray(plans) ? plans : [];
  const byId = new Map((Array.isArray(sessions) ? sessions : []).map((s) => [s?.session_id, s]));
  const out = [];
  for (const raw of list) {
    const plan = normalizeHookPlan(raw);
    if (!plan || !plan.sessionId) continue;
    const session = byId.get(plan.sessionId);
    if (session) {
      if (session.ended_at) continue;
      const last = Number(session.updated_at) || plan.at || 0;
      if (last > 0 && now - last > PLAN_LIVE_MS) continue;
    } else if (plan.at > 0 && now - plan.at > PLAN_LIVE_MS) {
      continue;
    }
    out.push({ ...plan, session: session ?? null });
  }
  return out.sort((a, b) => b.at - a.at);
}

export function planProgress(plan) {
  const total = plan.steps.length;
  const done = plan.steps.filter((step) => step.status === "completed").length;
  return { done, total };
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

// 会话标题：目录最后一段，拿不到就用会话 id 前 8 位。
export function planLabel(plan) {
  const folder = clean(plan.cwd).split("/").filter(Boolean).pop();
  if (folder) return folder;
  return plan.sessionId ? plan.sessionId.replace(/-/g, "").slice(0, 8) : "Codex";
}
