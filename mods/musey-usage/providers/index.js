// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/providers/index.js
// 本仓库只保留 MiniMax 一个 provider。
import minimax from "./minimax.js";

export const PROVIDERS = [minimax];

export function providersFor() {
  return PROVIDERS;
}
