import test from "node:test";
import assert from "node:assert/strict";
import { normalizeHookPlan, planLine } from "./plan.js";

test("normalizeHookPlan: 过滤坏步骤，缺省状态按 pending", () => {
  const plan = normalizeHookPlan({
    session_id: " 01a2b8d2-e73b-74d3-8126-15463d658c41 ",
    plan: [{ step: " 读布局 ", status: "in_progress" }, { step: "" }, { step: "实现", status: "wat" }, null],
  });
  assert.equal(plan.sessionId, "01a2b8d2-e73b-74d3-8126-15463d658c41");
  assert.deepEqual(plan.steps, [
    { step: "读布局", status: "in_progress" },
    { step: "实现", status: "pending" },
  ]);
  assert.equal(normalizeHookPlan(null), null);
  assert.equal(normalizeHookPlan({ plan: [] }), null);
});

test("planLine: 没有 session_id 不显示，有则给进度和完整步骤", () => {
  assert.equal(planLine({ plan: [{ step: "a", status: "pending" }] }), null);
  assert.equal(planLine(null), null);
  const line = planLine({
    session_id: "abc",
    plan: [
      { step: "开 worktree", status: "completed" },
      { step: "读布局", status: "in_progress" },
      { step: "实现", status: "pending" },
    ],
  });
  assert.equal(line.sessionId, "abc");
  assert.equal(line.done, 1);
  assert.equal(line.total, 3);
  assert.equal(line.text, "计划 1/3 · 读布局");
  assert.match(line.detail, /✓ 开 worktree（已完成）/);
  assert.match(line.detail, /◐ 读布局（进行中）/);
  assert.match(line.detail, /○ 实现（待处理）/);
});

test("planLine: 全部完成", () => {
  const line = planLine({ session_id: "abc", plan: [{ step: "done", status: "completed" }] });
  assert.equal(line.text, "计划 1/1 已完成");
});
