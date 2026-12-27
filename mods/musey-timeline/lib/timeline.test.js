import test from "node:test";
import assert from "node:assert/strict";
import { buildTimeline, count, filesFromPatch, filesOfTool, took } from "./timeline.js";

const ev = (event, ts, payload, session_id = "s1") => ({ event, ts, session_id, payload });

test("buildTimeline 按 prompt 整理用时 / token / 文件 / 命令 / 回复", () => {
  const events = [
    ev("UserPromptSubmit", 1000, { prompt: "修登录" }),
    ev("PreToolUse", 1500, { tool_name: "Bash", tool_input: { command: "npm test" } }),
    ev("PostModelRequest", 2000, { request_id: "r1", attempt_number: 1, token_usage: { output_tokens: 100, input_tokens: 500, cached_input_tokens: 200 } }),
    ev("PostModelRequest", 2100, { request_id: "r1", attempt_number: 1, token_usage: { output_tokens: 100 } }),
    ev("PreToolUse", 2500, { tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Update File: /a/b.js\n@@\n*** End Patch" } }),
    ev("Stop", 5000, { last_assistant_message: "改完了。", stop_hook_active: false }),
    ev("UserPromptSubmit", 6000, { prompt: "加测试" }),
    ev("Interrupt", 7000, {}),
    ev("UserPromptSubmit", 8000, { prompt: "别的会话", }, "s2"),
  ];
  const { prompts, context } = buildTimeline(events, "s1");
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0].prompt, "加测试");
  assert.equal(prompts[0].working, false);
  assert.equal(prompts[0].interrupted, true);
  assert.equal(prompts[1].prompt, "修登录");
  assert.equal(prompts[1].tokens, 100);
  assert.equal(prompts[1].cmds, 1);
  assert.deepEqual(prompts[1].edits, ["/a/b.js"]);
  assert.equal(prompts[1].tools, 2);
  assert.equal(prompts[1].reply, "改完了。");
  assert.equal(prompts[1].done, 5000);
  assert.equal(context, 700);
});

test("buildTimeline 进行中的 prompt working=true，没有事件返回空", () => {
  const { prompts } = buildTimeline([ev("UserPromptSubmit", 1000, { prompt: "干活" })], "s1");
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].working, true);
  assert.equal(prompts[0].done, null);
  assert.deepEqual(buildTimeline(null, "s1"), { prompts: [], context: 0 });
  assert.deepEqual(buildTimeline([], "s1"), { prompts: [], context: 0 });
});

test("filesFromPatch / filesOfTool 提取文件", () => {
  const patch = "*** Begin Patch\n*** Add File: /x/new.js\n+a\n*** Update File: /x/old.js\n@@\n*** End Patch";
  assert.deepEqual(filesFromPatch(patch), ["/x/new.js", "/x/old.js"]);
  assert.deepEqual(filesOfTool({ file_path: "/a" }), ["/a"]);
  assert.deepEqual(filesOfTool({ path: "/b" }), ["/b"]);
  assert.deepEqual(filesOfTool({ command: patch }), ["/x/new.js", "/x/old.js"]);
  assert.deepEqual(filesOfTool({ command: "npm test" }), []);
  assert.deepEqual(filesOfTool(null), []);
});

test("took / count 的中文格式", () => {
  assert.equal(took(45_000), "45s");
  assert.equal(took(312_000), "5m 12s");
  assert.equal(took(3_780_000), "1h 3m");
  assert.equal(count(840), "840");
  assert.equal(count(4_300), "4.3k");
  assert.equal(count(12_300), "12k");
  assert.equal(count(1_200_000), "1.2M");
});
