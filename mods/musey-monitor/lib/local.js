// 来源：pi-roam-plugins/pi-roam-monitor/local-collector.ts（MIT © 2026 musey）
// 本机采样：一段 sh 跑完所有读数（iostat 里自带 1 秒间隔），按 @@段 输出，这里解析成一条读数。
import { localHealth } from "./health.js";
import { parseIostat, parsePowermetrics, parseSwapUsage, parseVmStat, splitSections } from "./parse.js";

export const PROBE = `
LC_ALL=C
echo "@@hostname"; /bin/hostname
echo "@@osver"; /usr/bin/sw_vers -productVersion 2>/dev/null
echo "@@cores"; /usr/sbin/sysctl -n hw.ncpu 2>/dev/null
echo "@@memtotal"; /usr/sbin/sysctl -n hw.memsize 2>/dev/null
echo "@@boot"; /usr/sbin/sysctl -n kern.boottime 2>/dev/null
echo "@@vm"; /usr/bin/vm_stat 2>/dev/null
echo "@@swap"; /usr/sbin/sysctl -n vm.swapusage 2>/dev/null
echo "@@iostat"; /usr/sbin/iostat -c 2 -w 1 2>/dev/null | /usr/bin/tail -1
echo "@@gpu"; /usr/bin/sudo -n /usr/bin/powermetrics -n 1 -i 500 --samplers gpu_power 2>/dev/null || true
echo "@@end"
`;

const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const clampPercent = (value) => {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
};

/** 把 @@段 解析成一条本机读数（没有历史数组，趋势由主视图维护）。 */
export function buildLocal(sections, now) {
  const hostname = (sections.hostname ?? "").trim();
  const osVersion = (sections.osver ?? "").trim();
  const cpuCores = Number(sections.cores ?? 0) || 0;
  const memTotalBytes = Number(sections.memtotal ?? 0) || 0;
  const boot = /sec\s*=\s*(\d+)/.exec(sections.boot ?? "");
  const uptimeSeconds = boot === null ? null : Math.max(0, Math.floor(now / 1000) - Number(boot[1]));
  const vm = parseVmStat(sections.vm ?? "");
  const memUsedBytes = vm === null ? 0 : Math.min(vm.usedBytes, memTotalBytes);
  const memPercent = memTotalBytes > 0 ? clampPercent((memUsedBytes / memTotalBytes) * 100) : 0;
  const swap = parseSwapUsage(sections.swap ?? "");
  const io = parseIostat((sections.iostat ?? "").split(/\r?\n/).filter((l) => l.trim() !== "").pop() ?? "");
  const cpuPercent = io === null ? null : round(io.cpuPercent, 1);
  const gpu = parsePowermetrics(sections.gpu ?? "");
  const lvl = localHealth({ cpuPercent, memPercent });
  return {
    updatedAt: now,
    error: null,
    hostname,
    osVersion,
    uptimeSeconds,
    cpuCores,
    cpuPercent,
    memUsedBytes,
    memTotalBytes,
    memPercent: round(memPercent, 1),
    swapUsedBytes: swap === null ? null : swap.usedBytes,
    swapTotalBytes: swap === null ? null : swap.totalBytes,
    gpuActivePercent: gpu.gpuActivePercent,
    gpuPowerMw: gpu.gpuPowerMw,
    health: lvl,
  };
}

/** 跑一次本机探测脚本；失败抛出带原因的错误。 */
export async function sampleLocal(exec) {
  const r = await exec("sh", ["-c", PROBE], { timeout: 30000 });
  if (r.code !== 0) throw new Error((r.stderr ?? "").trim() || `探测脚本退出码 ${r.code}`);
  const sections = splitSections(r.stdout);
  if ((sections.hostname ?? "") === "" && (sections.vm ?? "") === "") throw new Error("探测脚本没有输出");
  return buildLocal(sections, Date.now());
}
