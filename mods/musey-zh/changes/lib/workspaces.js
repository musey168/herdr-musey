// Pure helpers for the changes panel: parse git worktree / status / numstat output.
// No herdr or gpui-kit import, so `node --test` runs them directly.

// `git worktree list --porcelain`:
//   worktree /path
//   HEAD <sha>
//   branch refs/heads/main
//   (or `detached` / `bare`)
export function parseWorktreeList(text) {
  const out = [];
  let cur = null;
  const push = () => { if (cur?.path) out.push(cur); cur = null; };
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw.trim();
    if (!line) { push(); continue; }
    const i = line.indexOf(" ");
    const key = i < 0 ? line : line.slice(0, i), value = i < 0 ? "" : line.slice(i + 1);
    if (key === "worktree") { push(); cur = { path: value, head: "", branch: "", detached: false, bare: false }; continue; }
    if (!cur) continue;
    if (key === "HEAD") cur.head = value;
    else if (key === "branch") cur.branch = value.replace(/^refs\/heads\//, "");
    else if (key === "detached") cur.detached = true;
    else if (key === "bare") cur.bare = true;
  }
  push();
  return out;
}

export function worktreeLabel(worktree) {
  const path = String(worktree?.path ?? "");
  return worktree?.branch || path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
}

export function shortPath(path, home = "") {
  const value = String(path ?? "");
  const base = String(home ?? "").replace(/[\\/]+$/, "");
  if (base && (value === base || value.startsWith(`${base}/`) || value.startsWith(`${base}\\`)))
    return `~${value.slice(base.length)}`;
  return value;
}

// `git status --porcelain=v1 -z`: "XY path\0".
export function parseStatusEntries(stdout) {
  return String(stdout ?? "").split("\0").filter(Boolean).map((entry) => {
    const code = entry.slice(0, 2);
    return { code, path: entry.slice(3), fresh: code === "??" };
  });
}

export function statusLetter(code) {
  const xy = String(code ?? "");
  if (xy.includes("U") || xy === "AA" || xy === "DD") return "U";
  if (xy.includes("D")) return "D";
  if (xy === "??" || xy.includes("A")) return "A";
  return "M";
}

// `git diff --numstat -z`: "add\tdel\tpath\0". A file can appear twice (cached and worktree).
export function parseNumstat(stdout) {
  const stats = {};
  for (const entry of String(stdout ?? "").split("\0")) {
    const fields = entry.split("\t");
    if (fields.length < 3) continue;
    const [a, d, ...rest] = fields, path = rest.join("\t");
    if (!path) continue;
    const old = stats[path] ?? { add: 0, del: 0, binary: false };
    const binary = a === "-" || d === "-";
    stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: old.binary || binary };
  }
  return stats;
}
