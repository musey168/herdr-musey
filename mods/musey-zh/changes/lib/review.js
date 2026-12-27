// 纯函数，不 import herdr / gpui-kit，`node --test` 能直接跑。
export const REVIEW_ARGS = ["codex", "--no-daemon", "review", "--uncommitted"];

export function repoName(root) {
  return root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || root;
}

// `tab.new` 只认 space，不认 machine：远程 space 的 id 自带 machine/ 前缀，
// 传当前 space 的 id，tab 就开在 repo 所在的那台机器上。
export function reviewTab(root, spaceId) {
  return {
    name: `Codex 审查 · ${repoName(root)}`,
    space: spaceId,
    folder: root,
    argv: [...REVIEW_ARGS],
  };
}
