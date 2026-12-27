// 来源：pi-roam-plugins/pi-roam-monitor/parsers.ts（MIT © 2026 musey）
// 纯解析：powermetrics、vm_stat、sysctl 的 swapusage、iostat，以及本机探测脚本按 @@段 切开的几段。
function numberOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** bl usage token-plan --output json：本月已用比例（0..100）、重置时间与是否有配额。 */
export function parseTokenPlan(output) {
  const text = String(output);
  const end = text.lastIndexOf("}");
  if (end < 0) return null;
  let raw = null;
  for (let start = text.lastIndexOf("{", end); start >= 0; start = text.lastIndexOf("{", start - 1)) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (isRecord(parsed)) {
        raw = parsed;
        break;
      }
    } catch {
      // Warnings before the JSON can contain braces; try the next opening brace.
    }
  }
  if (raw === null) return null;
  const share = numberOrNull(raw.per1MonthPercentage);
  return {
    percent: share === null ? null : share * 100,
    resetAt: numberOrNull(raw.per1MonthResetTime),
    hasQuotaData: raw.hasQuotaData === true,
  };
}

/** powermetrics 的 gpu_power：GPU 活跃度（%）与功耗（mW），缺了就是 null。 */
export function parsePowermetrics(output) {
  const active = /GPU HW active residency:\s*([\d.]+)\s*%/.exec(output);
  const power = /GPU Power:\s*([\d.]+)\s*mW/.exec(output);
  return {
    gpuActivePercent: active === null ? null : numberOrNull(Number(active[1])),
    gpuPowerMw: power === null ? null : numberOrNull(Number(power[1])),
  };
}

/** vm_stat：已用 = active + wired + compressor（活动监视器的「已用内存」口径）。 */
export function parseVmStat(output) {
  const text = String(output);
  const size = /page size of (\d+) bytes/.exec(text);
  const pageSize = size === null ? 4096 : Number(size[1]);
  const pages = (label) => {
    const match = new RegExp(`^${label}:\\s+(\\d+)\\.?`, "m").exec(text);
    return match === null ? null : Number(match[1]);
  };
  const active = pages("Pages active");
  const wired = pages("Pages wired down");
  const compressor = pages("Pages occupied by compressor");
  if (active === null && wired === null && compressor === null) return null;
  const usedPages = (active ?? 0) + (wired ?? 0) + (compressor ?? 0);
  if (!Number.isFinite(pageSize) || pageSize <= 0) return null;
  return { usedBytes: usedPages * pageSize, pageSize };
}

const UNIT_BYTES = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };

/** sysctl vm.swapusage：`total = 3072.00M  used = 1764.25M ...` */
export function parseSwapUsage(output) {
  const text = String(output);
  const total = /total\s*=\s*([\d.]+)\s*([KMGT])/i.exec(text);
  const used = /used\s*=\s*([\d.]+)\s*([KMGT])/i.exec(text);
  if (total === null || used === null) return null;
  const totalUnit = UNIT_BYTES[(total[2] ?? "").toUpperCase()];
  const usedUnit = UNIT_BYTES[(used[2] ?? "").toUpperCase()];
  if (totalUnit === undefined || usedUnit === undefined) return null;
  return { totalBytes: Number(total[1]) * totalUnit, usedBytes: Number(used[1]) * usedUnit };
}

/** iostat -c 2 -w 1 的最后一行：`KB/t tps MB/s us sy id load1 load5 load15`。 */
export function parseIostat(line) {
  const tokens = String(line).trim().split(/\s+/).map(Number);
  if (tokens.length < 9 || tokens.some((value) => !Number.isFinite(value))) return null;
  const id = tokens[5];
  const load1 = tokens[6];
  const load5 = tokens[7];
  const load15 = tokens[8];
  const busy = Math.max(0, Math.min(100, 100 - id));
  return { cpuPercent: Number.isFinite(busy) ? busy : null, load1, load5, load15 };
}

/** 本机探测脚本的 @@段 输出：段名 → 段内容（去掉首尾空行）。 */
export function splitSections(text) {
  const sections = {};
  let name = null;
  let lines = [];
  const flush = () => {
    if (name !== null) sections[name] = lines.join("\n").trim();
  };
  for (const line of String(text).split(/\r?\n/)) {
    const marker = /^@@([a-z0-9_]+)$/.exec(line);
    if (marker !== null) {
      flush();
      name = marker[1];
      lines = [];
    } else {
      lines.push(line);
    }
  }
  flush();
  return sections;
}
