import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MESSAGE_CHARS, RECENT_THREADS, parseQueueResult, parseThreadsResult, queueArgs,
  recentThreads, shortThreadId, validThreadId,
} from "./queue.js";

const THREAD = "019a2c1e-7b3d-7f10-8a5c-2d1e9f0a3b4c";
const OTHER = "11111111-2222-3333-4444-555555555555";

test("validThreadId 只接受标准 UUID", () => {
  assert.equal(validThreadId(THREAD), true);
  assert.equal(validThreadId(THREAD.toUpperCase()), true);
  assert.equal(validThreadId(""), false);
  assert.equal(validThreadId("修一下登录"), false);
  assert.equal(validThreadId("019a2c1e-7b3d-7f10-8a5c"), false);
  assert.equal(validThreadId(` ${THREAD}`), false);
  assert.equal(validThreadId(null), false);
  assert.equal(validThreadId(42), false);
});

test("queueArgs 拼官方 queue 参数，不带 --resume / --no-daemon", () => {
  assert.deepEqual(queueArgs(THREAD, "处理这条待办"), ["queue", "--thread", THREAD, "--message=处理这条待办"]);
  const args = queueArgs(THREAD, "  -开头的消息\n第二行  ");
  assert.deepEqual(args, ["queue", "--thread", THREAD, "--message=-开头的消息\n第二行"]);
  assert.equal(args.includes("--resume"), false);
  assert.equal(args.includes("--no-daemon"), false);
});

test("queueArgs 拒绝无效目标和空消息", () => {
  assert.throws(() => queueArgs("修一下登录", "hi"), /UUID/);
  assert.throws(() => queueArgs(THREAD, ""), /不能为空/);
  assert.throws(() => queueArgs(THREAD, " \n\t "), /不能为空/);
  assert.throws(() => queueArgs(THREAD, null), /必须是文本/);
  assert.throws(() => queueArgs(THREAD, "x".repeat(MAX_MESSAGE_CHARS + 1)), /太长/);
  assert.equal(queueArgs(THREAD, "x".repeat(MAX_MESSAGE_CHARS)).length, 4);
});

test("parseQueueResult 解析成功回执与常见错误", () => {
  assert.deepEqual(
    parseQueueResult({ code: 0, stdout: `Queued message q-1 for thread ${THREAD}.\n`, stderr: "" }),
    { ok: true, kind: "queued", queuedId: "q-1", threadId: THREAD, error: null },
  );
  assert.equal(parseQueueResult({ code: 1, stdout: "", stderr: "session is archived" }).kind, "archived");
  assert.equal(parseQueueResult({ code: 1, stdout: "", stderr: "queue cannot contain more than 100 submissions" }).kind, "full");
  assert.equal(parseQueueResult({ code: 1, stdout: "", stderr: "thread already has an active writer" }).kind, "busy");
  assert.equal(parseQueueResult({ code: 1, stdout: "", stderr: "thread not found" }).kind, "missing");
  assert.equal(parseQueueResult({ code: 1, stdout: "", stderr: "thread/queue/add requires experimentalApi" }).kind, "unsupported");
  assert.equal(parseQueueResult(new Error("exec timed out")).kind, "timeout");
  assert.equal(parseQueueResult(new Error("spawn codex ENOENT")).kind, "launch");
  assert.equal(parseQueueResult({ code: 2, stdout: "", stderr: "secret sk-123" }).kind, "failed");
  assert.equal(parseQueueResult({ code: 2, stdout: "", stderr: "secret sk-123" }).error.includes("sk-123"), false);
  assert.equal(parseQueueResult({ code: 0, stdout: "done?", stderr: "" }).kind, "unrecognized");
  assert.equal(parseQueueResult(null).kind, "empty");
});

test("recentThreads 只留合法会话，按最近排序并截断", () => {
  const data = {
    threads: [
      { id: OTHER, name: "  修 登录  ", cwd: "/tmp/a", updatedAt: 100 },
      { id: "not-a-uuid", name: "坏 id", cwd: "/tmp/x", updatedAt: 999 },
      null,
      { id: THREAD, name: "", cwd: null, updatedAt: 200 },
    ],
  };
  assert.deepEqual(recentThreads(data), [
    { id: THREAD, name: "未命名会话", cwd: "", updatedAt: 200 },
    { id: OTHER, name: "修 登录", cwd: "/tmp/a", updatedAt: 100 },
  ]);
  assert.equal(recentThreads(data, 1).length, 1);
  assert.equal(recentThreads({ threads: "x" }).length, 0);
  assert.equal(recentThreads(null).length, 0);

  const many = { threads: Array.from({ length: RECENT_THREADS + 5 }, (_, i) => ({
    id: `${String(i).padStart(8, "0")}-2222-3333-4444-555555555555`,
    name: `会话 ${i}`,
    cwd: "/tmp",
    updatedAt: i,
  })) };
  const picked = recentThreads(many);
  assert.equal(picked.length, RECENT_THREADS);
  assert.equal(picked[0].name, `会话 ${RECENT_THREADS + 4}`);
});

test("parseThreadsResult 处理成功、空列表、坏 JSON 与退出码", () => {
  const ok = parseThreadsResult({ code: 0, stdout: JSON.stringify({ threads: [{ id: THREAD, name: "会话", cwd: "/tmp", updatedAt: 1 }] }), stderr: "" });
  assert.equal(ok.ok, true);
  assert.equal(ok.error, null);
  assert.equal(ok.threads.length, 1);

  const empty = parseThreadsResult({ code: 0, stdout: JSON.stringify({ threads: [] }), stderr: "" });
  assert.equal(empty.ok, true);
  assert.equal(empty.threads.length, 0);
  assert.match(empty.error, /没有找到/);

  const scriptError = parseThreadsResult({ code: 0, stdout: JSON.stringify({ threads: [], error: "boom" }), stderr: "" });
  assert.match(scriptError.error, /拉取 Codex 会话失败/);

  const badJson = parseThreadsResult({ code: 0, stdout: "not json", stderr: "" });
  assert.equal(badJson.ok, false);
  assert.match(badJson.error, /不是有效 JSON/);

  const exit = parseThreadsResult({ code: 2, stdout: "", stderr: "python missing" });
  assert.equal(exit.ok, false);
  assert.match(exit.error, /退出码 2/);

  const thrown = parseThreadsResult(new Error("timeout"));
  assert.equal(thrown.ok, false);
  assert.match(thrown.error, /拉取 Codex 会话失败/);
  assert.equal(thrown.threads.length, 0);
});

test("shortThreadId 去掉横线取前 8 位", () => {
  assert.equal(shortThreadId(THREAD), "019a2c1e");
  assert.equal(shortThreadId(""), "");
  assert.equal(shortThreadId(null), "");
});
