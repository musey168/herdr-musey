#!/usr/bin/env node
// PreToolUse hook：拦住临时改 commit 身份的命令。
// 拦：git -c user.name/user.email、--author、GIT_AUTHOR_* / GIT_COMMITTER_* 环境变量。
// 也拦 commit message 里的 Co-authored-by: trailer（GitHub 会把 trailer 里的人算成 contributor）。
// 原因：GitHub 按邮箱认作者，写错邮箱或乱加 Co-authored-by 会多出一个陌生 contributor（2026-12-28 的 musey 事故）。
// 命中就 deny（hookSpecificOutput.permissionDecision）；不命中不输出。

const OVERRIDE_RE =
  /(?:^|[\s'"(])-c\s*user\.(?:name|email)\s*=|(?:^|\s)--author\b|(?:^|\s)GIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL)\s*=/;
const GIT_COMMIT_RE = /\bgit\b[^\n;|&]*(?:^|\s)(?:commit|merge|rebase|cherry-pick|revert|am)(?:\s|$)/;
const COAUTHOR_RE = /co-authored-by\s*:/i;

const REASON =
  "commit 身份用全局 git 身份（Musey <musey168@qq.com>）：禁止 git -c user.name/user.email、--author、" +
  "GIT_AUTHOR_* / GIT_COMMITTER_* 临时改身份，也禁止在 commit message 里写 Co-authored-by:" +
  "——GitHub 按邮箱认作者、也把 Co-authored-by 里的人算成 contributor，乱写会多出陌生 contributor。" +
  "直接 git commit 就行；/tmp 里的临时测试 repo 先在 repo 里 git config user.email 再提交。";

// `-c "user.email=x"`、`--author="..."` 先把引号里的身份拆出来，免得 commit message 提到这些词被误伤。
function unwrapIdentityFlags(command) {
  return command
    .replace(/(^|\s)-c\s+"(user\.(?:name|email)=[^"]*)"/g, "$1-c $2")
    .replace(/(^|\s)-c\s+'(user\.(?:name|email)=[^']*)'/g, "$1-c $2")
    .replace(/(^|\s)--author=(?:"(?:[^"\\]|\\.)*"|'[^']*')/g, "$1--author=X");
}

function stripQuotes(command) {
  return command.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'[^']*'/g, "''");
}

// 代理常用 heredoc 写文件，正文里提到这些词不算（只剥掉 <<EOF ... EOF 的正文）。
function stripHeredocs(command) {
  return command.replace(
    /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g,
    ""
  );
}

function violates(command) {
  if (typeof command !== "string" || !command) return false;
  if (COAUTHOR_RE.test(command) && command.split(/&&|\|\||[;|&\n]/).some((part) => GIT_COMMIT_RE.test(part))) return true;
  const text = stripQuotes(stripHeredocs(unwrapIdentityFlags(command)));
  if (!OVERRIDE_RE.test(text)) return false;
  return text.split(/&&|\|\||[;|&\n]/).some((part) => GIT_COMMIT_RE.test(part));
}

function toolCommand(input) {
  const toolInput = input && typeof input.tool_input === "object" && input.tool_input ? input.tool_input : {};
  const value = toolInput.command ?? toolInput.cmd;
  return typeof value === "string" ? value : null;
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(""));
  });
}

async function main() {
  const raw = await readStdin();
  let input;
  try {
    input = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return;
  }
  if (!input || input.hook_event_name !== "PreToolUse") return;
  if (!violates(toolCommand(input))) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: REASON,
      },
    })
  );
}

if (require.main === module) {
  main().catch(() => {});
}

module.exports = { violates, unwrapIdentityFlags, stripQuotes, stripHeredocs, toolCommand, REASON };
