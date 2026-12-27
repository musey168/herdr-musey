#!/usr/bin/env node
// SessionStart hook: surface the project's status file so a session starts from facts.
const fs = require("fs");
const path = require("path");

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(""));
  });
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

(async () => {
  const raw = await readStdin();
  let input = {};
  try {
    input = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return;
  }
  const cwd = input.cwd || process.cwd();
  const candidates = [
    path.join(cwd, "docs", "项目现状.md"),
    path.join(cwd, "docs", "现状.md"),
    path.join(cwd, "项目现状.md"),
  ];
  const found = candidates.find(isFile);
  if (!found) return;

  let text = "";
  try {
    text = fs.readFileSync(found, "utf8");
  } catch {
    return;
  }
  const max = 1800;
  const excerpt = text.length > max ? `${text.slice(0, max)}\n…（已截断，先读全文）` : text;
  const context = [
    `项目现状文件：${found}`,
    "开工前先读全文；如果当前任务与其中决定冲突，以用户最新指令为准。",
    "--- 摘要 ---",
    excerpt,
  ].join("\n");

  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context },
    }),
  );
})();
