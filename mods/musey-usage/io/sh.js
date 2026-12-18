// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/io/sh.js
// 上游这层还兜底 Windows 缺失 sh 的情况，本机是 macOS，只留最小实现。
import { exec } from "herdr";

export async function runSh(args, opts) {
  return exec("sh", args, opts);
}
