import test from "node:test";
import assert from "node:assert/strict";
import { emptyStore, normalizeStore } from "./todo.js";
import {
  PLAN_STATUS_LABEL,
  PLAN_STALE_MS,
  formatPlanTime,
  importPlanAsTasks,
  isPlanLive,
  normalizeHookPlan,
  shortSession,
} from "./plan.js";

const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
const NOW = at(28, 10, 30);
const SESSION = "11111111-2222-3333-4444-555555555555";

const planValue = {
  session_id: SESSION,
  terminal: "t7",
  cwd: "/tmp/p",
  explanation: "先写测试",
  plan: [
    { step: "写测试", status: "completed" },
    { step: "写实现", status: "in_progress" },
    { step: "  补文档\n 和验收 ", status: "pending" },
  ],
  at: at(28, 9, 5),
};

test("normalizeHookPlan 规整 shared 数据，坏数据返回 null", () => {
  assert.equal(normalizeHookPlan(null), null);
  assert.equal(normalizeHookPlan({}), null);
  assert.equal(normalizeHookPlan({ plan: [] }), null);
  assert.equal(normalizeHookPlan({ plan: [null, { step: "  " }] }), null);
  assert.equal(normalizeHookPlan("garbage"), null);

  const plan = normalizeHookPlan(planValue);
  assert.equal(plan.sessionId, SESSION);
  assert.equal(plan.sessionShort, "11111111");
  assert.equal(plan.explanation, "先写测试");
  assert.equal(plan.at, at(28, 9, 5));
  assert.deepEqual(plan.steps, [
    { step: "写测试", status: "completed" },
    { step: "写实现", status: "in_progress" },
    { step: "补文档 和验收", status: "pending" },
  ]);
  assert.equal(normalizeHookPlan({ plan: [{ step: "x", status: "weird" }] }).steps[0].status, "pending");
  assert.equal(normalizeHookPlan({ plan: [{ step: "x", status: "pending" }] }).sessionShort, "");
});

test("来源短 session 和时间", () => {
  assert.equal(shortSession(SESSION), "11111111");
  assert.equal(shortSession(""), "");
  assert.equal(shortSession(null), "");
  assert.equal(formatPlanTime(at(28, 9, 5), NOW), "09:05");
  assert.equal(formatPlanTime(at(27, 23, 0), NOW), "12/27 23:00");
  assert.equal(formatPlanTime(0, NOW), "");
  assert.equal(formatPlanTime("bad", NOW), "");
  assert.equal(PLAN_STATUS_LABEL.in_progress, "进行中");
});

test("导入为待办：只加未完成且不重复的步骤", () => {
  const first = importPlanAsTasks(emptyStore(), planValue, NOW);
  assert.equal(first.added, 2);
  assert.deepEqual(first.store.tasks.map((task) => task.title), ["写实现", "补文档 和验收"]);
  const task = first.store.tasks[0];
  assert.equal(task.done, false);
  assert.equal(task.due, null);
  assert.deepEqual(task.tags, ["codex"]);
  assert.match(task.notes, /11111111/);
  assert.equal(normalizeStore(JSON.stringify(first.store)).tasks.length, 2);

  const second = importPlanAsTasks(first.store, planValue, NOW + 1000);
  assert.equal(second.added, 0);
  assert.equal(second.store, first.store);

  // 未归档的同名待办（含已完成）跳过，归档过的不算；同一次计划里重复的步骤只导一条。
  const withDone = {
    ...emptyStore(),
    tasks: [
      { ...task, id: "done1", title: "写实现", done: true },
      { ...task, id: "arch1", title: "补文档 和验收", archived: true },
    ],
  };
  const third = importPlanAsTasks(
    withDone,
    {
      ...planValue,
      plan: [
        { step: "写实现", status: "pending" },
        { step: "补文档 和验收", status: "pending" },
        { step: "补文档 和验收", status: "pending" },
      ],
    },
    NOW,
  );
  assert.equal(third.added, 1);
  assert.equal(third.store.tasks[0].title, "补文档 和验收");
});

test("isPlanLive：terminal 还在才算当前计划，没 terminal 的老数据按时间窗口兜底", () => {
  const plan = normalizeHookPlan(planValue);
  assert.equal(plan.terminal, "t7");
  assert.equal(isPlanLive(plan, ["t7", "t9"], NOW), true);
  assert.equal(isPlanLive(plan, ["t9"], NOW), false);
  assert.equal(isPlanLive(plan, [], NOW), false);

  const legacy = normalizeHookPlan({ ...planValue, terminal: undefined, at: NOW - 60_000 });
  assert.equal(legacy.terminal, null);
  assert.equal(isPlanLive(legacy, [], NOW), true);
  assert.equal(isPlanLive(legacy, [], NOW + PLAN_STALE_MS + 1), false);
  assert.equal(isPlanLive(normalizeHookPlan({ ...planValue, terminal: undefined, at: 0 }), [], NOW), false);
  assert.equal(isPlanLive(null, ["t7"], NOW), false);
});
