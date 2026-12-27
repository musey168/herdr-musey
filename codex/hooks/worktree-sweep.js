#!/usr/bin/env node
// SessionEnd hook: clean merged + clean codex/* worktrees under ~/.worktrees.
// Mirrors the cleanup rule in ~/.codex/AGENTS.md (## Worktree). Never force-removes.
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const HOME = os.homedir();
const ROOT = path.join(HOME, ".worktrees");
const LOG = path.join(HOME, ".codex", "log", "worktree-sweep.log");
const DRY = process.argv.includes("--dry-run");

function git(cwd, args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 8000,
  });
}

function tryGit(cwd, args) {
  try {
    return git(cwd, args);
  } catch {
    return null;
  }
}

function log(line) {
  if (DRY) {
    process.stdout.write(`${line}\n`);
    return;
  }
  try {
    fs.mkdirSync(path.dirname(LOG), { recursive: true });
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // logging must never break the hook
  }
}

function mainRepoOf(worktreePath) {
  const common = tryGit(worktreePath, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common) return null;
  const commonDir = common.trim();
  if (path.basename(commonDir) !== ".git") return null;
  return path.dirname(commonDir);
}

function listWorktrees(repo) {
  const out = tryGit(repo, ["worktree", "list", "--porcelain"]);
  if (!out) return [];
  const entries = [];
  let cur = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) {
      cur = { path: line.slice("worktree ".length).trim() };
      entries.push(cur);
    } else if (cur && line.startsWith("branch ")) {
      cur.branch = line.slice("branch ".length).trim();
    }
  }
  return entries;
}

function baseRefs(repo) {
  const refs = [];
  const originHead = tryGit(repo, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  const names = new Set();
  if (originHead && originHead.trim()) {
    names.add(originHead.trim().replace(/^origin\//, ""));
  }
  const head = tryGit(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (head && head.trim()) names.add(head.trim());
  names.add("main");
  names.add("master");
  for (const name of names) {
    for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) {
      if (!refs.includes(ref) && tryGit(repo, ["rev-parse", "--verify", "--quiet", ref]) !== null) {
        refs.push(ref);
      }
    }
  }
  return refs;
}

function discoverRepos() {
  const repos = new Set();
  let owners = [];
  try {
    owners = fs.readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return [];
  }
  for (const owner of owners) {
    const ownerPath = path.join(ROOT, owner.name);
    let subs = [];
    try {
      subs = fs.readdirSync(ownerPath, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {
      continue;
    }
    for (const sub of subs) {
      const repo = mainRepoOf(path.join(ownerPath, sub.name));
      if (repo) repos.add(repo);
    }
  }
  return [...repos];
}

function sweepRepo(repo) {
  const bases = baseRefs(repo);
  if (bases.length === 0) return;
  tryGit(repo, ["worktree", "prune"]);
  for (const wt of listWorktrees(repo)) {
    if (!wt.path.startsWith(ROOT + path.sep)) continue;
    if (!wt.branch || !wt.branch.startsWith("refs/heads/codex/")) continue;
    const branch = wt.branch.slice("refs/heads/".length);

    const status = tryGit(wt.path, ["status", "--porcelain"]);
    if (status === null || status.trim() !== "") {
      log(`keep ${branch} (dirty) ${wt.path}`);
      continue;
    }

    const merged = bases.some(
      (base) => tryGit(repo, ["merge-base", "--is-ancestor", wt.branch, base]) !== null,
    );
    if (!merged) {
      log(`keep ${branch} (unmerged) ${wt.path}`);
      continue;
    }
    if (DRY) {
      log(`would remove ${branch} ${wt.path}`);
      continue;
    }
    try {
      git(repo, ["worktree", "remove", wt.path]);
    } catch {
      log(`keep ${branch} (remove failed) ${wt.path}`);
      continue;
    }
    tryGit(repo, ["branch", "-d", branch]);
    log(`removed ${branch} ${wt.path}`);
  }
}

function main() {
  // SessionEnd passes hook JSON on stdin; content is not needed for the sweep.
  try {
    fs.readFileSync(0, "utf8");
  } catch {
    // no stdin is fine
  }
  for (const repo of discoverRepos()) sweepRepo(repo);
}

try {
  main();
} catch {
  // hook must never fail the session
}
process.exit(0);
