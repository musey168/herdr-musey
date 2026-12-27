import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_EXEC_TIMEOUT, MAX_EXEC_TIMEOUT, MAX_MESSAGE_CHARS,
  execArgs, execTimeout, parseExecEvents, parseThreadsResult, queueArgs, recentThreads, shortThreadId, stderrSummary, textSummary, validThreadId,
} from "./codex.js";

const THREAD = "019a2c1e-7b3d-7f10-8a5c-2d1e9f0a3b4c";
const jsonl = (events) => events.map((event) => JSON.stringify(event)).join("\n") + "\n";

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

test("shortThreadId 取前 8 位", () => {
  assert.equal(shortThreadId(THREAD), "019a2c1e");
  assert.equal(shortThreadId(null), "");
});

test("queueArgs 拼官方 queue 参数，不带 --resume / --no-daemon", () => {
  assert.deepEqual(queueArgs(THREAD, "帮我看下测试"), ["queue", "--thread", THREAD, "--message=帮我看下测试"]);
  const args = queueArgs(THREAD, "  -开头的消息\n第二行  ");
  assert.deepEqual(args, ["queue", "--thread", THREAD, "--message=-开头的消息\n第二行"]);
  assert.equal(args.some((arg) => arg === "--resume" || arg === "--no-daemon"), false);
  assert.equal(queueArgs(THREAD, "x".repeat(MAX_MESSAGE_CHARS)).length, 4);
});

test("queueArgs 拒绝无效目标和空消息", () => {
  assert.throws(() => queueArgs("修一下登录", "hi"), /UUID/);
  assert.throws(() => queueArgs(THREAD, ""), /empty/);
  assert.throws(() => queueArgs(THREAD, " \n\t "), /empty/);
  assert.throws(() => queueArgs(THREAD, null), /text/);
  assert.throws(() => queueArgs(THREAD, "x".repeat(MAX_MESSAGE_CHARS + 1)), /too long/);
});

test("execArgs 拼 codex exec 参数：JSONL、跳过 git 校验、-C、-- 分隔 prompt", () => {
  assert.deepEqual(execArgs("总结一下", { cwd: "/tmp/repo" }), [
    "exec", "--json", "--skip-git-repo-check", "-C", "/tmp/repo", "--", "总结一下",
  ]);
  assert.deepEqual(execArgs("  hi  "), ["exec", "--json", "--skip-git-repo-check", "--", "hi"]);
  assert.deepEqual(execArgs("--not-an-option"), ["exec", "--json", "--skip-git-repo-check", "--", "--not-an-option"]);
});

test("execArgs 拒绝空 prompt 和非字符串 cwd", () => {
  assert.throws(() => execArgs(""), /prompt/);
  assert.throws(() => execArgs("   "), /prompt/);
  assert.throws(() => execArgs(null), /prompt/);
  assert.throws(() => execArgs("hi", { cwd: "" }), /cwd/);
  assert.throws(() => execArgs("hi", { cwd: 3 }), /cwd/);
});

test("execTimeout 默认 120 秒、可传、封顶 600000", () => {
  assert.equal(execTimeout(), DEFAULT_EXEC_TIMEOUT);
  assert.equal(execTimeout(undefined), 120_000);
  assert.equal(execTimeout(5000), 5000);
  assert.equal(execTimeout(MAX_EXEC_TIMEOUT), MAX_EXEC_TIMEOUT);
  assert.equal(execTimeout(MAX_EXEC_TIMEOUT + 1), MAX_EXEC_TIMEOUT);
  assert.equal(execTimeout(1_000_000), 600_000);
  for (const bad of [0, -1, NaN, Infinity, "5000", {}]) assert.throws(() => execTimeout(bad), /timeout/);
});

test("parseExecEvents 取最终 agent_message 与 token 用量", () => {
  const stdout = jsonl([
    { type: "thread.started", thread_id: THREAD },
    { type: "turn.started" },
    { type: "item.completed", item: { id: "item_0", type: "reasoning", text: "thinking" } },
    { type: "item.completed", item: { id: "item_1", type: "agent_message", text: "搞定了。" } },
    { type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 20, reasoning_output_tokens: 5 } },
  ]);
  assert.deepEqual(parseExecEvents(stdout), {
    text: "搞定了。",
    tokens: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 20, reasoning_output_tokens: 5 },
    error: null,
  });
});

test("parseExecEvents 多条 agent_message 取最后一条，final_answer 优先", () => {
  const several = jsonl([
    { type: "item.completed", item: { id: "a", type: "agent_message", text: "先说一句" } },
    { type: "item.completed", item: { id: "b", type: "agent_message", text: "最后结论" } },
  ]);
  assert.equal(parseExecEvents(several).text, "最后结论");
  const phased = jsonl([
    { type: "item.completed", item: { id: "a", type: "agent_message", phase: "final_answer", text: "最终答案" } },
    { type: "item.completed", item: { id: "b", type: "agent_message", phase: "commentary", text: "补充" } },
  ]);
  assert.equal(parseExecEvents(phased).text, "最终答案");
});

test("parseExecEvents 忽略坏行、非 JSON 行和空文本，没有事件时给空结果", () => {
  const stdout = [
    "not json",
    '{"type":"item.completed","item":{"type":"agent_message","text":"正常"}}',
    '{"type":"item.completed","item":',
    "",
    "null",
    "42",
    '{"type":"item.completed","item":{"type":"agent_message","text":"   "}}',
  ].join("\n");
  assert.deepEqual(parseExecEvents(stdout), { text: "正常", tokens: null, error: null });
  assert.deepEqual(parseExecEvents(""), { text: "", tokens: null, error: null });
  assert.deepEqual(parseExecEvents(null), { text: "", tokens: null, error: null });
});

test("parseExecEvents 收 turn.failed / error 事件里的错误信息，过滤非数字 usage", () => {
  const failed = jsonl([
    { type: "turn.failed", error: { message: "model overloaded", codex_error_info: "other" } },
  ]);
  assert.deepEqual(parseExecEvents(failed), { text: "", tokens: null, error: "model overloaded" });
  const top = jsonl([{ type: "error", message: "stream error" }]);
  assert.equal(parseExecEvents(top).error, "stream error");
  const itemError = jsonl([{ type: "item.completed", item: { type: "error", message: "bad item" } }]);
  assert.equal(parseExecEvents(itemError).error, "bad item");
  const usage = jsonl([
    { type: "turn.completed", usage: { input_tokens: "12", output_tokens: "oops", extra: 9 } },
  ]);
  assert.deepEqual(parseExecEvents(usage).tokens, { input_tokens: 12 });
  const noUsage = jsonl([{ type: "turn.completed", usage: {} }]);
  assert.equal(parseExecEvents(noUsage).tokens, null);
});

test("textSummary / stderrSummary 压成一行并截断", () => {
  assert.equal(textSummary("  第一行\n  第二行\t "), "第一行 第二行");
  assert.equal(textSummary("x".repeat(200)).length, 200);
  assert.equal(textSummary("x".repeat(201)), `${"x".repeat(200)}…`);
  assert.equal(stderrSummary("  Error: \n boom  ", "out"), "Error: boom");
  assert.equal(stderrSummary("", "  only stdout\n"), "only stdout");
  assert.equal(stderrSummary("y".repeat(301)), `${"y".repeat(300)}…`);
  assert.equal(stderrSummary("", ""), "");
});

test("recentThreads 只留有 UUID 的会话，按最近更新排序并清理名称", () => {
  const data = {
    threads: [
      { id: THREAD, name: "  旧的\n会话  ", cwd: " /tmp/a ", updatedAt: 10 },
      { id: "not-a-uuid", name: "坏", cwd: "", updatedAt: 99 },
      { id: "019a2c1e-7b3d-7f10-8a5c-2d1e9f0a3b4d", name: "", updatedAt: 20 },
      null,
    ],
  };
  assert.deepEqual(recentThreads(data), [
    { id: "019a2c1e-7b3d-7f10-8a5c-2d1e9f0a3b4d", name: "", cwd: "", updatedAt: 20 },
    { id: THREAD, name: "旧的 会话", cwd: "/tmp/a", updatedAt: 10 },
  ]);
  assert.equal(recentThreads(data, 1).length, 1);
  assert.deepEqual(recentThreads(null), []);
});

test("parseThreadsResult 解析脚本的 JSON，并区分读不到和没有会话", () => {
  const ok = parseThreadsResult({ code: 0, stdout: JSON.stringify({ threads: [{ id: THREAD, name: "会话", updatedAt: 5 }] }) });
  assert.equal(ok.error, null);
  assert.equal(ok.threads[0].name, "会话");
  assert.deepEqual(parseThreadsResult({ code: 0, stdout: JSON.stringify({ threads: [] }) }), { threads: [], error: "no Codex sessions found" });
  assert.deepEqual(parseThreadsResult({ code: 0, stdout: JSON.stringify({ threads: [], error: "x" }) }), { threads: [], error: "couldn't read Codex sessions" });
  assert.equal(parseThreadsResult({ code: 1, stdout: "" }).error, "couldn't read Codex sessions");
  assert.equal(parseThreadsResult({ code: 0, stdout: "not json" }).error, "couldn't read Codex sessions");
  assert.equal(parseThreadsResult(new Error("boom")).error, "couldn't read Codex sessions");
});
