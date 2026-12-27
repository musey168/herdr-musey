import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanMd, parseTodoMd, setDone, suggestions } from "./todomd.js";

test("parseTodoMd 有 checkbox 时只取未勾的", () => {
  const text = [
    "# TODO",
    "- [ ] 修登录",
    "- [x] 已做完",
    "- [ ] **加测试** 和 [文档](https://x)",
    "* [ ] 修登录",
    "普通文字",
    "- 没有 checkbox 的项",
  ].join("\n");
  assert.deepEqual(parseTodoMd(text), ["修登录", "加测试 和 文档"]);
});

test("parseTodoMd 没有 checkbox 时每条 bullet 都算", () => {
  const text = ["- 第一件事", "1. 第二件事", "- ~~划掉的~~"].join("\n");
  assert.deepEqual(parseTodoMd(text), ["第一件事", "第二件事"]);
  assert.deepEqual(parseTodoMd(""), []);
});

test("suggestions 去掉待办里已有的（忽略粗体/大小写）", () => {
  const store = { tasks: [{ title: "**修登录**" }, { title: "Add Tests" }] };
  assert.deepEqual(suggestions(store, ["修登录", "add tests", "新的一件"]), ["新的一件"]);
  assert.deepEqual(suggestions(null, ["a"]), ["a"]);
});

test("setDone 勾上 / 取消匹配的那一行，其余行不动", () => {
  const text = ["# TODO", "- [ ] 修登录", "- [ ] 加测试", ""].join("\n");
  const ticked = setDone(text, "**修登录**", true);
  assert.equal(ticked, ["# TODO", "- [x] 修登录", "- [ ] 加测试", ""].join("\n"));
  assert.equal(setDone(ticked, "修登录", false), text);
  assert.equal(setDone(text, "修登录", true), ticked);
  assert.equal(setDone(text, "不存在的", true), null);
  assert.equal(setDone("- 没有 checkbox", "没有 checkbox", true), null);
  assert.equal(cleanMd("`a` **b** [c](url)"), "a b c");
});

test("TODO.md 的「加入待办」把 addTask 的 store 交给 mutate", () => {
  const code = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  // addTask 返回 { store, task }，mutate 只接 store；漏掉 .store 会把 tasks.json 写成 {store, task}。
  assert.equal((code.match(/this\.mutate\(\(s\) => addTask\(s, text, Date\.now\(\)\)\.store\)/g) ?? []).length, 2);
  assert.equal(/this\.mutate\(\(s\) => addTask\(s, text, Date\.now\(\)\)\)/.test(code), false);
});
