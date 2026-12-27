// Codex hooks 的 update_plan 计划（shared("hooks.plan")）：规整数据、压成一行进度。
// 纯函数，不 import herdr / gpui-kit，`node --test` 能直接跑。

export const PLAN_STATUS_LABEL = { pending: "待处理", in_progress: "进行中", completed: "已完成" };
export const PLAN_STATUS_MARK = { pending: "○", in_progress: "◐", completed: "✓" };

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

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
  const sessionId = clean(value.session_id) || null;
  return {
    sessionId,
    explanation: clean(value.explanation),
    steps,
    at: Number.isFinite(Number(value.at)) ? Number(value.at) : 0,
  };
}

// 会话面板里的一行进度：`计划 2/5 · 当前步骤`，tooltip 用完整步骤。
export function planLine(value) {
  const plan = normalizeHookPlan(value);
  if (!plan || !plan.sessionId) return null;
  const total = plan.steps.length;
  const done = plan.steps.filter((step) => step.status === "completed").length;
  const current = plan.steps.find((step) => step.status === "in_progress")
    ?? plan.steps.find((step) => step.status !== "completed");
  const text = current ? `计划 ${done}/${total} · ${current.step}` : `计划 ${done}/${total} 已完成`;
  const detail = plan.steps
    .map((step) => `${PLAN_STATUS_MARK[step.status]} ${step.step}（${PLAN_STATUS_LABEL[step.status]}）`)
    .join("\n");
  return { sessionId: plan.sessionId, done, total, text, detail };
}
