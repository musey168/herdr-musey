// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/lib/fetch-state.js
// 只保留限额 provider：没有 spend、没有慢计划、helper 一次取完所有数据。
import { nextState } from "./state.js";
import { errorReport } from "./report.js";

export const NOT_FOUND_EXIT_CODE = 127;
export const NEVER_FETCHED = { report: null, lastGood: null, installed: null };

const messageOf = (error) => String(error?.message ?? error);

export function fetchedState(prev, p, result, now) {
  if (result.code === NOT_FOUND_EXIT_CODE) return nextState(prev, null, false);
  return nextState(prev, p.parse(result.stdout, now), true);
}

export function crashedState(prev, p, error, now) {
  return { ...prev, report: errorReport(p.helper, messageOf(error), now) };
}
