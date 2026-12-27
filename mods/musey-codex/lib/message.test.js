import test from "node:test";
import assert from "node:assert/strict";
import { MAX_MESSAGE_CHARS, parseQueueResult, queueArgs, targetPlan, validThreadId } from "./message.js";

const THREAD = "019a2c1e-7b3d-7f10-8a5c-2d1e9f0a3b4c";

test("validThreadId 只接受标准 UUID", () => {
  assert.equal(validThreadId(THREAD), true);
  assert.equal(validThreadId(THREAD.toUpperCase()), true);
  assert.equal(validThreadId("00000000-0000-0000-0000-000000000000"), true);
  assert.equal(validThreadId(""), false);
  assert.equal(validThreadId("修一下登录"), false);
  assert.equal(validThreadId("019a2c1e-7b3d-7f10-8a5c"), false);
  assert.equal(validThreadId(` ${THREAD}`), false);
  assert.equal(validThreadId(`${THREAD}0`), false);
  assert.equal(validThreadId(null), false);
  assert.equal(validThreadId(42), false);
});

test("queueArgs 拼官方 queue 参数，不带 --resume / --no-daemon", () => {
  assert.deepEqual(queueArgs(THREAD, "帮我看下测试"), ["queue", "--thread", THREAD, "--message=帮我看下测试"]);
  const args = queueArgs(THREAD, "  -开头的消息\n第二行  ");
  assert.deepEqual(args, ["queue", "--thread", THREAD, "--message=-开头的消息\n第二行"]);
  assert.equal(args.includes("--resume"), false);
  assert.equal(args.includes("--no-daemon"), false);
  assert.equal(args.some((arg) => arg === "--resume" || arg === "--no-daemon"), false);
});

test("queueArgs 拒绝无效目标和空消息", () => {
  assert.throws(() => queueArgs("修一下登录", "hi"), /UUID/);
  assert.throws(() => queueArgs(THREAD, ""), /不能为空/);
  assert.throws(() => queueArgs(THREAD, " \n\t "), /不能为空/);
  assert.throws(() => queueArgs(THREAD, null), /必须是文本/);
  assert.throws(() => queueArgs(THREAD, "x".repeat(MAX_MESSAGE_CHARS + 1)), /太长/);
  assert.equal(queueArgs(THREAD, "x".repeat(MAX_MESSAGE_CHARS)).length, 4);
});

test("parseQueueResult 解析成功回执", () => {
  const result = parseQueueResult({
    code: 0,
    stdout: `Queued message queued-submission-id for thread ${THREAD}.\n`,
    stderr: "",
  });
  assert.deepEqual(result, { ok: true, kind: "queued", queuedId: "queued-submission-id", threadId: THREAD, error: null });
});

test("parseQueueResult 分类常见错误", () => {
  const archived = parseQueueResult({
    code: 1,
    stdout: "",
    stderr: `Error: session ${THREAD} is archived. Run \`codex unarchive ${THREAD}\` to unarchive it first.\n`,
  });
  assert.equal(archived.ok, false);
  assert.equal(archived.kind, "archived");
  assert.match(archived.error, /恢复/);

  const full = parseQueueResult({ code: 1, stdout: "", stderr: "queue cannot contain more than 100 submissions" });
  assert.equal(full.kind, "full");
  assert.match(full.error, /已满/);

  const unsupported = parseQueueResult({ code: 1, stdout: "", stderr: "the local app-server daemon does not support thread/queue/add; update or restart the local app-server daemon" });
  assert.equal(unsupported.kind, "unsupported");
  assert.match(unsupported.error, /不支持/);

  const experimental = parseQueueResult({ code: 1, stdout: "", stderr: "thread/queue/add requires experimentalApi capability" });
  assert.equal(experimental.kind, "unsupported");

  const busy = parseQueueResult({ code: 1, stdout: "", stderr: "thread already has an active writer" });
  assert.equal(busy.kind, "busy");

  const refused = parseQueueResult({ code: 1, stdout: "", stderr: "direct app-server input is not allowed for multi-agent v2 sub-agents" });
  assert.equal(refused.kind, "refused");
  assert.match(refused.error, /不接受发话/);

  const daemon = parseQueueResult({
    code: 1,
    stdout: "",
    stderr: "cannot queue through an embedded app server while a local app-server daemon is running; remove configuration overrides or use --remote",
  });
  assert.equal(daemon.kind, "daemon");
});

test("parseQueueResult 处理超时、启动失败、未知输出与未知退出码", () => {
  const timeout = parseQueueResult(new Error("timed out waiting for exec"));
  assert.equal(timeout.ok, false);
  assert.equal(timeout.kind, "timeout");
  assert.match(timeout.error, /可能已经入队/);

  const launch = parseQueueResult(new Error("spawn codex ENOENT"));
  assert.equal(launch.kind, "launch");
  assert.match(launch.error, /无法执行 codex/);

  const unrecognized = parseQueueResult({ code: 0, stdout: "done?", stderr: "" });
  assert.equal(unrecognized.ok, false);
  assert.equal(unrecognized.kind, "unrecognized");

  const failed = parseQueueResult({ code: 2, stdout: "", stderr: "secret sk-123 should not leak" });
  assert.equal(failed.ok, false);
  assert.equal(failed.kind, "failed");
  assert.match(failed.error, /退出码 2/);
  assert.equal(failed.error.includes("sk-123"), false);

  assert.equal(parseQueueResult(null).kind, "empty");
});

test("targetPlan 按目标状态给出提示与按钮", () => {
  const open = { terminal: "t1", state: null };
  assert.equal(targetPlan({ id: THREAD, open: null }, null, false).hint, "未打开：只排队，打开会话后执行");
  assert.deepEqual(targetPlan({ id: THREAD, open: null }, null, false), {
    allowed: true,
    canOpen: true,
    hint: "未打开：只排队，打开会话后执行",
  });

  const working = targetPlan({ id: THREAD, open }, "working", false);
  assert.equal(working.allowed, true);
  assert.equal(working.canOpen, false);
  assert.match(working.hint, /当前 turn 结束后执行/);

  const idle = targetPlan({ id: THREAD, open }, "idle", false);
  assert.equal(idle.allowed, true);
  assert.equal(idle.canOpen, false);
  assert.match(idle.hint, /新 turn/);

  const blocked = targetPlan({ id: THREAD, open }, "blocked", false);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.canOpen, false);
  assert.match(blocked.hint, /确认/);

  const archived = targetPlan({ id: THREAD, open: null }, null, true);
  assert.equal(archived.allowed, false);
  assert.match(archived.hint, /恢复归档/);

  const noUuid = targetPlan({ id: "短id", open: null }, null, false);
  assert.equal(noUuid.allowed, false);
});
