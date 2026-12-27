import test from "node:test";
import assert from "node:assert/strict";
import { baseName, joinPath, menuItems, parentDir, relDir, renameTarget, validateName } from "./menu.js";

test("路径拆分：相对路径与绝对路径", () => {
  assert.equal(baseName("src/a.ts"), "a.ts");
  assert.equal(baseName("README.md"), "README.md");
  assert.equal(relDir("src/a.ts"), "src/");
  assert.equal(relDir("a.ts"), "");
  assert.equal(joinPath("/Users/me/repo", "src/a.ts"), "/Users/me/repo/src/a.ts");
  assert.equal(joinPath("/Users/me/repo/", ""), "/Users/me/repo");
  assert.equal(parentDir("/Users/me/repo/a.ts"), "/Users/me/repo");
  assert.equal(parentDir("/a.ts"), "/");
});

test("重命名只换最后一段，名称校验拒绝空名与斜杠", () => {
  assert.equal(renameTarget("src/a.ts", " b.ts "), "src/b.ts");
  assert.equal(renameTarget("a.ts", "b.ts"), "b.ts");
  assert.equal(validateName("  "), "名称不能为空");
  assert.equal(validateName("a/b"), "名称里不能有 /");
  assert.equal(validateName(".."), "这个名称不能用");
  assert.equal(validateName("新文件.md"), null);
});

test("菜单项：文件、文件夹、空白处各有一组", () => {
  const file = menuItems({ path: "a.ts", dir: false, open: false }, "macos").map(([id]) => id);
  assert.deepEqual(file, ["open", "default", "reveal", "copy", "rename", "trash"]);
  const folder = menuItems({ path: "src", dir: true, open: false }, "macos").map(([id, label]) => `${id}:${label}`);
  assert.deepEqual(folder, ["expand:展开", "reveal:在访达中显示", "copy:复制路径", "rename:重命名…", "trash:移到废纸篓"]);
  const opened = menuItems({ path: "src", dir: true, open: true }, "macos").map(([, label]) => label);
  assert.ok(opened.includes("折叠"));
  const background = menuItems({ path: null }, "linux").map(([id]) => id);
  assert.deepEqual(background, ["newFile", "newDir", "reveal", "refresh"]);
  const linuxLabel = menuItems({ path: "a.ts", dir: false }, "linux").find(([id]) => id === "reveal")[1];
  assert.equal(linuxLabel, "在文件管理器中显示");
});
