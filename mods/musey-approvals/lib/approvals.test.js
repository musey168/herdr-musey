import test from "node:test";
import assert from "node:assert/strict";
import {
  BEHAVIOR_LABEL,
  DECISION_DENY_MESSAGE,
  MAX_HISTORY,
  ageLabel,
  clip,
  clockLabel,
  decisionPayload,
  isExpired,
  isYoloMode,
  listPending,
  normalizePending,
  parseHistory,
  shortId,
  toolDetail,
} from "./approvals.js";

const base = {
  id: "abc-123",
  ts: 1_000,
  expires_at: 121_000,
  session_id: "11111111-2222-3333-4444-555555555555",
  cwd: "/tmp/project",
  terminal: "t7",
  tool_name: "shell",
  tool_input: { command: "rm -rf build" },
};

test("normalizePending 校验坏数据", () => {
  assert.equal(normalizePending(null), null);
  assert.equal(normalizePending([]), null);
  assert.equal(normalizePending({}), null);
  assert.equal(normalizePending({ id: "  " }), null);
  const p = normalizePending({ ...base, extra: 1 });
  assert.equal(p.id, "abc-123");
  assert.equal(p.terminal, "t7");
  assert.equal(p.toolName, "shell");
  assert.equal(normalizePending({ id: "x" }).toolName, "tool");
  assert.equal(normalizePending({ id: "x" }).expiresAt, 0);
});

test("toolDetail 挑出命令/路径，长文本截断", () => {
  assert.equal(toolDetail({ command: "rm -rf build" }), "rm -rf build");
  assert.equal(toolDetail({ file_path: "/tmp/a.txt" }), "/tmp/a.txt");
  assert.equal(toolDetail("raw"), "raw");
  assert.equal(toolDetail(null), "");
  assert.equal(toolDetail({ other: 1 }), '{"other":1}');
  assert.equal(toolDetail({ command: "x".repeat(400) }).length, 301);
  assert.equal(clip("a\n b  c"), "a b c");
});

test("listPending 过滤过期/坏数据，按时间升序", () => {
  const now = 50_000;
  const list = listPending(
    [
      { ...base, id: "b", ts: 2_000 },
      { ...base, id: "a", ts: 1_000 },
      { ...base, id: "old", ts: 10, expires_at: 30_000 },
      null,
      { id: "" },
    ],
    now,
  );
  assert.deepEqual(list.map((p) => p.id), ["a", "b"]);
  assert.equal(isExpired(normalizePending({ ...base, expires_at: now }), now), true);
  assert.equal(isExpired(normalizePending({ ...base, expires_at: 0 }), now), false);
});

test("decisionPayload 只接受 allow / deny", () => {
  assert.deepEqual(decisionPayload("allow"), { behavior: "allow" });
  assert.deepEqual(decisionPayload("deny", DECISION_DENY_MESSAGE), {
    behavior: "deny",
    message: DECISION_DENY_MESSAGE,
  });
  assert.deepEqual(decisionPayload("deny", "  "), { behavior: "deny" });
  assert.throws(() => decisionPayload("maybe"));
});

test("parseHistory 读最近几条，坏行跳过，倒序", () => {
  const lines = [
    JSON.stringify({ id: "1", ts: 100, decided_at: 200, tool_name: "shell", behavior: "allow", terminal: "t7" }),
    "not json",
    JSON.stringify({ id: "2", ts: 300, decided_at: 400, tool_name: "apply_patch", behavior: "timeout" }),
    JSON.stringify({ id: "3", behavior: "weird" }),
  ];
  const history = parseHistory(lines.join("\n"));
  assert.equal(history.length, 2);
  assert.equal(history[0].id, "2");
  assert.equal(history[1].id, "1");
  assert.equal(history[0].behavior, "timeout");
  assert.equal(parseHistory("").length, 0);
  assert.equal(parseHistory(Array(20).fill(lines[0]).join("\n")).length, MAX_HISTORY);
  assert.equal(BEHAVIOR_LABEL.allow, "已允许");
  assert.equal(BEHAVIOR_LABEL.deny, "已拒绝");
});

test("isYoloMode 看 hooks.sessions 的 permission_mode", () => {
  assert.equal(isYoloMode([{ permission_mode: "bypassPermissions" }]), true);
  assert.equal(isYoloMode([{ permission_mode: "default" }, {}]), false);
  assert.equal(isYoloMode(null), false);
  assert.equal(isYoloMode([]), false);
});

test("辅助格式化", () => {
  assert.equal(shortId("11111111-2222-3333"), "11111111");
  assert.equal(ageLabel(0), "");
  assert.equal(ageLabel(1_000, 11_000), "10 秒前");
  assert.equal(ageLabel(1_000, 121_000), "2 分钟前");
  assert.equal(clockLabel(0), "");
  assert.match(clockLabel(1_000), /^\d{2}:\d{2}$/);
});
