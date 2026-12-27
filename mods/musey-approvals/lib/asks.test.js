import test from "node:test";
import assert from "node:assert/strict";
import { ASK_MAX_AGE_MS, asksFromSessions, clipAsk, isQuestion } from "./asks.js";

const now = 1_800_000_000_000;
const session = (patch) => ({
  session_id: "s1",
  terminal: "t1",
  cwd: "/tmp/x",
  last_event: "Stop",
  last_message: "要我现在改吗？",
  updated_at: now - 60_000,
  ...patch,
});

test("isQuestion 认全角/半角问号结尾，只看最后一行", () => {
  assert.equal(isQuestion("要不要我改？"), true);
  assert.equal(isQuestion("要我现在改吗?"), true);
  assert.equal(isQuestion("改好了。\n还要加测试吗？"), true);
  assert.equal(isQuestion("改好了。"), false);
  assert.equal(isQuestion(""), false);
  assert.equal(isQuestion("问号在中间？\n最后一行没有"), false);
});

test("asksFromSessions 只挑 Stop 且以提问结尾的会话", () => {
  const list = asksFromSessions(
    [
      session(),
      session({ session_id: "s2", last_event: "UserPromptSubmit" }),
      session({ session_id: "s3", last_event: "Stop", last_message: "都改完了。" }),
      session({ session_id: "s4", last_event: "Stop", ended_at: now }),
      session({ session_id: "s5", last_event: "Stop", updated_at: now - ASK_MAX_AGE_MS - 1 }),
      session({ session_id: "s6", last_event: "Stop", updated_at: now - 10_000, last_message: "要吗?" }),
    ],
    now,
  );
  assert.deepEqual(list.map((a) => a.id), ["s6", "s1"]);
  assert.equal(list[0].terminal, "t1");
  assert.equal(list[0].text, "要吗?");
  assert.deepEqual(asksFromSessions(null, now), []);
});

test("clipAsk 截断超长正文", () => {
  assert.equal(clipAsk("短"), "短");
  const long = "x".repeat(1000);
  assert.equal(clipAsk(long).length, 400);
  assert.ok(clipAsk(long).endsWith("…"));
});
