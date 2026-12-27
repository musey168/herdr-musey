import test from "node:test";
import assert from "node:assert/strict";
import { MAX_SOURCE_CHARS, terminalMessage } from "./message.js";

test("terminalMessage 带上目录，正文去尾部空白", () => {
  assert.equal(
    terminalMessage("  Error: boom  \n  at a.ts:1  \n", "/repo"),
    "以下是终端里选中的内容（目录：/repo）：\n\nError: boom\n  at a.ts:1",
  );
  assert.equal(terminalMessage("hi"), "以下是终端里选中的内容：\n\nhi");
  assert.equal(terminalMessage("hi", null), "以下是终端里选中的内容：\n\nhi");
});

test("terminalMessage 空文本返回空串，超长截断", () => {
  assert.equal(terminalMessage(""), "");
  assert.equal(terminalMessage("   \n\t "), "");
  assert.equal(terminalMessage(null), "");
  const long = "x".repeat(MAX_SOURCE_CHARS + 50);
  const msg = terminalMessage(long);
  assert.match(msg, /…（已截断）$/);
  assert.equal(msg.includes("x".repeat(MAX_SOURCE_CHARS + 1)), false);
});
