import test from "node:test";
import assert from "node:assert/strict";
import { activePlans, formatPlanTime, planLabel, planProgress } from "./plan.js";

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60_000;

function plan(session, at = NOW - 5 * 60_000) {
  return { session_id: session, terminal: "t1", cwd: "/Users/csb/Desktop/musey-workbench", at, plan: [
    { step: "开 worktree", status: "completed" },
    { step: "实现空间树", status: "in_progress" },
    { step: "合回 main", status: "pending" },
  ] };
}

test("activePlans: 只留还在跑且最近有活动的会话", () => {
  const sessions = [
    { session_id: "a", ended_at: null, updated_at: NOW - 60_000 },
    { session_id: "b", ended_at: NOW - 10_000, updated_at: NOW - 10_000 },
    { session_id: "c", ended_at: null, updated_at: NOW - 2 * HOUR },
  ];
  const out = activePlans([plan("a"), plan("b"), plan("c")], sessions, NOW);
  assert.deepEqual(out.map((item) => item.sessionId), ["a"]);
  assert.equal(out[0].session.session_id, "a");
});

test("activePlans: 找不到 session 时按计划时间兜底；没有 session_id 的丢弃", () => {
  const out = activePlans([plan("x"), plan("y", NOW - 2 * HOUR), { plan: [{ step: "z", status: "pending" }] }], [], NOW);
  assert.deepEqual(out.map((item) => item.sessionId), ["x"]);
  assert.equal(out[0].session, null);
});

test("planProgress / planLabel / formatPlanTime", () => {
  const item = activePlans([plan("a")], [{ session_id: "a", ended_at: null, updated_at: NOW }], NOW)[0];
  assert.deepEqual(planProgress(item), { done: 1, total: 3 });
  assert.equal(item.terminal, "t1");
  assert.equal(planLabel(item), "musey-workbench");
  assert.equal(planLabel({ sessionId: "01a2b8d2-e73b", cwd: "" }), "01a2b8d2");
  assert.match(formatPlanTime(NOW, NOW), /^\d\d:\d\d$/);
  assert.match(formatPlanTime(NOW - 24 * HOUR, NOW), /^\d+\/\d+ \d\d:\d\d$/);
  assert.equal(formatPlanTime(0), "");
});
