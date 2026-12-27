// Dock 角标文案：需要你处理的 agent 数。blocked（在等你确认）优先；
// 没有 blocked 时看 done（在你不看的时候跑完了）。都不用处理返回 null 清空角标。
// 纯函数，`node --test` 能直接跑。

export function badgeText(agents) {
  let blocked = 0;
  let done = 0;
  for (const agent of Array.isArray(agents) ? agents : []) {
    if (agent?.status === "blocked") blocked++;
    else if (agent?.status === "done") done++;
  }
  if (blocked > 0) return String(blocked);
  if (done > 0) return String(done);
  return null;
}
