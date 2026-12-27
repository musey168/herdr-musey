// 来源：pi-roam-plugins/pi-roam-monitor/health.ts（MIT © 2026 musey）
// 阈值与健康等级；采样失败时保留上一次的值，只记下过期原因。
export const USAGE_WARN = 85;
export const USAGE_CRITICAL = 95;
export const DISK_WARN = 90;
export const DISK_CRITICAL = 95;
export const QUOTA_WARN = 85;
export const QUOTA_CRITICAL = 95;

const RANK = { ok: 0, warn: 1, critical: 2 };

export function levelFor(value, warn, critical) {
  if (!Number.isFinite(value)) return "ok";
  if (value > critical) return "critical";
  if (value > warn) return "warn";
  return "ok";
}

export function worst(a, b) { return RANK[a] >= RANK[b] ? a : b; }

export function localHealth(input) {
  let level = "ok";
  if (input.cpuPercent !== null && input.cpuPercent !== undefined)
    level = worst(level, levelFor(input.cpuPercent, USAGE_WARN, USAGE_CRITICAL));
  if (input.memPercent !== null && input.memPercent !== undefined)
    level = worst(level, levelFor(input.memPercent, USAGE_WARN, USAGE_CRITICAL));
  return level;
}

export function tokenPlanHealth(percent) {
  return percent === null || percent === undefined ? "ok" : levelFor(percent, QUOTA_WARN, QUOTA_CRITICAL);
}

export function overallHealth(input) {
  let level = worst(input.localHealth, tokenPlanHealth(input.tokenPlanPercent));
  if (
    input.localError !== null ||
    input.diskError !== null ||
    input.tokenPlanError !== null ||
    input.usageError !== null
  ) {
    level = worst(level, "warn");
  }
  return level;
}
