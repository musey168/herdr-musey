// Codex hooks 事件的纯逻辑：解析 events.jsonl、汇总 session / 用量 / 计划、判定要不要发通知。
// 不 import herdr / gpui-kit，所以 `node --test` 能直接跑。

export const EVENTS_FILE = "events.jsonl";
export const MAX_SESSIONS = 50;
export const MAX_SEEN = 200;
export const MAX_LAST_MESSAGE = 200;
export const MAX_LAST_PROMPT = 200;
export const MAX_SUBAGENTS = 20;
export const MAX_PENDING = 50;
export const MAX_PLANS = 20;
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
  return { sessions: [], usage: emptyUsage(), plan: null, plans: [], seen: [], pending: {} };
}

export function stateFromShared(sessions, usage, plan, plans) {
  const currentPlan = isObject(plan) ? plan : null;
  const planList = Array.isArray(plans) ? plans.filter(isObject) : [];
  if (planList.length === 0 && currentPlan) planList.push(currentPlan);
  return {
    sessions: Array.isArray(sessions) ? sessions.filter(isObject) : [],
    usage: isObject(usage) ? { ...emptyUsage(), ...usage } : emptyUsage(),
    plan: currentPlan,
    plans: planList,
    seen: [],
    pending: {},
  };
}

function upsertSubagent(subagents, payload, ts, status) {
  const list = Array.isArray(subagents) ? subagents.filter(isObject) : [];
  const id = typeof payload.agent_id === "string" && payload.agent_id ? payload.agent_id : null;
  if (!id) return list;
  const previous = list.find((item) => item.agent_id === id);
  const entry = previous ? { ...previous } : { agent_id: id, started_at: ts };
  if (typeof payload.agent_type === "string" && payload.agent_type) entry.agent_type = payload.agent_type;
  if (status === "done") {
    entry.status = "done";
    entry.stopped_at = ts;
    if (typeof payload.last_assistant_message === "string") {
      entry.last_message = cleanText(payload.last_assistant_message, MAX_LAST_MESSAGE);
    }
  } else {
    entry.status = "running";
    if (!Number.isFinite(entry.started_at)) entry.started_at = ts;
  }
  const rest = list.filter((item) => item.agent_id !== id);
  return [entry, ...rest].sort((a, b) => (Number(b.started_at) || 0) - (Number(a.started_at) || 0)).slice(0, MAX_SUBAGENTS);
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
  switch (event.event) {
    case "SessionStart":
      if (typeof payload.source === "string") next.source = payload.source;
      if (typeof payload.model === "string") next.model = payload.model;
      next.ended_at = null;
      next.reason = null;
      delete next.compacting;
      break;
    case "SessionEnd":
      next.ended_at = ts;
      next.reason = typeof payload.reason === "string" ? payload.reason : null;
      break;
    case "Stop":
      if (typeof payload.last_assistant_message === "string") {
        next.last_message = cleanText(payload.last_assistant_message, MAX_LAST_MESSAGE);
      }
      break;
    case "PermissionRequest":
      if (typeof payload.tool_name === "string") next.last_tool = payload.tool_name;
      break;
    case "UserPromptSubmit":
      if (typeof payload.prompt === "string") next.last_prompt = cleanText(payload.prompt, MAX_LAST_PROMPT);
      next.prompts = (Number(next.prompts) || 0) + 1;
      if (typeof payload.permission_mode === "string") next.permission_mode = payload.permission_mode;
      break;
    case "PreCompact":
      next.compacting = true;
      if (typeof payload.trigger === "string") next.compact_trigger = payload.trigger;
      break;
    case "PostCompact":
      next.compacting = false;
      next.compactions = (Number(next.compactions) || 0) + 1;
      next.last_compact_at = ts;
      if (typeof payload.trigger === "string") next.compact_trigger = payload.trigger;
      break;
    case "SubagentStart":
      next.subagents = upsertSubagent(next.subagents, payload, ts, "running");
      next.subagent_runs = (Number(next.subagent_runs) || 0) + 1;
      break;
    case "SubagentStop":
      next.subagents = upsertSubagent(next.subagents, payload, ts, "done");
      break;
    case "PreToolUse":
      if (typeof payload.tool_name === "string") next.last_tool = payload.tool_name;
      next.last_tool_at = ts;
      break;
    case "PostToolUse":
      if (typeof payload.tool_name === "string") next.last_tool = payload.tool_name;
      next.tool_calls = (Number(next.tool_calls) || 0) + 1;
      next.last_tool_at = ts;
      break;
  }
  const rest = sessions.filter((item) => item && item.session_id !== id);
  return [next, ...rest].sort((a, b) => (Number(b.updated_at) || 0) - (Number(a.updated_at) || 0)).slice(0, MAX_SESSIONS);
}

function requestKey(payload) {
  const requestId = typeof payload.request_id === "string" && payload.request_id ? payload.request_id : null;
  const attempt =
    typeof payload.attempt_number === "number" && Number.isFinite(payload.attempt_number) ? payload.attempt_number : null;
  return requestId ? `${requestId}#${attempt ?? 0}` : null;
}

function addUsage(usage, seen, event, pending = {}) {
  const payload = isObject(event.payload) ? event.payload : {};
  const ts = timestamp(event);
  const requestId = typeof payload.request_id === "string" && payload.request_id ? payload.request_id : null;
  const attempt =
    typeof payload.attempt_number === "number" && Number.isFinite(payload.attempt_number) ? payload.attempt_number : null;
  const key = requestKey(payload);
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
  const started = key && isObject(pending) && typeof pending[key] === "number" ? pending[key] : null;
  const duration = Number.isFinite(started) ? Math.max(0, ts - started) : null;
  next.last = {
    request_id: requestId,
    attempt_number: attempt,
    model: typeof payload.model === "string" ? payload.model : null,
    status: typeof payload.status === "string" ? payload.status : null,
    total_tokens: tokens && Number.isFinite(Number(tokens.total_tokens)) ? Number(tokens.total_tokens) : null,
    duration_ms: duration,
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
  const next = {
    sessions: state.sessions,
    usage: state.usage,
    plan: state.plan,
    plans: Array.isArray(state.plans) ? state.plans : [],
    seen: state.seen,
    pending: isObject(state.pending) ? state.pending : {},
  };
  const touched = new Set();
  if (!isObject(event) || typeof event.event !== "string") return { state: next, touched };
  const name = event.event;
  const payload = isObject(event.payload) ? event.payload : {};
  if (
    [
      "SessionStart",
      "SessionEnd",
      "Stop",
      "SubagentStop",
      "PermissionRequest",
      "Interrupt",
      "UserPromptSubmit",
      "PreCompact",
      "PostCompact",
      "SubagentStart",
    ].includes(name)
  ) {
    next.sessions = upsertSession(state.sessions, event);
    touched.add("sessions");
  }
  if (name === "SessionEnd" && typeof event.session_id === "string" && event.session_id) {
    // 这个会话结束了，它的计划就不再是「当前计划」。
    if (isObject(next.plan) && next.plan.session_id === event.session_id) {
      next.plan = null;
      touched.add("plan");
    }
    const kept = next.plans.filter((plan) => plan.session_id !== event.session_id);
    if (kept.length !== next.plans.length) {
      next.plans = kept;
      touched.add("plan");
    }
  }
  if ((name === "PreToolUse" || name === "PostToolUse") && !payload.agent_id) {
    // 工具事件很密：只改内存状态，由 main.js 节流后写 shared。
    next.sessions = upsertSession(state.sessions, event);
    touched.add("activity");
  }
  if (name === "PreModelRequest") {
    const key = requestKey(payload);
    if (key) {
      const pending = { ...next.pending, [key]: timestamp(event) };
      const keys = Object.keys(pending);
      if (keys.length > MAX_PENDING) {
        keys.sort((a, b) => pending[a] - pending[b]);
        for (const old of keys.slice(0, keys.length - MAX_PENDING)) delete pending[old];
      }
      next.pending = pending;
    }
  }
  if (name === "PostModelRequest") {
    const result = addUsage(state.usage, state.seen, event, next.pending);
    next.usage = result.usage;
    next.seen = result.seen;
    if (result.touched) {
      touched.add("usage");
      const key = requestKey(payload);
      if (key && key in next.pending) {
        const pending = { ...next.pending };
        delete pending[key];
        next.pending = pending;
      }
    }
  }
  if (name === "PostToolUse" && payload.tool_name === "update_plan") {
    const plan = planFrom(event);
    if (plan) {
      next.plan = plan;
      next.plans = upsertPlan(next.plans, plan);
      touched.add("plan");
    }
  }
  return { state: next, touched };
}

function upsertPlan(plans, plan) {
  const list = (Array.isArray(plans) ? plans : []).filter((item) => isObject(item) && item.session_id !== plan.session_id);
  list.push(plan);
  return list.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0)).slice(0, MAX_PLANS);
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

export function notificationFor(event, agent, now = Date.now(), windowActive = true) {
  if (!isObject(event)) return null;
  const name = event.event;
  if (name !== "Stop" && name !== "PermissionRequest" && name !== "Interrupt" && name !== "PostCompact") return null;
  if (windowActive && agent && agent.focused) return null; // 窗口在前台且用户正看着这个终端
  if (name === "PermissionRequest" && agent && agent.status === "blocked") return null; // Herdr 的 OSC 7501 已弹 needs you
  const ts = Number(event.ts);
  if (Number.isFinite(ts) && ts > 0 && now - ts > NOTIFY_MAX_AGE_MS) return null; // 窗口关着时攒下的旧事件不补弹
  const payload = isObject(event.payload) ? event.payload : {};
  // 标题带上 space 名，一眼知道是哪个 agent（Better Alerts 的做法）。
  const where = agent && typeof agent.space_name === "string" ? agent.space_name.trim() : "";
  if (name === "Stop") {
    if (payload.stop_hook_active === true) return null; // Stop hook 续跑的那次，不是本轮真正结束
    return { title: where ? `Codex 本轮完成 · ${where}` : "Codex 本轮完成", body: cleanText(payload.last_assistant_message, 120), level: "info" };
  }
  if (name === "PermissionRequest") {
    return { title: where ? `Codex 需要你确认 · ${where}` : "Codex 需要你确认", body: cleanText(payload.tool_name, 120), level: "warning" };
  }
  if (name === "PostCompact") {
    const body = payload.trigger === "auto" ? "自动压缩" : payload.trigger === "manual" ? "手动压缩" : "";
    return { title: where ? `Codex 已压缩上下文 · ${where}` : "Codex 已压缩上下文", body, level: "info" };
  }
  return { title: where ? `Codex 被中断 · ${where}` : "Codex 被中断", body: "", level: "info" };
}
