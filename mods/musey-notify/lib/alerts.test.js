import test from "node:test";
import assert from "node:assert/strict";
import { QUESTION_MAX, isNeedsYou, questionOf } from "./alerts.js";

test("isNeedsYou 只认需要你那种标题", () => {
  assert.equal(isNeedsYou("Codex needs you"), true);
  assert.equal(isNeedsYou("Needs You"), true);
  assert.equal(isNeedsYou("Codex finished"), false);
  assert.equal(isNeedsYou(""), false);
});

test("questionOf 取屏幕最下面以 ? 结尾的一行，并去掉框线/ANSI", () => {
  const screen = [
    "› 改一下登录",
    "⏺ Bash(npm test)",
    "│ Do you want to make this edit? │",
    "  Yes",
  ].join("\n");
  assert.equal(questionOf(screen), "Do you want to make this edit?");
  assert.equal(questionOf("\x1b[32mAllow shell command?\x1b[0m"), "Allow shell command?");
  assert.equal(questionOf("nothing here"), null);
  assert.equal(questionOf(""), null);
});

test("questionOf 截断超长的问题", () => {
  const long = `Do ${"x ".repeat(200)}?`;
  const got = questionOf(long);
  assert.ok(got.length <= QUESTION_MAX);
  assert.ok(got.endsWith("…"));
});
