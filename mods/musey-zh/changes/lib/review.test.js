import test from "node:test";
import assert from "node:assert/strict";
import { repoName, reviewTab } from "./review.js";

test("repoName 取 repo root 的最后一段", () => {
  assert.equal(repoName("/Users/csb/proj"), "proj");
  assert.equal(repoName("/Users/csb/proj/"), "proj");
  assert.equal(repoName("C:\\code\\proj"), "proj");
  assert.equal(repoName("/"), "/");
});

test("reviewTab 生成 codex review --uncommitted 的 tab.new 参数", () => {
  assert.deepEqual(reviewTab("/Users/csb/proj", "sp123"), {
    name: "Codex 审查 · proj",
    space: "sp123",
    folder: "/Users/csb/proj",
    argv: ["codex", "--no-daemon", "review", "--uncommitted"],
  });
});

test("远程 space 的 id 与远端路径原样带上", () => {
  const req = reviewTab("/srv/api", "vps/sp1");
  assert.equal(req.space, "vps/sp1");
  assert.equal(req.folder, "/srv/api");
  assert.equal(req.name, "Codex 审查 · api");
});
