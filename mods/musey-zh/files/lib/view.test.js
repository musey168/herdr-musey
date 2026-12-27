import test from "node:test";
import assert from "node:assert/strict";
import { languageFor, preview, MAX_EDIT_CHARS } from "./view.js";

test("languageFor 按扩展名映射，未知扩展名原样返回", () => {
  assert.equal(languageFor("a/b/foo.tsx"), "js");
  assert.equal(languageFor("config.toml"), "yaml");
  assert.equal(languageFor("Makefile"), "txt");
  assert.equal(languageFor("README.md"), "md");
  assert.equal(languageFor(""), "txt");
});

test("preview 小文件可编辑，大文件截断并只读", () => {
  assert.deepEqual(preview("hello"), { value: "hello", truncated: false, editable: true });
  const big = preview("x".repeat(MAX_EDIT_CHARS + 1));
  assert.equal(big.truncated, true);
  assert.equal(big.editable, false);
  assert.ok(big.value.endsWith("（文件已截断）"));
});
