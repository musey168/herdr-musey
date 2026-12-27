import test from "node:test";
import assert from "node:assert/strict";
import { failureMessage, normalizeLinkPath, openerFor } from "./open.js";

test("normalizeLinkPath：绝对路径原样，相对路径拼 cwd，~ 展开", () => {
  assert.equal(normalizeLinkPath("/a/b.ts", "/x"), "/a/b.ts");
  assert.equal(normalizeLinkPath("C:\\repo\\a.ts", "/x"), "C:\\repo\\a.ts");
  assert.equal(normalizeLinkPath("src/a.ts:12", "/repo", "/home/u"), "/repo/src/a.ts:12");
  assert.equal(normalizeLinkPath("./a.ts", "/repo/"), "/repo/a.ts");
  assert.equal(normalizeLinkPath("~/a.ts", "/repo", "/home/u/"), "/home/u/a.ts");
  assert.equal(normalizeLinkPath("~", null, "/home/u"), "/home/u");
  // 相对路径又没有可用 cwd：不认识，交给 Herdr 默认。
  assert.equal(normalizeLinkPath("a.ts", null), null);
  assert.equal(normalizeLinkPath("~/a.ts", "/repo", null), null);
  assert.equal(normalizeLinkPath(null, "/repo"), null);
  assert.equal(normalizeLinkPath("   ", "/repo"), null);
});

test("openerFor 按平台给打开命令", () => {
  assert.deepEqual(openerFor("macos"), { command: "open", args: [] });
  assert.deepEqual(openerFor(null), { command: "open", args: [] });
  assert.deepEqual(openerFor("linux"), { command: "xdg-open", args: [] });
  assert.deepEqual(openerFor("windows"), { command: "cmd", args: ["/c", "start", ""] });
  assert.equal(openerFor("plan9"), null);
});

test("failureMessage 只取第一行，不吐整段 stderr", () => {
  const r = { code: 1, stdout: "", stderr: "\n  The file /x does not exist.  \nsecond line\n" };
  assert.equal(failureMessage(r, "/x"), "The file /x does not exist.");
  assert.equal(failureMessage(new Error("spawn open ENOENT")), "spawn open ENOENT");
  assert.equal(failureMessage({ code: 1, stdout: "", stderr: "" }, "/x"), "打不开 /x");
});
