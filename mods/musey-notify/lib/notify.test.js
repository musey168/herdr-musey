import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  QUEUE_KEY,
  addItem,
  clickCommand,
  dismissItem,
  escapeArg,
  groupOf,
  isHidden,
  itemFromProps,
  markSys,
  notifierArgs,
  osascriptArgs,
  parseQueue,
  pruneItems,
  settleSys,
  shellQuote,
  timeoutOf,
} from "./notify.js";

test("只隐藏 Herdr 自己的 Codex finished，其它提醒照常", () => {
  assert.equal(isHidden({ title: "Codex finished" }), true);
  assert.equal(isHidden({ title: "  codex FINISHED  " }), true);
  assert.equal(isHidden({ title: "Codex needs you" }), false);
  assert.equal(isHidden({ title: "Codex 本轮完成" }), false);
});

test("超时默认值跟 app 的 toast 一致", () => {
  assert.equal(timeoutOf({}), 5000);
  assert.equal(timeoutOf({ level: "info" }), 5000);
  assert.equal(timeoutOf({ level: "error" }), 8000);
  assert.equal(timeoutOf({ level: "warning" }), 8000);
  assert.equal(timeoutOf({ timeout: 3000, level: "error" }), 3000);
  assert.equal(timeoutOf({ timeout: 10 }), 5000); // 太小的当作没设
  assert.equal(timeoutOf({ timeout: 999999 }), 60000);
});

test("同一 agent 共用 group，其它提醒各自独立", () => {
  const agent = groupOf({ action: { name: "agent.focus", args: { terminal: "t1g3" } } }, "ov1");
  assert.equal(agent, "herdr-agent-t1g3");
  assert.equal(groupOf({ action: { name: "agent.focus", args: { terminal: "t1g3" } } }, "ov2"), agent);
  assert.notEqual(groupOf({ action: { name: "agent.focus", args: { terminal: "t9" } } }, "ov3"), agent);
  assert.equal(groupOf({ action: { name: "musey-archive.restore-7" } }, "ov4"), "herdr-ov4");
  assert.equal(groupOf({}, "ov5"), "herdr-ov5");
});

test("从 notify props 生成条目", () => {
  const now = 1_000_000;
  const item = itemFromProps(
    {
      overlay: "ov-1",
      title: " Codex 本轮完成 ",
      body: "做好了",
      level: "warning",
      action: { name: "agent.focus", args: { terminal: "t7" } },
    },
    now,
  );
  assert.equal(item.id, "ov-1");
  assert.equal(item.title, "Codex 本轮完成");
  assert.equal(item.body, "做好了");
  assert.equal(item.level, "warning");
  assert.deepEqual(item.action, { name: "agent.focus", args: { terminal: "t7" } });
  assert.equal(item.group, "herdr-agent-t7");
  assert.equal(item.expires, now + 8000);
  assert.equal(item.sys, false);

  const plain = itemFromProps({ overlay: "ov-2", title: "已归档" }, now);
  assert.equal(plain.action, null);
  assert.equal(plain.icon, "");
  assert.equal(plain.level, "info");
});

test("队列：去重、封顶、过期清理、点掉、标记已发系统通知", () => {
  const make = (id, expires) => ({ id, expires });
  let queue = [];
  for (const id of ["a", "b", "c", "d", "e", "f"]) queue = addItem(queue, make(id, 100));
  assert.deepEqual(queue.map((item) => item.id), ["b", "c", "d", "e", "f"]);
  queue = addItem(queue, make("c", 200));
  assert.deepEqual(queue.map((item) => item.id), ["b", "d", "e", "f", "c"]);
  assert.equal(queue.find((item) => item.id === "c").expires, 200);

  assert.deepEqual(pruneItems([make("old", 10), make("new", 30)], 20).map((item) => item.id), ["new"]);
  assert.deepEqual(dismissItem([make("a", 1), make("b", 2)], "a").map((item) => item.id), ["b"]);
  assert.equal(markSys([make("a", 1)], "a")[0].sys, true);
  assert.deepEqual(settleSys([{ id: "a", expires: 1, sysPending: true }], "a", true), [
    { id: "a", expires: 1, sys: true, sysPending: false },
  ]);
  assert.deepEqual(settleSys([{ id: "a", expires: 1, sysPending: true }], "a", false), [
    { id: "a", expires: 1, sys: false, sysPending: false },
  ]);
});

test("parseQueue 只吃合法的队列，坏数据当成空", () => {
  assert.deepEqual(parseQueue(null), []);
  assert.deepEqual(parseQueue("{坏 json"), []);
  assert.deepEqual(parseQueue([{ id: "a", expires: "10" }, { nope: 1 }, "x"]).map((item) => item.id), ["a"]);
  assert.equal(QUEUE_KEY, "musey-notify.queue");
  assert.equal(parseQueue([{ id: "a", expires: 1 }])[0].id, "a");
});

test("terminal-notifier 文本参数统一加反斜杠，空值留给空标题场景", () => {
  assert.equal(escapeArg("Codex 完成"), "\\Codex 完成");
  assert.equal(escapeArg("--resume"), "\\--resume");
  assert.equal(escapeArg(""), "");
});

test("shell 引号与点击命令", () => {
  assert.equal(shellQuote("a b"), "'a b'");
  assert.equal(shellQuote("it's"), "'it'\\''s'");
  const app = "/Users/csb/.local/bin/herdr-app";
  assert.equal(
    clickCommand({ name: "agent.focus", args: { terminal: "t1g3" } }, app),
    `'${app}' do 'agent.focus' '{"terminal":"t1g3"}'`,
  );
  assert.equal(clickCommand({ name: "musey-archive.restore-7", args: {} }, app), `'${app}' do 'musey-archive.restore-7'`);
  assert.equal(clickCommand(null, app), "");
});

test("系统通知参数：正文、分组、点击聚焦、声音", () => {
  const app = "/Users/csb/.local/bin/herdr-app";
  const item = {
    id: "ov-1",
    title: "Codex 本轮完成",
    body: "改了 main.js",
    group: "herdr-agent-t1g3",
    action: { name: "agent.focus", args: { terminal: "t1g3" } },
  };
  const args = notifierArgs(item, { herdrApp: app, sound: true });
  assert.deepEqual(args.slice(0, 4), ["-title", "\\Codex 本轮完成", "-message", "\\改了 main.js"]);
  const flag = (name) => args[args.indexOf(name) + 1];
  assert.equal(flag("-group"), "herdr-agent-t1g3");
  assert.equal(flag("-activate"), "dev.herdr.app");
  assert.equal(flag("-execute"), `'${app}' do 'agent.focus' '{"terminal":"t1g3"}'`);
  assert.equal(flag("-sound"), "default");
});

test("系统通知参数：没有正文时标题进正文，没有 action 时不带 -execute", () => {
  const args = notifierArgs({ id: "ov-2", title: "Codex 被中断", body: "", group: "herdr-ov2", action: null });
  assert.deepEqual(args.slice(0, 4), ["-title", "", "-message", "\\Codex 被中断"]);
  assert.equal(args.includes("-execute"), false);
  assert.equal(args.includes("-sound"), false);
});

test("osascript 兜底参数里引号转义", () => {
  const args = osascriptArgs({ title: 'He said "hi"', body: "a\\b" });
  assert.equal(args[0], "-e");
  assert.equal(args[1], 'display notification "a\\\\b" with title "He said \\"hi\\""');
});

test("通知卡片点击用事件里的 cx，不捕获 render 时的 cx", () => {
  const code = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(code, /\.on_click\(\(_e, cx\) => this\.activate\(item, cx\)\)/);
  assert.doesNotMatch(code, /\.on_click\(\(\) => this\.activate\(item, cx\)\)/);
});

test("隐藏的通知也会关掉 Herdr 的 toast overlay", () => {
  const code = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(code, /if \(isHidden\(p\)\) return false;/);
  assert.match(code, /if \(!deferred\) closeOverlay\(p\.overlay\);/);
});
