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
  assert.deepEqual([...touched], ["plan"]);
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
  assert.equal(state.sessions.length, 0);
  assert.equal(state.usage.requests, 0);
});

test("stateFromShared 接住坏数据", () => {
  const state = stateFromShared("oops", { total_tokens: 9 }, []);
  assert.deepEqual(state.sessions, []);
  assert.equal(state.usage.total_tokens, 9);
  assert.equal(state.usage.requests, 0);
  assert.equal(state.plan, null);
});

test("notificationFor: 只看 Stop / PermissionRequest / Interrupt", () => {
  const now = 1_000_000;
  const stop = { event: "Stop", ts: now, payload: { last_assistant_message: "  完成\n了  ", stop_hook_active: false } };
  const permission = { event: "PermissionRequest", ts: now, payload: { tool_name: "shell" } };
  const interrupt = { event: "Interrupt", ts: now, payload: {} };

  assert.deepEqual(notificationFor(stop, null, now), { title: "Codex 本轮完成", body: "完成 了", level: "info" });
  assert.deepEqual(notificationFor(permission, null, now), { title: "Codex 需要你确认", body: "shell", level: "warning" });
  assert.deepEqual(notificationFor(interrupt, null, now), { title: "Codex 被中断", body: "", level: "info" });
  assert.equal(notificationFor({ event: "SessionStart", ts: now }, null, now), null);
  assert.equal(notificationFor({ event: "PostModelRequest", ts: now }, null, now), null);
});

test("notificationFor: 避开聚焦中 / OSC 7501 已提醒 / 续跑 / 旧事件", () => {
  const now = 1_000_000;
  const stop = { event: "Stop", ts: now, payload: { last_assistant_message: "done", stop_hook_active: false } };

  assert.equal(notificationFor(stop, { focused: true, status: "working" }, now), null);
  assert.equal(notificationFor(stop, { focused: false, status: "done" }, now), null);
  assert.equal(notificationFor(stop, { focused: false, status: "blocked" }, now), null);
  assert.ok(notificationFor(stop, { focused: false, status: "working" }, now));
  assert.equal(notificationFor({ ...stop, payload: { ...stop.payload, stop_hook_active: true } }, null, now), null);
  assert.equal(notificationFor({ ...stop, ts: now - NOTIFY_MAX_AGE_MS - 1 }, null, now), null);
  assert.ok(notificationFor({ ...stop, ts: now - NOTIFY_MAX_AGE_MS + 1000 }, null, now));

  const permission = { event: "PermissionRequest", ts: now, payload: { tool_name: "shell" } };
  assert.equal(notificationFor(permission, { focused: false, status: "blocked" }, now), null);
  assert.ok(notificationFor(permission, { focused: false, status: "working" }, now));
});
