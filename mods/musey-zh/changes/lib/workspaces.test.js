import test from "node:test";
import assert from "node:assert/strict";
import { parseWorktreeList, worktreeLabel, shortPath, parseStatusEntries, statusLetter, parseNumstat } from "./workspaces.js";

test("parseWorktreeList 解析主仓库和多个 worktree", () => {
  const text = [
    "worktree /Users/csb/Desktop/musey-workbench",
    "HEAD 9d3d8c3aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "branch refs/heads/main",
    "",
    "worktree /Users/csb/.worktrees/musey-workbench/codex-fix-asks-state",
    "HEAD 79e84f2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "branch refs/heads/codex/fix-asks-state",
    "",
    "worktree /tmp/detached",
    "HEAD abcdef0",
    "detached",
    "",
  ].join("\n");
  assert.deepEqual(parseWorktreeList(text), [
    { path: "/Users/csb/Desktop/musey-workbench", head: "9d3d8c3aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", branch: "main", detached: false, bare: false },
    { path: "/Users/csb/.worktrees/musey-workbench/codex-fix-asks-state", head: "79e84f2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", branch: "codex/fix-asks-state", detached: false, bare: false },
    { path: "/tmp/detached", head: "abcdef0", branch: "", detached: true, bare: false },
  ]);
  assert.deepEqual(parseWorktreeList(""), []);
});

test("worktreeLabel / shortPath", () => {
  assert.equal(worktreeLabel({ path: "/a/b/repo", branch: "codex/foo" }), "codex/foo");
  assert.equal(worktreeLabel({ path: "/a/b/repo/" }), "repo");
  assert.equal(shortPath("/Users/csb/Desktop/musey-workbench", "/Users/csb"), "~/Desktop/musey-workbench");
  assert.equal(shortPath("/Users/csb", "/Users/csb"), "~");
  assert.equal(shortPath("/tmp/x", "/Users/csb"), "/tmp/x");
});

test("parseStatusEntries 解析 NUL 分隔的 git status", () => {
  assert.deepEqual(parseStatusEntries(" M mods/a.js\0?? new.txt\0A  added.js\0"), [
    { code: " M", path: "mods/a.js", fresh: false },
    { code: "??", path: "new.txt", fresh: true },
    { code: "A ", path: "added.js", fresh: false },
  ]);
  assert.equal(statusLetter("??"), "A");
  assert.equal(statusLetter("A "), "A");
  assert.equal(statusLetter(" D"), "D");
  assert.equal(statusLetter("UU"), "U");
  assert.equal(statusLetter(" M"), "M");
});

test("parseNumstat 合并 cached/worktree 两次统计，保留二进制标记", () => {
  assert.deepEqual(parseNumstat("10\t2\tfoo.js\0-\t-\timg.png\0" + "3\t0\tfoo.js\0"), {
    "foo.js": { add: 13, del: 2, binary: false },
    "img.png": { add: 0, del: 0, binary: true },
  });
  assert.deepEqual(parseNumstat(""), {});
});
