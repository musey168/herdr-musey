import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import guard from "./git-identity-guard.js";

const SCRIPT = fileURLToPath(new URL("./git-identity-guard.js", import.meta.url));

function run(input) {
  return spawnSync(process.execPath, [SCRIPT], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    encoding: "utf8",
  });
}

const preToolUse = (command) => ({
  hook_event_name: "PreToolUse",
  session_id: "s1",
  turn_id: "t1",
  cwd: "/tmp/project",
  model: "gpt-5",
  permission_mode: "default",
  transcript_path: null,
  tool_name: "Bash",
  tool_use_id: "call_1",
  tool_input: { command },
});

function denied(command) {
  const r = run(preToolUse(command));
  assert.equal(r.status, 0, `hook 自己不能崩：${r.stderr}`);
  if (!r.stdout) return null;
  return JSON.parse(r.stdout);
}

test("拦 git -c user.email / user.name 提交", () => {
  for (const command of [
    "git -c user.name=musey -c user.email=musey@users.noreply.github.com commit -q -m x",
    'cd /tmp/repo && git -c "user.email=t@t" commit -m x',
    "git -c 'user.name=t' commit --amend --no-edit",
    "git -cuser.email=t@t commit -m x",
  ]) {
    const out = denied(command);
    assert.ok(out, `应该拦：${command}`);
    assert.equal(out.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
    assert.ok(out.hookSpecificOutput.permissionDecisionReason.length > 0);
  }
});

test("拦 --author 和 GIT_AUTHOR_* / GIT_COMMITTER_* 环境变量", () => {
  for (const command of [
    'git commit --author="Someone <a@b.c>" -m x',
    "git commit --author Someone -m x",
    "GIT_AUTHOR_EMAIL=a@b.c git commit -m x",
    "GIT_COMMITTER_NAME=t git merge other",
    "git cherry-pick --no-commit abc123 --author=x", // 位置不对也拦：同一段里既有 git 提交命令又有 --author
  ]) {
    assert.ok(denied(command), `应该拦：${command}`);
  }
});

test("拦 commit message 里的 Co-authored-by: trailer", () => {
  for (const command of [
    'git commit -m "feat: x\n\nCo-authored-by: musey-lane <musey@local>"',
    "git commit -F msg.txt --cleanup=strip && echo 'Co-authored-by: firstmate <firstmate@local>' >> msg.txt",
    "git commit -m \"$(cat <<'EOF'\nfeat: x\n\nCo-authored-by: firstmate <firstmate@local>\nEOF\n)\"",
  ]) {
    assert.ok(denied(command), `应该拦：${command}`);
  }
});

test("放行：commit message 里只是提到这些词", () => {
  for (const command of [
    'git commit -q -m "docs: 禁止 git -c user.email / --author 临时改身份"',
    "git commit -m 'fix: --author 说明'",
  ]) {
    const r = run(preToolUse(command));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "", `不该拦：${command}`);
  }
});

test("放行：正常的 git 命令和别的身份用法", () => {
  for (const command of [
    "git commit -m hello",
    "git status",
    "echo 'Co-authored-by: x' > note.md",
    "grep -r 'co-authored-by:' docs/",
    "git -c user.email=t@t log -1",
    "git config user.email t@t && git commit -m x",
    "git config --global user.name Musey",
    "echo git commit",
  ]) {
    const r = run(preToolUse(command));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "", `不该拦：${command}`);
  }
});

test("放行：heredoc 写文件时正文里提到这些词", () => {
  for (const command of [
    "cat > doc.md <<'EOF'\n提交时别用 git -c user.email=x 或 --author，直接 git commit\nEOF",
    'python3 - <<EOF\nprint("git -c user.email=a@b commit")\nEOF',
    "git commit -m \"$(cat <<'EOF'\n禁止 git -c user.email 改身份\nEOF\n)\"",
  ]) {
    const r = run(preToolUse(command));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "", `不该拦：${command}`);
  }
});

test("只认 PreToolUse，而且 tool_input 没有 command 就放行", () => {
  const other = { ...preToolUse("git -c user.email=t@t commit -m x"), hook_event_name: "PostToolUse" };
  assert.equal(run(other).stdout, "");
  const applyPatch = {
    ...preToolUse(""),
    tool_name: "apply_patch",
    tool_input: { input: "*** Begin Patch\n*** End Patch" },
  };
  assert.equal(run(applyPatch).stdout, "");
  assert.equal(run("not json").stdout, "");
  assert.equal(run("").stdout, "");
});

test("violates / toolCommand 单元检查", () => {
  assert.equal(guard.violates("git -c user.email=t@t commit -m x"), true);
  assert.equal(guard.violates("git commit -m x"), false);
  assert.equal(guard.violates(null), false);
  assert.equal(
    guard.violates("cat > a.txt <<'EOF'\ngit -c user.email=t@t commit -m x\nEOF"),
    false
  );
  assert.equal(
    guard.violates("cat > a.txt <<'EOF'\ngit -c user.email=t@t commit -m x\nEOF\ngit -c user.email=t@t commit -m x"),
    true
  );
  assert.equal(guard.toolCommand({ tool_input: { command: "echo hi" } }), "echo hi");
  assert.equal(guard.toolCommand({ tool_input: {} }), null);
});
