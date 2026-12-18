// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/io/helpers.js
// 只留本机跑 helper 这一条路径：远端机器、session 读取都不需要。
import { appHome } from "herdr";
import { runSh } from "./sh.js";
import { MOD } from "../lib/mod.js";

const HELPER_TIMEOUT_MS = 30 * 1000;

const modDir = () => `${appHome()}/mods/${MOD}`;
const helperPath = (helper) => `${modDir()}/${helper}`;

export function runProviderHelper(p) {
  return runSh([helperPath(p.helper), ...(p.args ?? [])], { timeout: HELPER_TIMEOUT_MS });
}
