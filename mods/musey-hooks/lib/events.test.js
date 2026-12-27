import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SESSIONS,
  NOTIFY_MAX_AGE_MS,
  applyEvents,
  emptyState,
  notificationFor,
  parseLines,
  stateFromShared,
} from "./events.js";

const at = (ms) => ({ ts: ms });

test("parseLines 跳过空行、坏行和缺 event 的行", () => {
  const text = [
    JSON.stringify({ event: "Stop", ts: 1 }),
    "",
    "{broken",
    JSON.stringify({ ts: 2 }),
    JSON.stringify({ event: "SessionEnd", ts: 3 }),
    '{"event":"SessionStart"',
  ].join("\n");
  assert.deepEqual(parseLines(text).map((e) => e.event), ["Stop", "SessionEnd"]);
  assert.deepEqual(parseLines(""), []);
  assert.deepEqual(parseLines(null), []);
});

test("session 生命周期：SessionStart / Stop / SessionEnd", () => {
  const events = [
    { event: "SessionStart", ts: 10, session_id: "s1", terminal: "t1", cwd: "/tmp/p", payload: { source: "startup", model: "gpt-5" } },
    { event: "Stop", ts: 20, session_id: "s1", terminal: "t1", payload: { last_assistant_message: "  做完了\n  next  ", stop_hook_active: false } },
    { event: "SessionEnd", ts: 30, session_id: "s1", terminal: "t1", payload: { reason: "other" } },
  ];
  const { state, touched } = applyEvents(emptyState(), events);
  assert.deepEqual([...touched], ["sessions"]);
  assert.equal(state.sessions.length, 1);
  assert.deepEqual(state.sessions[0], {
    session_id: "s1",
    started_at: 10,
    terminal: "t1",
    cwd: "/tmp/p",
    updated_at: 30,
    last_event: "SessionEnd",
    source: "startup",
    model: "gpt-5",
    ended_at: 30,
    reason: "other",
    last_message: "做完了 next",
  });
});

test("sessions 按更新时间排序并限制条数", () => {
  let state = emptyState();
  for (let i = 0; i < MAX_SESSIONS + 5; i += 1) {
    state = applyEvents(state, [{ event: "SessionStart", ts: i + 1, session_id: `s${i}`, payload: { source: "startup" } }]).state;
  }
  assert.equal(state.sessions.length, MAX_SESSIONS);
  assert.equal(state.sessions[0].session_id, `s${MAX_SESSIONS + 4}`);
  assert.equal(state.sessions.at(-1).session_id, "s5");
});

test("PostModelRequest 累加 token 用量，并按 request_id + attempt_number 去重", () => {
  const base = { event: "PostModelRequest", session_id: "s1", payload: { request_id: "req-1", attempt_number: 1, model: "gpt-5", status: "completed", token_usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 20, reasoning_output_tokens: 5, total_tokens: 125 } } };
  const retry = { ...base, payload: { ...base.payload, attempt_number: 2, token_usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } } };
  const failed = { ...base, ts: 40, payload: { request_id: "req-2", attempt_number: 1, status: "failed", token_usage: null } };

  let state = emptyState();
  const first = applyEvents(state, [{ ...base, ts: 10 }, { ...base, ts: 11 }]);
  state = first.state;
  assert.deepEqual([...first.touched], ["usage"]);
  assert.equal(state.usage.requests, 1);
  assert.equal(state.usage.total_tokens, 125);
  assert.equal(state.usage.input_tokens, 100);

  state = applyEvents(state, [{ ...retry, ts: 20 }, { ...failed, ts: 30 }]).state;
  assert.equal(state.usage.requests, 3);
  assert.equal(state.usage.failed, 1);
  assert.equal(state.usage.total_tokens, 137);
  assert.equal(state.usage.input_tokens, 110);
  assert.equal(state.usage.output_tokens, 22);
  assert.equal(state.usage.last.request_id, "req-2");
  assert.equal(state.usage.last.total_tokens, null);

  const again = applyEvents(state, [{ ...failed, ts: 31 }]);
  assert.equal(again.state.usage.requests, 3);
  assert.equal(again.state.usage.failed, 1);
  assert.equal(again.touched.size, 0);
});

test("PostToolUse(update_plan) 写 hooks.plan", () => {
  const event = {
    event: "PostToolUse",
    ts: 50,
    session_id: "s1",
    terminal: "t1",
    cwd: "/tmp/p",
    payload: {
      tool_name: "update_plan",
      tool_input: {
        explanation: "先写测试",
        plan: [
          { step: "写测试", status: "completed" },
          { step: "写实现", status: "in_progress" },
        ],
      },
    },
  };
  const { state, touched } = applyEvents(emptyState(), [event]);
  assert.deepEqual([...touched], ["activity", "plan"]);
  assert.deepEqual(state.plan, {
    session_id: "s1",
    terminal: "t1",
    cwd: "/tmp/p",
    explanation: "先写测试",
    plan: [
      { step: "写测试", status: "completed" },
      { step: "写实现", status: "in_progress" },
    ],
    at: 50,
  });
  assert.equal(state.plans.length, 1);
  assert.equal(state.plans[0].session_id, "s1");
  assert.equal(state.sessions.length, 1);
  assert.equal(state.sessions[0].last_tool, "update_plan");
  assert.equal(state.sessions[0].tool_calls, 1);
  assert.equal(state.usage.requests, 0);
});

test("plans 按会话留在 hooks.plans，SessionEnd 清掉该会话", () => {
  const planEvent = (session, at, step) => ({
    event: "PostToolUse",
    ts: at,
    session_id: session,
    payload: { tool_name: "update_plan", tool_input: { plan: [{ step, status: "in_progress" }] } },
  });
  const first = applyEvents(emptyState(), [planEvent("a", 100, "A1"), planEvent("b", 200, "B1")]);
  assert.deepEqual(first.state.plans.map((p) => p.session_id), ["b", "a"]);
  assert.equal(first.state.plan.session_id, "b");

  const ended = applyEvents(first.state, [{ event: "SessionEnd", ts: 300, session_id: "b" }]);
  assert.deepEqual(ended.state.plans.map((p) => p.session_id), ["a"]);
  assert.equal(ended.state.plan, null);
});

test("UserPromptSubmit 记录最近 prompt、次数和 permission_mode", () => {
  const events = [
    { event: "SessionStart", ts: 10, session_id: "s1", terminal: "t1", payload: { source: "startup" } },
    {
      event: "UserPromptSubmit",
      ts: 20,
      session_id: "s1",
      payload: { prompt: "  帮我\n 看看 repo  ", permission_mode: "default" },
    },
    { event: "UserPromptSubmit", ts: 30, session_id: "s1", payload: { prompt: "第二条" } },
  ];
  const { state, touched } = applyEvents(emptyState(), events);
  assert.deepEqual([...touched], ["sessions"]);
  const session = state.sessions[0];
  assert.equal(session.last_prompt, "第二条");
  assert.equal(session.prompts, 2);
  assert.equal(session.permission_mode, "default");
  assert.equal(session.last_event, "UserPromptSubmit");
});

test("PreCompact / PostCompact 更新压缩状态", () => {
  const events = [
    { event: "SessionStart", ts: 10, session_id: "s1", payload: { source: "startup" } },
    { event: "PreCompact", ts: 20, session_id: "s1", payload: { trigger: "auto" } },
  ];
  let { state, touched } = applyEvents(emptyState(), events);
  assert.deepEqual([...touched], ["sessions"]);
  assert.equal(state.sessions[0].compacting, true);
  assert.equal(state.sessions[0].compact_trigger, "auto");

  ({ state, touched } = applyEvents(state, [{ event: "PostCompact", ts: 30, session_id: "s1", payload: { trigger: "auto" } }]));
  assert.deepEqual([...touched], ["sessions"]);
  assert.equal(state.sessions[0].compacting, false);
  assert.equal(state.sessions[0].compactions, 1);
  assert.equal(state.sessions[0].last_compact_at, 30);
  assert.equal(state.sessions[0].compact_trigger, "auto");
});

test("SubagentStart / SubagentStop 记录 subagents，不覆盖主会话 last_message", () => {
  const events = [
    { event: "SessionStart", ts: 10, session_id: "s1", terminal: "t1", payload: { source: "startup" } },
    { event: "Stop", ts: 20, session_id: "s1", payload: { last_assistant_message: "主会话", stop_hook_active: false } },
    {
      event: "SubagentStart",
      ts: 30,
      session_id: "s1",
      payload: { agent_id: "a1", agent_type: "reviewer", model: "gpt-5" },
    },
    {
      event: "SubagentStop",
      ts: 40,
      session_id: "s1",
      payload: { agent_id: "a1", agent_type: "reviewer", last_assistant_message: "子任务完成", stop_hook_active: false },
    },
  ];
  const { state, touched } = applyEvents(emptyState(), events);
  assert.deepEqual([...touched], ["sessions"]);
  const session = state.sessions[0];
  assert.equal(session.last_message, "主会话");
  assert.equal(session.subagent_runs, 1);
  assert.deepEqual(session.subagents, [
    {
      agent_id: "a1",
      agent_type: "reviewer",
      started_at: 30,
      status: "done",
      stopped_at: 40,
      last_message: "子任务完成",
    },
  ]);
});

test("PreToolUse / PostToolUse 记录工具活动，子 agent 工具事件不覆盖主会话", () => {
  const state = emptyState();
  const started = applyEvents(state, [
    {
      event: "PreToolUse",
      ts: 10,
      session_id: "s1",
      payload: { tool_name: "exec_command", tool_use_id: "call-1", tool_input: { command: "ls" } },
    },
    {
      event: "PreToolUse",
      ts: 11,
      session_id: "s1",
      payload: { tool_name: "exec_command", tool_use_id: "call-2", tool_input: { command: "pwd" }, agent_id: "a1", agent_type: "reviewer" },
    },
    {
      event: "PostToolUse",
      ts: 12,
      session_id: "s1",
      payload: { tool_name: "exec_command", tool_use_id: "call-1", tool_input: { command: "ls" } },
    },
  ]);
  assert.deepEqual([...started.touched], ["activity"]);
  const session = started.state.sessions[0];
  assert.equal(session.last_tool, "exec_command");
  assert.equal(session.tool_calls, 1);
  assert.equal(session.last_tool_at, 12);
  assert.equal(session.last_event, "PostToolUse");
});

test("PreModelRequest + PostModelRequest 计算请求耗时并清理 pending", () => {
  const pre = {
    event: "PreModelRequest",
    ts: 1000,
    session_id: "s1",
    payload: { request_id: "req-1", attempt_number: 1, kind: "sampling", model: "gpt-5" },
  };
  const post = {
    event: "PostModelRequest",
    ts: 1250,
    session_id: "s1",
    payload: {
      request_id: "req-1",
      attempt_number: 1,
      model: "gpt-5",
      status: "completed",
      token_usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 },
    },
  };
  const first = applyEvents(emptyState(), [pre]);
  assert.equal(first.touched.size, 0);
  assert.equal(first.state.pending["req-1#1"], 1000);

  const second = applyEvents(first.state, [post]);
  assert.deepEqual([...second.touched], ["usage"]);
  assert.equal(second.state.usage.last.duration_ms, 250);
  assert.equal(second.state.pending["req-1#1"], undefined);
});

test("stateFromShared 接住坏数据", () => {
  const state = stateFromShared("oops", { total_tokens: 9 }, [], "oops");
  assert.deepEqual(state.sessions, []);
  assert.equal(state.usage.total_tokens, 9);
  assert.equal(state.usage.requests, 0);
  assert.equal(state.plan, null);
  assert.deepEqual(state.plans, []);
});

test("stateFromShared 从旧 hooks.plan 迁移到 hooks.plans", () => {
  const plan = { session_id: "s1", plan: [{ step: "旧计划", status: "in_progress" }], at: 10 };
  const state = stateFromShared([], {}, plan, []);
  assert.deepEqual(state.plans, [plan]);
  const withPlans = stateFromShared([], {}, plan, [{ session_id: "s2", plan: [], at: 20 }]);
  assert.deepEqual(withPlans.plans.map((item) => item.session_id), ["s2"]);
});

test("notificationFor: 只有 Stop / PermissionRequest / Interrupt / PostCompact 会通知", () => {
  const now = 1_000_000;
  const stop = { event: "Stop", ts: now, payload: { last_assistant_message: "  完成\n了  ", stop_hook_active: false } };
  const permission = { event: "PermissionRequest", ts: now, payload: { tool_name: "shell" } };
  const interrupt = { event: "Interrupt", ts: now, payload: {} };
  const compact = { event: "PostCompact", ts: now, payload: { trigger: "auto" } };

  assert.deepEqual(notificationFor(stop, null, now), { title: "Codex 本轮完成", body: "完成 了", level: "info" });
  assert.deepEqual(notificationFor(permission, null, now), { title: "Codex 需要你确认", body: "shell", level: "warning" });
  assert.deepEqual(notificationFor(interrupt, null, now), { title: "Codex 被中断", body: "", level: "info" });
  assert.deepEqual(notificationFor(compact, null, now), { title: "Codex 已压缩上下文", body: "自动压缩", level: "info" });
  assert.deepEqual(notificationFor({ ...compact, payload: { trigger: "manual" } }, null, now), {
    title: "Codex 已压缩上下文",
    body: "手动压缩",
    level: "info",
  });
  assert.equal(notificationFor({ event: "SessionStart", ts: now }, null, now), null);
  assert.equal(notificationFor({ event: "PostModelRequest", ts: now }, null, now), null);
  assert.equal(notificationFor({ event: "UserPromptSubmit", ts: now }, null, now), null);
  assert.equal(notificationFor({ event: "SubagentStop", ts: now }, null, now), null);
  assert.equal(notificationFor({ event: "PostToolUse", ts: now }, null, now), null);
  // 有 agent 时标题带上 space 名，一眼知道是谁。
  assert.equal(
    notificationFor(stop, { focused: false, status: "working", space_name: "musey-workbench" }, now).title,
    "Codex 本轮完成 · musey-workbench",
  );
  assert.equal(
    notificationFor(stop, { focused: false, status: "working", space_name: "  " }, now).title,
    "Codex 本轮完成",
  );
});

test("notificationFor: 避开前台聚焦中 / needs you 已提醒 / 续跑 / 旧事件", () => {
  const now = 1_000_000;
  const stop = { event: "Stop", ts: now, payload: { last_assistant_message: "done", stop_hook_active: false } };

  assert.equal(notificationFor(stop, { focused: true, status: "working" }, now), null);
  // 窗口不在前台（切去别的 app）时，即使终端在 Herdr 里仍聚焦也要提醒。
  assert.ok(notificationFor(stop, { focused: true, status: "working" }, now, false));
  // Herdr 的 Codex finished 已被 musey-notify 隐藏，Stop 由 hooks 通知，不能因 status done 吞掉。
  assert.ok(notificationFor(stop, { focused: false, status: "done" }, now));
  assert.ok(notificationFor(stop, { focused: false, status: "working" }, now));
  assert.equal(notificationFor({ ...stop, payload: { ...stop.payload, stop_hook_active: true } }, null, now), null);
  assert.equal(notificationFor({ ...stop, ts: now - NOTIFY_MAX_AGE_MS - 1 }, null, now), null);
  assert.ok(notificationFor({ ...stop, ts: now - NOTIFY_MAX_AGE_MS + 1000 }, null, now));

  const permission = { event: "PermissionRequest", ts: now, payload: { tool_name: "shell" } };
  assert.equal(notificationFor(permission, { focused: false, status: "blocked" }, now), null);
  assert.equal(notificationFor(permission, { focused: true, status: "blocked" }, now, false), null);
  assert.ok(notificationFor(permission, { focused: false, status: "working" }, now));

  const compact = { event: "PostCompact", ts: now, payload: { trigger: "auto" } };
  assert.equal(notificationFor(compact, { focused: true, status: "working" }, now), null);
  assert.ok(notificationFor(compact, { focused: true, status: "working" }, now, false));
  assert.equal(notificationFor({ ...compact, ts: now - NOTIFY_MAX_AGE_MS - 1 }, null, now), null);
  assert.ok(notificationFor(compact, { focused: false, status: "working" }, now));
});

test("SessionEnd 清掉同一个会话的计划，别的会话的计划不动", () => {
  const plan = {
    session_id: "s1",
    terminal: "t1",
    cwd: "/tmp",
    explanation: null,
    plan: [{ step: "a", status: "in_progress" }],
    at: 100,
  };
  const base = { ...emptyState(), plan };

  const other = applyEvents(base, [{ event: "SessionEnd", session_id: "s2", ts: 200, payload: { reason: "other" } }]);
  assert.deepEqual(other.state.plan, plan);
  assert.equal(other.touched.has("plan"), false);

  const mine = applyEvents(base, [{ event: "SessionEnd", session_id: "s1", ts: 200, payload: { reason: "other" } }]);
  assert.equal(mine.state.plan, null);
  assert.equal(mine.touched.has("plan"), true);
});
