#!/usr/bin/env node
// Codex hook 事件桥：读 stdin JSON，追加一行到 $HERDR_APP_HOME/data/musey-hooks/events.jsonl。
// 不向 stdout 写任何东西（SessionStart 的纯文本会进模型上下文，Stop 的坏 JSON 会记为失败）。
const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_MESSAGE = 2000;
const MAX_INPUT = 1500;
const MAX_PLAN_STEPS = 100;
const MAX_STEP = 300;
const MAX_EXPLANATION = 500;
const MAX_ERROR = 300;

function appHome() {
  const value = process.env.HERDR_APP_HOME;
  if (!value) return path.join(os.homedir(), ".config", "herdr-app");
  if (value === "~") return os.homedir();
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return value;
}

function eventsFile() {
  return path.join(appHome(), "data", "musey-hooks", "events.jsonl");
}

function clipText(value, max) {
  if (value == null) return null;
  const text = typeof value === "string" ? value : String(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function clipValue(value, max) {
  if (value == null) return null;
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    return null;
  }
  if (text === undefined) return null;
  if (text.length <= max) return value;
  return `${text.slice(0, max)}…`;
}

function cleanPlan(plan) {
  if (!Array.isArray(plan)) return [];
  return plan.slice(0, MAX_PLAN_STEPS).map((step) => {
    const item = step && typeof step === "object" ? step : {};
    return {
      step: clipText(item.step ?? "", MAX_STEP) ?? "",
      status: typeof item.status === "string" ? item.status : "pending",
    };
  });
}

function cleanUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  const out = {};
  for (const field of [
    "input_tokens",
    "cached_input_tokens",
    "cache_write_input_tokens",
    "output_tokens",
    "reasoning_output_tokens",
    "total_tokens",
  ]) {
    const value = usage[field];
    if (typeof value === "number" && Number.isFinite(value)) out[field] = value;
  }
  return Object.keys(out).length ? out : null;
}

function trimPayload(event, input) {
  switch (event) {
    case "Stop":
    case "SubagentStop": {
      const payload = {
        last_assistant_message: clipText(input.last_assistant_message ?? null, MAX_MESSAGE),
        stop_hook_active: input.stop_hook_active === true,
      };
      if (typeof input.agent_type === "string") payload.agent_type = input.agent_type;
      return payload;
    }
    case "PermissionRequest":
      return {
        tool_name: typeof input.tool_name === "string" ? input.tool_name : null,
        tool_input: clipValue(input.tool_input, MAX_INPUT),
      };
    case "PostToolUse": {
      const toolName = typeof input.tool_name === "string" ? input.tool_name : null;
      if (toolName === "update_plan") {
        const toolInput = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
        const trimmed = { plan: cleanPlan(toolInput.plan) };
        if (toolInput.explanation != null) trimmed.explanation = clipText(toolInput.explanation, MAX_EXPLANATION);
        return { tool_name: toolName, tool_input: trimmed };
      }
      return { tool_name: toolName, tool_input: clipValue(input.tool_input, MAX_INPUT) };
    }
    case "PostModelRequest":
      return {
        token_usage: cleanUsage(input.token_usage),
        status: typeof input.status === "string" ? input.status : null,
        response_id: clipText(input.response_id ?? null, 200),
        error: clipText(input.error ?? null, MAX_ERROR),
        model: typeof input.model === "string" ? input.model : null,
        kind: typeof input.kind === "string" ? input.kind : null,
        request_id: clipText(input.request_id ?? null, 200),
        attempt_number: typeof input.attempt_number === "number" ? input.attempt_number : null,
      };
    case "SessionStart":
      return {
        source: typeof input.source === "string" ? input.source : null,
        model: typeof input.model === "string" ? input.model : null,
      };
    case "SessionEnd":
      return { reason: typeof input.reason === "string" ? input.reason : null };
    case "Interrupt":
      return {};
    default:
      return {};
  }
}

function normalizeEvent(input, env = process.env, now = Date.now()) {
  if (!input || typeof input !== "object") return null;
  const event = typeof input.hook_event_name === "string" ? input.hook_event_name : "";
  if (!event) return null;
  return {
    v: 1,
    event,
    ts: now,
    session_id: clipText(input.session_id ?? null, 200),
    turn_id: clipText(input.turn_id ?? null, 200),
    cwd: clipText(input.cwd ?? null, 1000),
    terminal: env.HC_TERMINAL_ID || null,
    hc_scope: env.HC_SCOPE || null,
    payload: trimPayload(event, input),
  };
}

function appendEvent(event, file = eventsFile()) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const fd = fs.openSync(file, "a", 0o600);
  try {
    try {
      fs.fchmodSync(fd, 0o600);
    } catch {
      // 某些平台不支持 fchmod；新建文件时已按 0600 打开。
    }
    fs.writeSync(fd, `${JSON.stringify(event)}\n`);
  } finally {
    fs.closeSync(fd);
  }
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(""));
  });
}

async function main() {
  const raw = await readStdin();
  if (!raw.trim()) return;
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return;
  }
  const event = normalizeEvent(input);
  if (!event) return;
  try {
    appendEvent(event);
  } catch {
    // 写盘失败也不能影响 Codex 主流程。
  }
}

if (require.main === module) {
  main().catch(() => {});
}

module.exports = {
  appHome,
  eventsFile,
  clipText,
  clipValue,
  trimPayload,
  normalizeEvent,
  appendEvent,
};
