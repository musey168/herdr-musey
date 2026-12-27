import test from "node:test";
import assert from "node:assert/strict";
import {
  addTask, normalizeStore, parseQuickAdd, toggleTask, groupsFor, counts, archiveTask, deleteTask,
  moveTask, updateTask, nextRepeat, agentPrompt, dueLabel, dayStart, addDays, emptyStore,
} from "./todo.js";

// 本地时间：2026-12-27 是周日。
const at = (d, h = 9, m = 0) => new Date(2026, 11, d, h, m, 0, 0).getTime();
const day = (d) => new Date(2026, 11, d).getTime();
const NOW = at(27, 10);

test("自然语言：日期、时间、标签、项目、优先级", () => {
  const p = parseQuickAdd("明天 15:00 交报告 #工作 @客户 !高", NOW);
  assert.equal(p.title, "交报告");
  assert.equal(p.due, at(28, 15));
  assert.equal(p.allDay, false);
  assert.deepEqual(p.tags, ["工作"]);
  assert.equal(p.project, "客户");
  assert.equal(p.priority, 3);

  assert.equal(parseQuickAdd("后天 写周报", NOW).due, day(29));
  assert.equal(parseQuickAdd("下周一 10点 开会", NOW).due, at(28, 10)); // 周日说的下周一 = 12-28（次日）
  assert.equal(parseQuickAdd("周五 复盘", NOW).due, new Date(2027, 0, 1).getTime()); // 12-27 是周日 → 周五是 1-1
  assert.equal(parseQuickAdd("2027-01-05 续费", NOW).due, new Date(2027, 0, 5).getTime());
  assert.equal(parseQuickAdd("1月3日 体检", NOW).due, new Date(2027, 0, 3).getTime());
  assert.equal(parseQuickAdd("3月5号 交账", NOW).due, new Date(2027, 2, 5).getTime());
  assert.equal(parseQuickAdd("今晚 8点 跑步", NOW).due, at(27, 20));
  assert.equal(parseQuickAdd("下午3点 电话", NOW).due, at(27, 15));
  assert.equal(parseQuickAdd("23:30 洗澡", NOW).due, at(27, 23, 30));
  assert.equal(parseQuickAdd("09:00 早会", NOW).due, at(28, 9)); // 已过 → 明天
  assert.equal(parseQuickAdd("每天 8点 俯卧撑", NOW).repeat, "day");
  assert.equal(parseQuickAdd("写周报 !2", NOW).priority, 2);
  assert.equal(parseQuickAdd("写周报 !低", NOW).priority, 1);
  assert.equal(parseQuickAdd("只有标题", NOW).due, null);
  assert.equal(parseQuickAdd("只有标题", NOW).priority, 0);
});

test("增改：新增、完成、重复任务生成下一次", () => {
  let s = emptyStore();
  ({ store: s } = addTask(s, "每天 8点 俯卧撑", NOW));
  assert.equal(s.tasks.length, 1);
  const t = s.tasks[0];
  assert.equal(t.repeat, "day");
  assert.equal(t.done, false);

  const done = toggleTask(s, t.id, NOW);
  assert.equal(done.tasks.length, 2); // 原任务已完成 + 新的下一次
  assert.equal(done.tasks[0].done, false);
  assert.equal(done.tasks[0].due, addDays(t.due, 1));
  assert.equal(done.tasks.find((x) => x.id === t.id).done, true);

  let plain = addTask(emptyStore(), "交报告", NOW).store;
  assert.equal(counts(plain, NOW).all, 1);
  plain = toggleTask(plain, plain.tasks[0].id, NOW);
  assert.equal(counts(plain, NOW).done, 1);
  assert.equal(counts(plain, NOW).all, 0);

  const edited = updateTask(plain, plain.tasks[0].id, { title: "交报告（改）" }, NOW);
  assert.equal(edited.tasks[0].title, "交报告（改）");
  assert.equal(deleteTask(edited, edited.tasks[0].id).tasks.length, 0);
});

test("重复的下一次：天 / 周 / 月 / 工作日", () => {
  assert.equal(nextRepeat(at(27, 8), "day", NOW), at(28, 8));
  assert.equal(nextRepeat(at(27, 8), "week", NOW), new Date(2027, 0, 3, 8).getTime());
  assert.equal(nextRepeat(at(27, 8), "month", NOW), new Date(2027, 0, 27, 8).getTime());
  // 12-25 周五 → 下一个工作日 12-28 周一
  assert.equal(nextRepeat(at(25, 8), "weekday", NOW), at(28, 8));
  assert.equal(nextRepeat(at(27, 8), "day", at(28, 9)), at(29, 8));
});

test("视图分组和计数", () => {
  let s = { version: 1, tasks: [
    { id: "a", title: "逾期", due: at(20), allDay: true, priority: 0, tags: [], done: false, archived: false, createdAt: 1, subtasks: [] },
    { id: "b", title: "今天", due: at(27, 15), allDay: false, priority: 2, tags: ["工作"], done: false, archived: false, createdAt: 2, subtasks: [] },
    { id: "c", title: "明天", due: at(28), allDay: true, priority: 0, tags: [], done: false, archived: false, createdAt: 3, subtasks: [] },
    { id: "d", title: "以后", due: new Date(2027, 0, 5).getTime(), allDay: true, priority: 0, tags: [], done: false, archived: false, createdAt: 4, subtasks: [] },
    { id: "e", title: "没日期", due: null, allDay: true, priority: 1, tags: [], done: false, archived: false, createdAt: 5, subtasks: [] },
    { id: "f", title: "完成", due: null, allDay: true, priority: 0, tags: ["工作"], done: true, doneAt: 3, archived: false, createdAt: 6, subtasks: [] },
    { id: "g", title: "归档", due: null, allDay: true, priority: 0, tags: [], done: true, archived: true, createdAt: 7, subtasks: [] },
  ] };
  s = normalizeStore(s);
  assert.deepEqual(counts(s, NOW), { today: 2, upcoming: 2, all: 5, done: 1, archived: 1 });

  assert.deepEqual(groupsFor(s, "today", { now: NOW }).map((g) => [g.key, g.tasks.map((t) => t.id)]), [["overdue", ["a"]], ["today", ["b"]]]);
  assert.deepEqual(groupsFor(s, "upcoming", { now: NOW }).map((g) => g.tasks.map((t) => t.id)), [["c"], ["d"]]);
  assert.deepEqual(groupsFor(s, "all", { now: NOW }).map((g) => g.key), ["overdue", "today", "tomorrow", "later", "someday"]);
  assert.deepEqual(groupsFor(s, "done", { now: NOW })[0].tasks.map((t) => t.id), ["f"]);
  assert.deepEqual(groupsFor(s, "archived", { now: NOW })[0].tasks.map((t) => t.id), ["g"]);

  // 搜索 / 标签筛选
  assert.deepEqual(groupsFor(s, "all", { now: NOW, query: "工作" }).flatMap((g) => g.tasks.map((t) => t.id)), ["b"]);
  assert.deepEqual(groupsFor(s, "all", { now: NOW, tag: "工作" }).flatMap((g) => g.tasks.map((t) => t.id)), ["b"]);
});

test("归档、手动排序、交给 agent 的 prompt", () => {
  let s = addTask(emptyStore(), "第一条", NOW).store;
  s = addTask(s, "第二条", NOW).store;
  const [second, first] = s.tasks; // 新加的排在最前面
  s = moveTask(s, first.id, -1);
  assert.equal(s.tasks[0].id, first.id);
  s = archiveTask(s, second.id, true, NOW);
  assert.equal(counts(s, NOW).archived, 1);
  assert.equal(groupsFor(s, "archived", { now: NOW })[0].tasks[0].id, second.id);

  const task = { ...first, notes: "带上合同", due: at(28, 15), allDay: false, tags: ["工作"], project: "客户", subtasks: [{ title: "打印", done: true }] };
  const prompt = agentPrompt(task);
  assert.match(prompt, /第一条/);
  assert.match(prompt, /带上合同/);
  assert.match(prompt, /2026-12-28 15:00/);
  assert.match(prompt, /- \[x\] 打印/);
  assert.match(prompt, /不要替我勾选/);

  assert.equal(dueLabel({ due: at(27, 15), allDay: false }, NOW), "今天 15:00");
  assert.equal(dueLabel({ due: at(28), allDay: true }, NOW), "明天");
  assert.equal(dueLabel({ due: at(20), allDay: true }, NOW), "12/20（已逾期）");
});

test("坏数据不崩：normalizeStore 接住任何 JSON", () => {
  assert.deepEqual(normalizeStore("not json"), emptyStore());
  assert.deepEqual(normalizeStore(null).tasks, []);
  const s = normalizeStore({ tasks: [null, { title: 5 }, { title: "ok", tags: "x", priority: 9, due: "later" }] });
  assert.equal(s.tasks.length, 1);
  assert.equal(s.tasks[0].title, "ok");
  assert.deepEqual(s.tasks[0].tags, []);
  assert.equal(s.tasks[0].priority, 0);
  assert.equal(s.tasks[0].due, null);
  assert.equal(addDays(dayStart(NOW), 1), dayStart(at(28)));
});

test("thread：normalize 兼容旧数据与坏值，重复任务不带上次会话", () => {
  const old = normalizeStore({ tasks: [{ title: "旧数据" }] });
  assert.equal(old.tasks[0].agent, null);
  assert.equal(old.tasks[0].thread, null);

  const s = normalizeStore({ tasks: [
    { title: "有会话", thread: { id: "11111111-2222-3333-4444-555555555555", name: "修 bug" } },
    { title: "缺 id", thread: { name: "x" } },
    { title: "非对象", thread: "abc" },
  ] });
  assert.deepEqual(s.tasks[0].thread, { id: "11111111-2222-3333-4444-555555555555", name: "修 bug" });
  assert.equal(s.tasks[1].thread, null);
  assert.equal(s.tasks[2].thread, null);

  assert.equal(addTask(emptyStore(), "新任务", NOW).task.thread, null);

  const rep = addTask(emptyStore(), "每天 8点 复盘", NOW).store;
  const id = rep.tasks[0].id;
  const withThread = updateTask(rep, id, { thread: { id: "11111111-2222-3333-4444-555555555555", name: "会话" } }, NOW);
  const toggled = toggleTask(withThread, id, NOW);
  assert.equal(toggled.tasks.find((x) => x.id !== id).thread, null);
});
