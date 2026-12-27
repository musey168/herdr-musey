import test from "node:test";
import assert from "node:assert/strict";
import { addTask, dueLabel, emptyStore, normalizeStore, parseQuickAdd, PRIORITY_LABEL } from "./todo.js";
import { prefillTitle, PREFILL_LIMIT } from "./prefill.js";

// 本地时间：2026-12-27 是周日。
const at = (d, h = 9, m = 0) => new Date(2026, 11, d, h, m, 0, 0).getTime();
const NOW = at(27, 10);

test("parseQuickAdd：复制自 musey-todo 的解析行为一致", () => {
  const p = parseQuickAdd("明天 15:00 交报告 #工作 @客户 !高", NOW);
  assert.equal(p.title, "交报告");
  assert.equal(p.due, at(28, 15));
  assert.equal(p.allDay, false);
  assert.deepEqual(p.tags, ["工作"]);
  assert.equal(p.project, "客户");
  assert.equal(p.priority, 3);

  assert.equal(parseQuickAdd("后天 写周报", NOW).due, new Date(2026, 11, 29).getTime());
  assert.equal(parseQuickAdd("每天 8点 俯卧撑", NOW).repeat, "day");
  assert.equal(parseQuickAdd("写周报 !2", NOW).priority, 2);
  assert.equal(parseQuickAdd("只有标题", NOW).due, null);
  assert.equal(PRIORITY_LABEL[3], "高");
});

test("addTask 把新待办排到最前面，别的任务原样保留", () => {
  let store = emptyStore();
  ({ store } = addTask(store, "第一条", NOW));
  const { store: next, task } = addTask(store, "明天 15:00 交报告 #工作 !高", NOW);
  assert.equal(next.tasks.length, 2);
  assert.equal(next.tasks[0].id, task.id);
  assert.equal(next.tasks[0].title, "交报告");
  assert.equal(next.tasks[0].priority, 3);
  assert.equal(next.tasks[1].title, "第一条");
  assert.throws(() => addTask(emptyStore(), "   ", NOW), /不能为空/);
});

test("normalizeStore 接住任何 JSON，dueLabel 写中文时间", () => {
  assert.deepEqual(normalizeStore("not json"), { version: 1, tasks: [] });
  const store = normalizeStore(JSON.stringify({ tasks: [{ title: "x", due: at(28, 15), allDay: false }] }));
  assert.equal(store.tasks.length, 1);
  assert.equal(dueLabel(store.tasks[0], NOW), "明天 15:00");
  assert.equal(dueLabel({ due: at(27, 15), allDay: false }, NOW), "今天 15:00");
});

test("prefillTitle：压成一行、截断、空值兜底", () => {
  assert.equal(prefillTitle("  foo \n bar\t baz  "), "foo bar baz");
  assert.equal(prefillTitle(null), "");
  assert.equal(prefillTitle("x".repeat(10), 10), "x".repeat(10));
  assert.equal(prefillTitle("x".repeat(11), 10), `${"x".repeat(9)}…`);
  assert.equal(prefillTitle("x".repeat(PREFILL_LIMIT + 5), PREFILL_LIMIT).length, PREFILL_LIMIT);
});
