// Codex hooks 事件的纯逻辑：解析 events.jsonl、汇总 session / 用量 / 计划、判定要不要发通知。
// 不 import herdr / gpui-kit，所以 `node --test` 能直接跑。

export const EVENTS_FILE = "events.jsonl";
export const MAX_SESSIONS = 50;
export const MAX_SEEN = 200;
export const MAX_LAST_MESSAGE = 200;
export const NOTIFY_MAX_AGE_MS = 5 * 60_000;

export const USAGE_FIELDS = [
  "input_tokens",
  "cached_input_tokens",
  "cache_write_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
  "total_tokens",
];

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const timestamp = (event) => (typeof event.ts === "number" && Number.isFinite(event.ts) ? event.ts : Date.now());

export function cleanText(value, max) {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function parseLines(text) {
  const events = [];
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (isObject(value) && typeof value.event === "string" && value.event) events.push(value);
  }
  return events;
}

export function emptyUsage() {
  const usage = { updated_at: 0, requests: 0, failed: 0, last: null };
  for (const field of USAGE_FIELDS) usage[field] = 0;
  return usage;
}

export function emptyState() {
  return { sessions: [], usage: emptyUsage(), plan: null, seen: [] };
}

export function stateFromShared(sessions, usage, plan) {
  return {
    sessions: Array.isArray(sessions) ? sessions.filter(isObject) : [],
    usage: isObject(usage) ? { ...emptyUsage(), ...usage } : emptyUsage(),
    plan: isObject(plan) ? plan : null,
    seen: [],
  };
}

function upsertSession(sessions, event) {
  const id =
    typeof event.session_id === "string" && event.session_id
      ? event.session_id
      : typeof event.terminal === "string"
        ? event.terminal
        : "";
  if (!id) return sessions;
  const ts = timestamp(event);
  const payload = isObject(event.payload) ? event.payload : {};
  const previous = sessions.find((item) => item && item.session_id === id);
  const next = previous ? { ...previous } : { session_id: id, started_at: ts };
  if (typeof event.terminal === "string" && event.terminal) next.terminal = event.terminal;
  if (typeof event.cwd === "string" && event.cwd) next.cwd = event.cwd;
  next.updated_at = ts;
  next.last_event = event.event;
  if (event.event === "SessionStart") {
    if (typeof payload.source === "string") next.source = payload.source;
    if (typeof payload.model === "string") next.model = payload.model;
    next.ended_at = null;
    next.reason = null;
  } else if (event.event === "SessionEnd") {
    next.ended_at = ts;
    next.reason = typeof payload.reason === "string" ? payload.reason : null;
  } else if (event.event === "Stop" || event.event === "SubagentStop") {
    if (typeof payload.last_assistant_message === "string") {
      next.last_message = cleanText(payload.last_assistant_message, MAX_LAST_MESSAGE);
    }
  } else if (event.event === "PermissionRequest") {
    if (typeof payload.tool_name === "string") next.last_tool = payload.tool_name;
  }
  const rest = sessions.filter((item) => item && item.session_id !== id);
  return [next, ...rest].sort((a, b) => (Number(b.updated_at) || 0) - (Number(a.updated_at) || 0)).slice(0, MAX_SESSIONS);
}

function addUsage(usage, seen, event) {
  const payload = isObject(event.payload) ? event.payload : {};
  const ts = timestamp(event);
  const requestId = typeof payload.request_id === "string" && payload.request_id ? payload.request_id : null;
  const attempt =
    typeof payload.attempt_number === "number" && Number.isFinite(payload.attempt_number) ? payload.attempt_number : null;
  const key = requestId ? `${requestId}#${attempt ?? 0}` : null;
  if (key && seen.includes(key)) return { usage, seen, touched: false };

  const next = { ...usage, updated_at: ts };
  next.requests = (Number(next.requests) || 0) + 1;
  if (typeof payload.status === "string" && payload.status !== "completed") {
    next.failed = (Number(next.failed) || 0) + 1;
  }
  const tokens = isObject(payload.token_usage) ? payload.token_usage : null;
  if (tokens) {
    for (const field of USAGE_FIELDS) {
      const value = Number(tokens[field]);
      if (Number.isFinite(value)) next[field] = (Number(next[field]) || 0) + value;
    }
  }
  next.last = {
    request_id: requestId,
    attempt_number: attempt,
    model: typeof payload.model === "string" ? payload.model : null,
    status: typeof payload.status === "string" ? payload.status : null,
    total_tokens: tokens && Number.isFinite(Number(tokens.total_tokens)) ? Number(tokens.total_tokens) : null,
    at: ts,
  };
  const nextSeen = [...seen];
  if (key) {
    nextSeen.push(key);
    if (nextSeen.length > MAX_SEEN) nextSeen.splice(0, nextSeen.length - MAX_SEEN);
  }
  return { usage: next, seen: nextSeen, touched: true };
}

function planFrom(event) {
  const payload = isObject(event.payload) ? event.payload : {};
  const input = isObject(payload.tool_input) ? payload.tool_input : null;
  if (!input || !Array.isArray(input.plan)) return null;
  const plan = input.plan.filter(isObject).map((step) => ({
    step: typeof step.step === "string" ? step.step : String(step.step ?? ""),
    status: typeof step.status === "string" ? step.status : "pending",
  }));
  return {
    session_id: typeof event.session_id === "string" ? event.session_id : null,
    terminal: typeof event.terminal === "string" ? event.terminal : null,
    cwd: typeof event.cwd === "string" ? event.cwd : null,
    explanation: typeof input.explanation === "string" ? input.explanation : null,
    plan,
    at: timestamp(event),
  };
}

export function applyEvent(state, event) {
  const next = { sessions: state.sessions, usage: state.usage, plan: state.plan, seen: state.seen };
  const touched = new Set();
  if (!isObject(event) || typeof event.event !== "string") return { state: next, touched };
  const name = event.event;
  if (["SessionStart", "SessionEnd", "Stop", "SubagentStop", "PermissionRequest", "Interrupt"].includes(name)) {
    next.sessions = upsertSession(state.sessions, event);
    touched.add("sessions");
  }
  if (name === "PostModelRequest") {
    const result = addUsage(state.usage, state.seen, event);
    next.usage = result.usage;
    next.seen = result.seen;
    if (result.touched) touched.add("usage");
  }
  if (name === "PostToolUse" && isObject(event.payload) && event.payload.tool_name === "update_plan") {
    const plan = planFrom(event);
    if (plan) {
      next.plan = plan;
      touched.add("plan");
    }
  }
  return { state: next, touched };
}

export function applyEvents(state, events) {
  let current = state;
  const touched = new Set();
  for (const event of events ?? []) {
    const result = applyEvent(current, event);
    current = result.state;
    for (const key of result.touched) touched.add(key);
  }
  return { state: current, touched };
}

export function notificationFor(event, agent, now = Date.now()) {
  if (!isObject(event)) return null;
  const name = event.event;
  if (name !== "Stop" && name !== "PermissionRequest" && name !== "Interrupt") return null;
  if (agent && agent.focused) return null; // 用户正看着这个终端
  if (agent && (agent.status === "blocked" || agent.status === "done")) return null; // Herdr 的 OSC 7501 已提醒
  const ts = Number(event.ts);
  if (Number.isFinite(ts) && ts > 0 && now - ts > NOTIFY_MAX_AGE_MS) return null; // 窗口关着时攒下的旧事件不补弹
  const payload = isObject(event.payload) ? event.payload : {};
  if (name === "Stop") {
    if (payload.stop_hook_active === true) return null; // Stop hook 续跑的那次，不是本轮真正结束
    return { title: "Codex 本轮完成", body: cleanText(payload.last_assistant_message, 120), level: "info" };
  }
  if (name === "PermissionRequest") {
    return { title: "Codex 需要你确认", body: cleanText(payload.tool_name, 120), level: "warning" };
  }
  return { title: "Codex 被中断", body: "", level: "info" };
}
