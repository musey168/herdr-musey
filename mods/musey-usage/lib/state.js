// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/lib/state.js
export function nextState(prev, report, installed) {
  const lastGood = prev?.lastGood ?? null;
  if (!installed) return { report: null, lastGood, installed: false };
  if (report.status === "ok") return { report, lastGood: report, installed: true };
  return { report, lastGood, installed: true };
}
