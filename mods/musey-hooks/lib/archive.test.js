import test from "node:test";
import assert from "node:assert/strict";
import { MAX_ARCHIVED, archiveArgs, autoArchiveEnabled, pickArchives, shouldAutoArchive, validSessionId } from "./archive.js";

const ID = "01a2b8a2-38de-7ec3-9ffc-4114c7a69063";
const ID2 = "01a2b8a2-38df-78f0-904d-a73d82511513";

test("validSessionId 只认 8-4-4-4-12 的十六进制 UUID", () => {
  assert.equal(validSessionId(ID), true);
  assert.equal(validSessionId(ID.toUpperCase()), true);
  assert.equal(validSessionId("not-a-uuid"), false);
  assert.equal(validSessionId(` ${ID}`), false);
  assert.equal(validSessionId("01a2b8a2-38de-7ec3-9ffc-4114c7a6906"), false);
  assert.equal(validSessionId("01a2b8a2-38de-7ec3-9ffc-4114c7a69063x"), false);
  assert.equal(validSessionId("01a2b8a2-38de-7ec3-9ffc-4114c7a6906g"), false);
  assert.equal(validSessionId(null), false);
  assert.equal(validSessionId(123), false);
  assert.equal(validSessionId({}), false);
});

test("autoArchiveEnabled: 只在明确写 false 时关闭，坏 JSON 当默认开", () => {
  assert.equal(autoArchiveEnabled(null), true);
  assert.equal(autoArchiveEnabled(""), true);
  assert.equal(autoArchiveEnabled("{}"), true);
  assert.equal(autoArchiveEnabled('{"autoArchive": true}'), true);
  assert.equal(autoArchiveEnabled('{"autoArchive": false}'), false);
  assert.equal(autoArchiveEnabled('{"autoArchive": "false"}'), true);
  assert.equal(autoArchiveEnabled('{"autoArchive": 0}'), true);
  assert.equal(autoArchiveEnabled("{broken"), true);
  assert.equal(autoArchiveEnabled("false"), true);
  assert.equal(autoArchiveEnabled("[]"), true);
});

test("shouldAutoArchive: 只看 SessionEnd + 合法 session_id + 开关", () => {
  const end = { event: "SessionEnd", session_id: ID, payload: { reason: "other" } };
  assert.equal(shouldAutoArchive(end), true);
  assert.equal(shouldAutoArchive(end, false), false);
  assert.equal(shouldAutoArchive({ event: "Stop", session_id: ID }), false);
  assert.equal(shouldAutoArchive({ event: "SessionEnd", session_id: "s1" }), false);
  assert.equal(shouldAutoArchive({ event: "SessionEnd" }), false);
  assert.equal(shouldAutoArchive(null), false);
});

test("archiveArgs 调 codex archive <session_id>", () => {
  assert.deepEqual(archiveArgs(ID), ["archive", ID]);
});

test("pickArchives: 同一 session 只归档一次，跳过非 SessionEnd / 坏 id / 已归档", () => {
  const events = [
    { event: "SessionStart", session_id: ID2 },
    { event: "SessionEnd", session_id: ID },
    { event: "SessionEnd", session_id: ID },
    { event: "SessionEnd", session_id: "s1" },
    { event: "SessionEnd", session_id: ID2 },
  ];
  const first = pickArchives(events, true, new Set());
  assert.deepEqual(first.ids, [ID, ID2]);
  assert.equal(first.archived.has(ID), true);
  assert.equal(first.archived.has(ID2), true);

  const again = pickArchives([{ event: "SessionEnd", session_id: ID }], true, first.archived);
  assert.deepEqual(again.ids, []);

  assert.deepEqual(pickArchives(events, false, first.archived).ids, []);
  const input = new Set();
  pickArchives(events, true, input);
  assert.equal(input.size, 0);
});

test("pickArchives: 归档集合有上限，保留最近的条目", () => {
  const events = Array.from({ length: MAX_ARCHIVED + 3 }, (_, i) => ({
    event: "SessionEnd",
    session_id: `${String(i).padStart(8, "0")}-0000-7000-8000-000000000000`,
  }));
  const { ids, archived } = pickArchives(events, true, new Set());
  assert.equal(ids.length, MAX_ARCHIVED + 3);
  assert.equal(archived.size, MAX_ARCHIVED);
  assert.equal(archived.has(events[0].session_id), false);
  assert.equal(archived.has(events.at(-1).session_id), true);
});
