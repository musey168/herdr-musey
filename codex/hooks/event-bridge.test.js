import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bridge from "./event-bridge.js";

const SCRIPT = fileURLToPath(new URL("./event-bridge.js", import.meta.url));
const FILE = ["data", "musey-hooks", "events.jsonl"];

function run(input, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "musey-hooks-test-"));
  const result = spawnSync(process.execPath, [SCRIPT], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
    env: {
      ...process.env,
      HERDR_APP_HOME: home,
      HC_TERMINAL_ID: "t1f2",
      HC_SCOPE: "scope-1",
      MUSEY_APPROVAL_WAIT_MS: "0", // 走 spawnSync 的用例不等审批收件箱
      ...env,
    },
  });
  const file = path.join(home, ...FILE);
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const lines = text.trim() ? text.trim().split("\n").map((line) => JSON.parse(line)) : [];
  const mode = fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : null;
  return { home, result, file, text, lines, mode };
}

const cleanup = (t, home) => t.after(() => fs.rmSync(home, { recursive: true, force: true }));

test("Stop 写出裁剪后的事件行，0600，stdout 为空", (t) => {
  const r = run({
    hook_event_name: "Stop",
    session_id: "s1",
    turn_id: "turn-1",
    cwd: "/tmp/project",
    last_assistant_message: "代".repeat(3000),
    stop_hook_active: false,
    model: "gpt-5",
  });
  cleanup(t, r.home);
  assert.equal(r.result.status, 0);
  assert.equal(r.result.stdout, "");
  assert.equal(r.mode, 0o600);
  assert.equal(r.lines.length, 1);
  const e = r.lines[0];
  assert.equal(e.v, 1);
  assert.equal(e.event, "Stop");
  assert.equal(e.session_id, "s1");
  assert.equal(e.turn_id, "turn-1");
  assert.equal(e.cwd, "/tmp/project");
  assert.equal(e.terminal, "t1f2");
  assert.equal(e.hc_scope, "scope-1");
  assert.ok(typeof e.ts === "number" && e.ts > 0);
  assert.deepEqual(e.payload, {
    last_assistant_message: `${"代".repeat(2000)}…`,
    stop_hook_active: false,
  });
});

test("PostModelRequest 保留 token_usage 与请求状态", (t) => {
  const r = run({
    hook_event_name: "PostModelRequest",
    session_id: "s1",
    turn_id: "turn-2",
    model: "gpt-5",
    kind: "sampling",
    request_id: "req-1",
    attempt_number: 1,
    status: "completed",
    response_id: "resp-1",
    error: null,
    token_usage: {
      input_tokens: 100,
      cached_input_tokens: 40,
      output_tokens: 20,
      reasoning_output_tokens: 5,
      total_tokens: 125,
      secret_extra: "drop me",
    },
  });
  cleanup(t, r.home);
  assert.equal(r.result.stdout, "");
  assert.equal(r.lines.length, 1);
  assert.deepEqual(r.lines[0].payload, {
    token_usage: {
      input_tokens: 100,
      cached_input_tokens: 40,
      output_tokens: 20,
      reasoning_output_tokens: 5,
      total_tokens: 125,
    },
    status: "completed",
    response_id: "resp-1",
    error: null,
    model: "gpt-5",
    kind: "sampling",
    request_id: "req-1",
    attempt_number: 1,
  });
});

test("PostToolUse(update_plan) 保留 plan 与 explanation", (t) => {
  const r = run({
    hook_event_name: "PostToolUse",
    session_id: "s1",
    turn_id: "turn-3",
    tool_name: "update_plan",
    tool_use_id: "call-plan-1",
    tool_input: {
      explanation: "先做事件桥",
      plan: [
        { step: "写 event-bridge", status: "completed" },
        { step: "接 mod", status: "in_progress" },
      ],
    },
    tool_response: { huge: "x".repeat(5000) },
  });
  cleanup(t, r.home);
  assert.equal(r.lines[0].event, "PostToolUse");
  assert.deepEqual(r.lines[0].payload, {
    tool_name: "update_plan",
    tool_use_id: "call-plan-1",
    tool_input: {
      plan: [
        { step: "写 event-bridge", status: "completed" },
        { step: "接 mod", status: "in_progress" },
      ],
      explanation: "先做事件桥",
    },
  });
});

test("PreToolUse 只保留定位字段，长命令和多余入参不整段写盘", (t) => {
  const r = run({
    hook_event_name: "PreToolUse",
    session_id: "s1",
    turn_id: "turn-4",
    tool_name: "exec_command",
    tool_use_id: "call-1",
    tool_input: {
      command: `echo ${"x".repeat(3000)}`,
      description: "d".repeat(500),
      huge: "y".repeat(5000),
    },
    agent_id: "a1",
    agent_type: "reviewer",
  });
  cleanup(t, r.home);
  assert.equal(r.result.status, 0);
  assert.equal(r.result.stdout, "");
  assert.ok(r.text.length < 1500);
  assert.deepEqual(r.lines[0].payload, {
    tool_name: "exec_command",
    tool_use_id: "call-1",
    tool_input: {
      command: `${`echo ${"x".repeat(3000)}`.slice(0, 240)}…`,
      description: `${"d".repeat(500).slice(0, 240)}…`,
    },
    agent_id: "a1",
    agent_type: "reviewer",
  });
});

test("PostToolUse(其他工具) 裁剪 tool_input 并丢弃 tool_response", (t) => {
  const r = run({
    hook_event_name: "PostToolUse",
    session_id: "s1",
    turn_id: "turn-5",
    tool_name: "apply_patch",
    tool_use_id: "call-2",
    tool_input: { command: `*** Begin Patch\n${"z".repeat(4000)}` },
    tool_response: { huge: "r".repeat(10000) },
  });
  cleanup(t, r.home);
  assert.ok(r.text.length < 1500);
  assert.deepEqual(r.lines[0].payload, {
    tool_name: "apply_patch",
    tool_use_id: "call-2",
    tool_input: { command: `${`*** Begin Patch\n${"z".repeat(4000)}`.slice(0, 240)}…` },
  });
});

test("UserPromptSubmit 裁剪超长 prompt", (t) => {
  const r = run({
    hook_event_name: "UserPromptSubmit",
    session_id: "s1",
    turn_id: "turn-6",
    prompt: "问".repeat(3000),
    permission_mode: "default",
  });
  cleanup(t, r.home);
  assert.deepEqual(r.lines[0].payload, {
    prompt: `${"问".repeat(1000)}…`,
    permission_mode: "default",
  });
});

test("PreCompact / PostCompact 保留 trigger 与 model", (t) => {
  for (const event of ["PreCompact", "PostCompact"]) {
    const r = run({
      hook_event_name: event,
      session_id: "s1",
      turn_id: "turn-7",
      model: "gpt-5",
      trigger: "auto",
      transcript_path: "/tmp/rollout.jsonl",
    });
    cleanup(t, r.home);
    assert.equal(r.lines[0].event, event);
    assert.deepEqual(r.lines[0].payload, { trigger: "auto", model: "gpt-5" });
  }
});

test("SubagentStart / SubagentStop 保留 agent 身份与截断摘要", (t) => {
  const start = run({
    hook_event_name: "SubagentStart",
    session_id: "s1",
    turn_id: "turn-8",
    model: "gpt-5",
    agent_id: "a1",
    agent_type: "reviewer",
  });
  cleanup(t, start.home);
  assert.deepEqual(start.lines[0].payload, { agent_id: "a1", agent_type: "reviewer", model: "gpt-5" });

  const stop = run({
    hook_event_name: "SubagentStop",
    session_id: "s1",
    turn_id: "turn-8",
    agent_id: "a1",
    agent_type: "reviewer",
    last_assistant_message: "子".repeat(3000),
    stop_hook_active: false,
    agent_transcript_path: "/tmp/agent.jsonl",
  });
  cleanup(t, stop.home);
  assert.deepEqual(stop.lines[0].payload, {
    last_assistant_message: `${"子".repeat(2000)}…`,
    stop_hook_active: false,
    agent_id: "a1",
    agent_type: "reviewer",
  });
});

test("PreModelRequest 保留请求标识，不带 token", (t) => {
  const r = run({
    hook_event_name: "PreModelRequest",
    session_id: "s1",
    turn_id: "turn-9",
    request_id: "req-1",
    attempt_number: 2,
    kind: "sampling",
    model: "gpt-5",
    thread_id: "01a2b8a2-38de-7ec3-9ffc-4114c7a69063",
  });
  cleanup(t, r.home);
  assert.deepEqual(r.lines[0].payload, {
    request_id: "req-1",
    attempt_number: 2,
    kind: "sampling",
    model: "gpt-5",
    thread_id: "01a2b8a2-38de-7ec3-9ffc-4114c7a69063",
  });
});

test("SessionEnd 保留 reason", (t) => {
  const r = run({
    hook_event_name: "SessionEnd",
    session_id: "s1",
    cwd: "/tmp/project",
    transcript_path: "/tmp/rollout.jsonl",
    reason: "other",
  });
  cleanup(t, r.home);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].event, "SessionEnd");
  assert.deepEqual(r.lines[0].payload, { reason: "other" });
});

test("PermissionRequest 截断过大的 tool_input，小对象原样保留", (t) => {
  const big = run({
    hook_event_name: "PermissionRequest",
    session_id: "s1",
    tool_name: "shell",
    tool_input: { command: "x".repeat(4000) },
  });
  cleanup(t, big.home);
  assert.equal(big.lines[0].payload.tool_name, "shell");
  assert.equal(typeof big.lines[0].payload.tool_input, "string");
  assert.ok(big.lines[0].payload.tool_input.endsWith("…"));

  const small = run({
    hook_event_name: "PermissionRequest",
    session_id: "s1",
    tool_name: "shell",
    tool_input: { command: "ls" },
  });
  cleanup(t, small.home);
  assert.deepEqual(small.lines[0].payload.tool_input, { command: "ls" });
});

test("坏 JSON / 空 stdin 静默退出，不写文件", (t) => {
  for (const raw of ["not json", "", "{"] ) {
    const r = run(raw);
    cleanup(t, r.home);
    assert.equal(r.result.status, 0);
    assert.equal(r.result.stdout, "");
    assert.equal(r.text, "");
  }
});

test("多次运行追加多行；已有文件权限也改成 0600", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "musey-hooks-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "data", "musey-hooks");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "events.jsonl");
  fs.writeFileSync(file, "", { mode: 0o644 });
  fs.chmodSync(file, 0o644);
  for (const event of ["Stop", "SessionEnd"]) {
    const result = spawnSync(process.execPath, [SCRIPT], {
      input: JSON.stringify({ hook_event_name: event, session_id: "s1" }),
      encoding: "utf8",
      env: { ...process.env, HERDR_APP_HOME: home },
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "");
  }
  const lines = fs.readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => line.event), ["Stop", "SessionEnd"]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("events.jsonl 超过上限时轮转到 events.jsonl.1", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "musey-hooks-test-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "data", "musey-hooks");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "events.jsonl");
  const old = `${JSON.stringify({ event: "Old", ts: 1 })}\n`.repeat(50_000); // > 1 MiB
  assert.ok(Buffer.byteLength(old) > bridge.EVENTS_MAX_BYTES);
  fs.writeFileSync(file, old, { mode: 0o600 });

  const result = spawnSync(process.execPath, [SCRIPT], {
    input: JSON.stringify({ hook_event_name: "Stop", session_id: "s1" }),
    encoding: "utf8",
    env: { ...process.env, HERDR_APP_HOME: home },
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(fs.readFileSync(`${file}.1`, "utf8"), old);
  const lines = fs.readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => line.event), ["Stop"]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test("normalizeEvent 带默认值与未知事件", () => {
  const e = bridge.normalizeEvent({ hook_event_name: "Interrupt", session_id: "s1" }, {}, 123);
  assert.deepEqual(e, {
    v: 1,
    event: "Interrupt",
    ts: 123,
    session_id: "s1",
    turn_id: null,
    cwd: null,
    terminal: null,
    hc_scope: null,
    payload: {},
  });
  assert.equal(bridge.normalizeEvent({}, {}, 123), null);
  assert.equal(bridge.normalizeEvent(null, {}, 123), null);
  assert.deepEqual(bridge.normalizeEvent({ hook_event_name: "FutureEvent" }, {}, 123).payload, {});
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, timeoutMs = 4000) {
  const start = Date.now();
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error("waitFor 超时");
    await sleep(20);
  }
}

// PermissionRequest 会卡住等审批收件箱，测试里用异步 spawn，才能自己往 decisions/ 写回复。
function spawnBridge(input, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "musey-approvals-test-"));
  const child = spawn(process.execPath, [SCRIPT], {
    env: { ...process.env, HERDR_APP_HOME: home, HC_TERMINAL_ID: "t1f2", ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const out = [];
  child.stdout.on("data", (chunk) => out.push(chunk));
  child.stdin.end(JSON.stringify(input));
  const done = new Promise((resolve) => {
    child.on("close", (code) => resolve({ code, stdout: Buffer.concat(out).toString("utf8") }));
  });
  return { home, done };
}

const permissionInput = {
  hook_event_name: "PermissionRequest",
  session_id: "s1",
  turn_id: "turn-1",
  cwd: "/tmp/project",
  tool_name: "shell",
  tool_input: { command: "rm -rf build" },
};

test("PermissionRequest：收件箱写 allow 决定后，hook 输出 allow 的 hookSpecificOutput", async (t) => {
  const { home, done } = spawnBridge(permissionInput);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "data", "musey-approvals");
  const pendingDir = path.join(dir, "pending");
  const file = await waitFor(() => {
    const names = fs.existsSync(pendingDir) ? fs.readdirSync(pendingDir) : [];
    return names.length ? path.join(pendingDir, names[0]) : null;
  });
  const record = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(record.tool_name, "shell");
  assert.equal(record.tool_input.command, "rm -rf build");
  assert.equal(record.terminal, "t1f2");
  assert.equal(record.session_id, "s1");
  assert.ok(record.expires_at > record.ts);

  fs.mkdirSync(path.join(dir, "decisions"), { recursive: true });
  fs.writeFileSync(path.join(dir, "decisions", `${record.id}.json`), JSON.stringify({ behavior: "allow" }));
  const result = await done;
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.stdout), {
    hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
  });
  assert.deepEqual(fs.readdirSync(pendingDir), []);
  assert.deepEqual(fs.readdirSync(path.join(dir, "decisions")), []);
  const history = fs.readFileSync(path.join(dir, "history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(history.at(-1).behavior, "allow");
  assert.equal(history.at(-1).tool_name, "shell");
});

test("PermissionRequest：等不到收件箱回复就不输出（交回 Codex 自己的确认框）", (t) => {
  const r = run(permissionInput, { MUSEY_APPROVAL_WAIT_MS: "60" });
  cleanup(t, r.home);
  assert.equal(r.result.status, 0);
  assert.equal(r.result.stdout, "");
  const dir = path.join(r.home, "data", "musey-approvals");
  assert.deepEqual(fs.readdirSync(path.join(dir, "pending")), []);
  const history = fs.readFileSync(path.join(dir, "history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(history.at(-1).behavior, "timeout");
  assert.equal(r.lines.at(-1).event, "PermissionRequest");
});

test("PermissionRequest：deny 决定带 message 透传给 Codex", async (t) => {
  const { home, done } = spawnBridge(permissionInput);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "data", "musey-approvals");
  const pendingDir = path.join(dir, "pending");
  const file = await waitFor(() => {
    const names = fs.existsSync(pendingDir) ? fs.readdirSync(pendingDir) : [];
    return names.length ? path.join(pendingDir, names[0]) : null;
  });
  const record = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.mkdirSync(path.join(dir, "decisions"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "decisions", `${record.id}.json`),
    JSON.stringify({ behavior: "deny", message: "在 Herdr 审批收件箱里拒绝了" }),
  );
  const result = await done;
  assert.deepEqual(JSON.parse(result.stdout), {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: { behavior: "deny", message: "在 Herdr 审批收件箱里拒绝了" },
    },
  });
});
