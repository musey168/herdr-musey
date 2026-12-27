#!/usr/bin/env node
// Codex hook 事件桥：读 stdin JSON，追加一行到 $HERDR_APP_HOME/data/musey-hooks/events.jsonl。
// 不向 stdout 写任何东西（SessionStart 的纯文本会进模型上下文，Stop 的坏 JSON 会记为失败）。
const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_MESSAGE = 2000;
const MAX_INPUT = 1500;
const MAX_PROMPT = 1000;
const MAX_TOOL_INPUT = 400;
const MAX_TOOL_FIELD = 240;
const MAX_PLAN_STEPS = 100;
const MAX_STEP = 300;
const MAX_EXPLANATION = 500;
const MAX_ERROR = 300;
const EVENTS_MAX_BYTES = 1024 * 1024; // events.jsonl 超过 1 MiB 时轮转到 events.jsonl.1
const APPROVAL_WAIT_MS = 120_000; // 等审批收件箱回复；等不到就不决策，退回 Codex 自己的确认框
const APPROVAL_POLL_MS = 100;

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

function approvalsDir() {
  return path.join(appHome(), "data", "musey-approvals");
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

const TOOL_INPUT_FIELDS = ["command", "cmd", "file_path", "path", "pattern", "query", "url", "description", "prompt"];

function trimField(value) {
  return typeof value === "string" ? clipText(value, MAX_TOOL_FIELD) : clipValue(value, MAX_TOOL_FIELD);
}

// tool_input 可能是整段 patch 或长命令：只保留常用的定位字段，其它内容按 JSON 截断。
function trimToolInput(toolInput) {
  if (toolInput == null) return null;
  if (typeof toolInput !== "object" || Array.isArray(toolInput)) return clipValue(toolInput, MAX_TOOL_INPUT);
  const summary = {};
  for (const key of TOOL_INPUT_FIELDS) {
    if (toolInput[key] != null) summary[key] = trimField(toolInput[key]);
  }
  if (Object.keys(summary).length) return summary;
  return clipValue(toolInput, MAX_TOOL_INPUT);
}

function agentFields(input) {
  const fields = {};
  if (typeof input.agent_id === "string" && input.agent_id) fields.agent_id = input.agent_id;
  if (typeof input.agent_type === "string" && input.agent_type) fields.agent_type = input.agent_type;
  return fields;
}

function trimPayload(event, input) {
  switch (event) {
    case "Stop":
      return {
        last_assistant_message: clipText(input.last_assistant_message ?? null, MAX_MESSAGE),
        stop_hook_active: input.stop_hook_active === true,
      };
    case "SubagentStop":
      return {
        last_assistant_message: clipText(input.last_assistant_message ?? null, MAX_MESSAGE),
        stop_hook_active: input.stop_hook_active === true,
        ...agentFields(input),
      };
    case "SubagentStart":
      return {
        ...agentFields(input),
        model: typeof input.model === "string" ? input.model : null,
      };
    case "UserPromptSubmit":
      return {
        prompt: clipText(input.prompt ?? null, MAX_PROMPT),
        permission_mode: typeof input.permission_mode === "string" ? input.permission_mode : null,
      };
    case "PreToolUse":
      return {
        tool_name: typeof input.tool_name === "string" ? input.tool_name : null,
        tool_use_id: clipText(input.tool_use_id ?? null, 200),
        tool_input: trimToolInput(input.tool_input),
        ...agentFields(input),
      };
    case "PermissionRequest":
      return {
        tool_name: typeof input.tool_name === "string" ? input.tool_name : null,
        tool_input: clipValue(input.tool_input, MAX_INPUT),
        ...agentFields(input),
      };
    case "PostToolUse": {
      const toolName = typeof input.tool_name === "string" ? input.tool_name : null;
      if (toolName === "update_plan") {
        const toolInput = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
        const trimmed = { plan: cleanPlan(toolInput.plan) };
        if (toolInput.explanation != null) trimmed.explanation = clipText(toolInput.explanation, MAX_EXPLANATION);
        return {
          tool_name: toolName,
          tool_use_id: clipText(input.tool_use_id ?? null, 200),
          tool_input: trimmed,
          ...agentFields(input),
        };
      }
      return {
        tool_name: toolName,
        tool_use_id: clipText(input.tool_use_id ?? null, 200),
        tool_input: trimToolInput(input.tool_input),
        ...agentFields(input),
      };
    }
    case "PreCompact":
    case "PostCompact":
      return {
        trigger: typeof input.trigger === "string" ? input.trigger : null,
        model: typeof input.model === "string" ? input.model : null,
      };
    case "PreModelRequest":
      return {
        request_id: clipText(input.request_id ?? null, 200),
        attempt_number: typeof input.attempt_number === "number" ? input.attempt_number : null,
        kind: typeof input.kind === "string" ? input.kind : null,
        model: typeof input.model === "string" ? input.model : null,
        thread_id: clipText(input.thread_id ?? null, 200),
      };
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

function rotateIfNeeded(file, maxBytes) {
  let size;
  try {
    size = fs.statSync(file).size;
  } catch {
    return;
  }
  if (size < maxBytes) return;
  const rotated = `${file}.1`;
  try {
    fs.renameSync(file, rotated);
  } catch {
    try {
      fs.rmSync(rotated, { force: true });
      fs.renameSync(file, rotated);
    } catch {
      // 轮转失败（权限、并发）就继续追加，不能影响 Codex 主流程。
    }
  }
}

function appendEvent(event, file = eventsFile(), maxBytes = EVENTS_MAX_BYTES) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  rotateIfNeeded(file, maxBytes);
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function approvalWaitMs(env = process.env) {
  const value = Number(env.MUSEY_APPROVAL_WAIT_MS);
  return Number.isFinite(value) && value >= 0 ? value : APPROVAL_WAIT_MS;
}

// PermissionRequest 的 hook 输入里没有 tool_use_id；没有就自己起一个不会撞的 id。
function approvalId(input, event) {
  const toolUseId = typeof input.tool_use_id === "string" && input.tool_use_id ? input.tool_use_id : "";
  if (toolUseId) return toolUseId.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
  const session = String(event.session_id ?? "s").replace(/-/g, "").slice(0, 8) || "s";
  return `${session}-${Number(event.ts).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}

// 待审批记录：面板只看这份文件；过期（等不到回复）后由 hook 自己删。
function pendingRecord(input, event, id, waitMs) {
  return {
    id,
    ts: event.ts,
    expires_at: event.ts + waitMs,
    session_id: event.session_id,
    turn_id: event.turn_id,
    cwd: event.cwd,
    terminal: event.terminal,
    tool_name: typeof input.tool_name === "string" ? input.tool_name : null,
    tool_input: trimToolInput(input.tool_input),
    permission_mode: typeof input.permission_mode === "string" ? input.permission_mode : null,
  };
}

function readDecision(dir, id) {
  try {
    const raw = fs.readFileSync(path.join(dir, "decisions", `${id}.json`), "utf8");
    const value = JSON.parse(raw);
    if (!value || (value.behavior !== "allow" && value.behavior !== "deny")) return null;
    return value;
  } catch {
    return null;
  }
}

async function waitForDecision(dir, id, waitMs, pollMs = APPROVAL_POLL_MS) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const decision = readDecision(dir, id);
    if (decision) return decision;
    if (Date.now() >= deadline) return null;
    await sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())));
  }
}

function appendApprovalHistory(dir, entry) {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.appendFileSync(path.join(dir, "history.jsonl"), `${JSON.stringify(entry)}\n`);
  } catch {
    // 历史写失败不影响审批结果
  }
}

function removeQuietly(file) {
  try {
    fs.unlinkSync(file);
  } catch {
    // 文件可能已被删
  }
}

// PermissionRequest：写 pending 等面板给 allow/deny；超时就不输出，交回 Codex 的确认框。
async function handlePermissionRequest(input, event, env = process.env) {
  const dir = approvalsDir();
  const waitMs = approvalWaitMs(env);
  const id = approvalId(input, event);
  const record = pendingRecord(input, event, id, waitMs);
  let decision = null;
  try {
    writeJsonAtomic(path.join(dir, "pending", `${id}.json`), record);
    decision = await waitForDecision(dir, id, waitMs);
  } catch {
    decision = null;
  }
  removeQuietly(path.join(dir, "pending", `${id}.json`));
  removeQuietly(path.join(dir, "decisions", `${id}.json`));
  const decidedAt = Date.now();
  const entry = {
    id,
    ts: event.ts,
    decided_at: decidedAt,
    session_id: event.session_id,
    cwd: event.cwd,
    terminal: event.terminal,
    tool_name: record.tool_name,
    behavior: decision ? decision.behavior : "timeout",
  };
  appendApprovalHistory(dir, entry);
  if (!decision) return null; // 没有决定：stdout 留空，Codex 走自己的审批界面
  const message = typeof decision.message === "string" && decision.message ? decision.message : undefined;
  return {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: message ? { behavior: decision.behavior, message } : { behavior: decision.behavior },
    },
  };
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
  if (event.event === "PermissionRequest") {
    try {
      const output = await handlePermissionRequest(input, event);
      if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
    } catch {
      // 收件箱出问题也不能影响 Codex 主流程：不输出，走它自己的确认框。
    }
  }
}

if (require.main === module) {
  main().catch(() => {});
}

module.exports = {
  appHome,
  eventsFile,
  approvalsDir,
  EVENTS_MAX_BYTES,
  clipText,
  clipValue,
  trimToolInput,
  trimPayload,
  normalizeEvent,
  rotateIfNeeded,
  appendEvent,
  approvalId,
  approvalWaitMs,
  pendingRecord,
  readDecision,
  waitForDecision,
  handlePermissionRequest,
};
