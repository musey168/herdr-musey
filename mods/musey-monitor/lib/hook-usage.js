// Codex hooks 的本地用量（shared("hooks.usage")）：把累计 token / 请求次数格式化成一行。
// 纯函数，不 import herdr / gpui-kit，`node --test` 能直接跑。
import { formatTokens } from "./format.js";

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const pad = (value) => (value < 10 ? `0${value}` : `${value}`);

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

export function formatHookUsage(usage) {
  if (!isObject(usage)) return null;
  const requests = count(usage.requests);
  const totalTokens = count(usage.total_tokens);
  if (requests === 0 && totalTokens === 0) return null;
  const failed = count(usage.failed);
  const last = isObject(usage.last) ? usage.last : null;
  const recent = [];
  if (last && typeof last.model === "string" && last.model.trim()) recent.push(last.model.trim());
  const at = last ? Number(last.at) : 0;
  if (Number.isFinite(at) && at > 0) {
    const date = new Date(at);
    recent.push(`${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`);
  }
  const countText = failed > 0 ? `${requests} 次（失败 ${failed}）` : `${requests} 次`;
  const suffix = recent.length > 0 ? `（最近一次 ${recent.join(" · ")}）` : "";
  return `hook 用量：${countText} · ${formatTokens(totalTokens)} tokens${suffix}`;
}
