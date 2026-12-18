// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/lib/format.js
// 与上游相反：percent 是「剩余」百分比，剩余越低越危险。
const HOT = 10;
const WARN = 30;

export const UNAVAILABLE = "数据不可用";

export function timeLeft(sec) {
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return "不到 1 分钟";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分`;
}

export function level(percent) {
  if (percent <= HOT) return "hot";
  if (percent <= WARN) return "warn";
  return "ok";
}

// credits 数字：整数就写整数，小数最多两位（去掉多余的 0）。
export function creditsNumber(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return String(Math.round(n * 100) / 100);
}

export function ago(epoch, now) {
  const s = Math.max(0, now - epoch);
  if (s < 90) return "刚刚";
  if (s < 3600) return `${Math.round(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.round(s / 3600)} 小时前`;
  return `${Math.round(s / 86400)} 天前`;
}
