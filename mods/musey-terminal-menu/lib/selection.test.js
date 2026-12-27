import test from "node:test";
import assert from "node:assert/strict";
import { rowText, rowsText, selectionBounds, selectionText } from "./selection.js";

const row = (text, { wide = [], wrapped = false } = {}) => ({
  cells: [...text].map((ch) => ({ text: ch, wide: wide.includes(ch) })),
  wrapped,
});

test("selectionBounds 把反向选区摆正，坏数据返回 null", () => {
  assert.deepEqual(selectionBounds({ start: { row: 3, col: 5 }, end: { row: 1, col: 2 } }), {
    start: { row: 1, col: 2 },
    end: { row: 3, col: 5 },
  });
  assert.deepEqual(selectionBounds({ start: { row: 1, col: 4 }, end: { row: 1, col: 1 } }), {
    start: { row: 1, col: 1 },
    end: { row: 1, col: 4 },
  });
  assert.equal(selectionBounds(null), null);
  assert.equal(selectionBounds({ start: { row: 0, col: 0 } }), null);
  assert.equal(selectionBounds({ start: { row: 0, col: 0 }, end: { row: "x", col: 1 } }), null);
});

test("rowText 按列切片，宽字符占两列", () => {
  assert.equal(rowText(row("hello").cells), "hello");
  assert.equal(rowText(row("hello").cells, 1, 3), "ell");
  // 宽字符「你」占第 0、1 列；选第 1 列也算选中它。
  assert.equal(rowText(row("你好a", { wide: ["你", "好"] }).cells, 1, 4), "你好a");
  assert.equal(rowText(row("你好a", { wide: ["你", "好"] }).cells, 4, 4), "a");
  assert.equal(rowText(row("ab").cells, 5, 9), "");
  assert.equal(rowText(null), "");
});

test("selectionText 单行、多行、软换行与尾部空白", () => {
  assert.equal(selectionText([row("hello world")], 0, 4), "hello");
  assert.equal(selectionText([row("hello world")], 6, 10), "world");
  assert.equal(selectionText([row("one   "), row("two")], 0, 3), "one\ntwo");
  // 软换行不插换行符，硬换行才换行。
  assert.equal(selectionText([row("abc", { wrapped: true }), row("def")], 0, 3), "abcdef");
  assert.equal(selectionText([row("abc"), row("def")], 0, 3), "abc\ndef");
  assert.equal(selectionText([], 0, 0), "");
});

test("rowsText 保留软换行、去掉空行与尾部空白", () => {
  assert.equal(rowsText([row("  "), row("log line 1"), row("line 2  "), row("   ")]), "log line 1\nline 2");
  assert.equal(rowsText([row("long ", { wrapped: true }), row("line")]), "long line");
  assert.equal(rowsText(null), "");
});
