// 审批收件箱的纯逻辑：pending 记录校验、摘要、排序、过期判断、decision 文件内容。
// 不 import herdr / gpui-kit，`node --test` 能直接跑。

export const MAX_PENDING = 20;
export const MAX_HISTORY = 8;
export const MAX_DETAIL = 300;
export const DECISION_DENY_MESSAGE = "在 Herdr 审批收件箱里拒绝了";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

export function clip(value, max = MAX_DETAIL) {
  const text = clean(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function shortId(id) {
  return clean(id).replace(/-/g, "").slice(0, 8);
}

export function normalizePending(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const id = clean(value.id);
  if (!id) return null;
  const ts = Number(value.ts);
  const expiresAt = Number(value.expires_at);
  return {
    id,
    ts: Number.isFinite(ts) ? ts : 0,
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : 0,
    sessionId: clean(value.session_id) || null,
    cwd: clean(value.cwd),
    terminal: clean(value.terminal) || null,
    toolName: clean(value.tool_name) || "tool",
    toolInput: value.tool_input ?? null,
  };
}

// 从 tool_input 里挑最能说明「在申请什么权限」的一行。
export function toolDetail(toolInput) {
  if (toolInput == null) return "";
  if (typeof toolInput === "string") return clip(toolInput);
  if (typeof toolInput !== "object" || Array.isArray(toolInput)) return clip(JSON.stringify(toolInput));
  for (const key of ["command", "cmd", "file_path", "path", "pattern", "query", "url", "description", "prompt"]) {
    if (toolInput[key] != null) return clip(toolInput[key]);
  }
  try {
    return clip(JSON.stringify(toolInput));
  } catch {
    return "";
  }
}

export function isExpired(pending, now = Date.now()) {
  return pending.expiresAt > 0 && now >= pending.expiresAt;
}

export function listPending(records, now = Date.now()) {
  return (Array.isArray(records) ? records : [])
    .map(normalizePending)
    .filter((pending) => pending && !isExpired(pending, now))
    .sort((a, b) => a.ts - b.ts)
    .slice(0, MAX_PENDING);
}

export function decisionPayload(behavior, message) {
  if (behavior !== "allow" && behavior !== "deny") throw new Error(`unknown behavior: ${behavior}`);
  const text = clean(message);
  return text ? { behavior, message: text } : { behavior };
}

export function parseHistory(text, limit = MAX_HISTORY) {
  const entries = [];
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    try {
      const value = JSON.parse(line);
      if (!value || typeof value !== "object") continue;
      if (!["allow", "deny", "timeout"].includes(value.behavior)) continue;
      entries.push({
        id: clean(value.id),
        ts: Number.isFinite(Number(value.ts)) ? Number(value.ts) : 0,
        decidedAt: Number.isFinite(Number(value.decided_at)) ? Number(value.decided_at) : 0,
        toolName: clean(value.tool_name) || "tool",
        behavior: value.behavior,
        terminal: clean(value.terminal) || null,
      });
    } catch {
      // 坏行跳过
    }
  }
  return entries.slice(-limit).reverse();
}

export const BEHAVIOR_LABEL = { allow: "已允许", deny: "已拒绝", timeout: "超时（退回终端）" };

// 从 hooks.sessions 看当前是不是 YOLO（approval_policy = never → bypassPermissions）。
export function isYoloMode(sessions) {
  if (!Array.isArray(sessions)) return false;
  return sessions.some((session) => session && session.permission_mode === "bypassPermissions");
}

export function ageLabel(ts, now = Date.now()) {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const seconds = Math.max(0, Math.round((now - ts) / 1000));
  if (seconds < 60) return `${seconds} 秒前`;
  return `${Math.round(seconds / 60)} 分钟前`;
}

export function clockLabel(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const date = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
