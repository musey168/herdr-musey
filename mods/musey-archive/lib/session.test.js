import test from "node:test";
import assert from "node:assert/strict";
import { isUuid, sessionIdForTerminal } from "./session.js";

const A = "11111111-2222-3333-4444-555555555555";
const B = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

test("只认合法 UUID，挡掉拿终端名兜底的 session_id", () => {
  assert.equal(isUuid(A), true);
  assert.equal(isUuid(` ${A.toUpperCase()} `), true);
  assert.equal(isUuid("t7"), false);
  assert.equal(isUuid("11111111-2222-3333-4444-55555555555"), false);
  assert.equal(isUuid(null), false);
});

test("按 terminal 找最近更新的 session id", () => {
  const sessions = [
    { session_id: A, terminal: "t7", updated_at: 100, started_at: 90, ended_at: 100 },
    { session_id: B, terminal: "t7", updated_at: 200, started_at: 190 },
    { session_id: "22222222-3333-4444-5555-666666666666", terminal: "t8", updated_at: 300 },
  ];
  assert.equal(sessionIdForTerminal(sessions, "t7"), B);
  assert.equal(sessionIdForTerminal(sessions, "vps/t7"), B);
  assert.equal(sessionIdForTerminal(sessions, "t8"), "22222222-3333-4444-5555-666666666666");
  assert.equal(sessionIdForTerminal(sessions, "t9"), null);
});

test("坏数据和无 terminal 的记录直接跳过", () => {
  const sessions = [
    null,
    { session_id: "t7", terminal: "t7", updated_at: 999 },
    { session_id: A, terminal: "t7", updated_at: "bad", started_at: 5 },
    { session_id: B, updated_at: 999 },
  ];
  assert.equal(sessionIdForTerminal(sessions, "t7"), A.toLowerCase());
  assert.equal(sessionIdForTerminal(sessions, ""), null);
  assert.equal(sessionIdForTerminal(null, "t7"), null);
  assert.equal(sessionIdForTerminal({}, "t7"), null);
  assert.equal(sessionIdForTerminal([{ session_id: A, terminal: "t1" }], undefined), null);
});
