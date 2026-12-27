// 来源：musey-workbench 自有（MIT © 2026 musey）
// 只读消费 `codex doctor --json`：解析/格式化纯函数在前，采样在后；不做任何修复动作。
import { formatBytes, formatCount } from "./format.js";

const DOCTOR_TIMEOUT_MS = 30_000;
const VERSION_TIMEOUT_MS = 5_000;
const STATUS_WORD = {
  ok: "正常",
  warning: "警告",
  warn: "警告",
  fail: "异常",
  failed: "异常",
  error: "异常",
  critical: "严重",
};
const AUTH_MODE_WORD = { api_key: "API key", chatgpt: "ChatGPT" };

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOrNull(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function intOrNull(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

/** 解析 `codex doctor --json` 输出；不是 doctor JSON 时返回 null。 */
export function parseCodexDoctor(output) {
  const text = String(output ?? "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw = null;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!isRecord(raw) || !isRecord(raw.checks)) return null;
  const checks = raw.checks;
  const check = (id) => (isRecord(checks[id]) ? checks[id] : {});
  const details = (entry) => (isRecord(entry.details) ? entry.details : {});

  const paths = check("state.paths");
  const rolloutsText = textOrNull(details(paths)["active rollout files"]);
  const rolloutsMatch =
    rolloutsText === null ? null : /(\d+)\s*files?,\s*(\d+)\s*total bytes/i.exec(rolloutsText);

  const parity = check("state.rollout_db_parity");
  const parityDetails = details(parity);
  const parityIssues = Array.isArray(parity.issues) ? parity.issues : null;

  const appServer = check("app_server.status");
  const auth = check("auth.credentials");
  return {
    overallStatus: textOrNull(raw.overallStatus),
    codexVersion: textOrNull(raw.codexVersion),
    rollouts: {
      files: rolloutsMatch === null ? null : Number(rolloutsMatch[1]),
      bytes: rolloutsMatch === null ? null : Number(rolloutsMatch[2]),
    },
    threads: {
      status: textOrNull(parity.status),
      issueCount: parityIssues === null ? null : parityIssues.length,
      missingActiveRows: intOrNull(parityDetails["rollout DB missing active rows"]),
      staleRows: intOrNull(parityDetails["rollout DB stale rows"]),
      scanErrors: intOrNull(parityDetails["rollout DB scan errors"]),
    },
    appServer: {
      status: textOrNull(appServer.status),
      detail: textOrNull(details(appServer)["status"]),
    },
    auth: {
      status: textOrNull(auth.status),
      mode: textOrNull(details(auth)["stored auth mode"]),
    },
  };
}

/** doctor 的 overallStatus（ok / warning / fail…）映射到面板健康等级。 */
export function codexHealthLevel(status) {
  const key = String(status ?? "").trim().toLowerCase();
  if (key === "ok") return "ok";
  if (key === "warning" || key === "warn") return "warn";
  if (key === "fail" || key === "failed" || key === "error" || key === "critical") return "critical";
  return "warn";
}

export function formatRolloutSummary(rollouts) {
  if (!isRecord(rollouts)) return "—";
  const parts = [];
  if (Number.isFinite(rollouts.files) && rollouts.files >= 0) parts.push(`${formatCount(rollouts.files)} 个文件`);
  if (Number.isFinite(rollouts.bytes) && rollouts.bytes >= 0) parts.push(formatBytes(rollouts.bytes));
  return parts.length === 0 ? "—" : parts.join(" · ");
}

export function formatThreadsSummary(threads) {
  if (!isRecord(threads)) return "—";
  if (Number.isFinite(threads.issueCount) && threads.issueCount > 0) return `${threads.issueCount} 项问题`;
  if (threads.status === "ok") return "正常";
  return STATUS_WORD[String(threads.status ?? "").trim().toLowerCase()] ?? "—";
}

export function formatThreadsDetail(threads) {
  if (!isRecord(threads)) return null;
  const parts = [];
  if (Number.isFinite(threads.missingActiveRows) && threads.missingActiveRows > 0)
    parts.push(`缺失 ${formatCount(threads.missingActiveRows)}`);
  if (Number.isFinite(threads.staleRows) && threads.staleRows > 0)
    parts.push(`陈旧 ${formatCount(threads.staleRows)}`);
  if (Number.isFinite(threads.scanErrors) && threads.scanErrors > 0)
    parts.push(`扫描错误 ${formatCount(threads.scanErrors)}`);
  return parts.length === 0 ? null : parts.join(" · ");
}

export function formatAppServerSummary(appServer) {
  if (!isRecord(appServer)) return "—";
  const detail = String(appServer.detail ?? "").trim().toLowerCase();
  if (detail === "running") return "运行中";
  if (detail === "stopped" || detail === "not running" || detail === "inactive") return "未运行";
  return STATUS_WORD[String(appServer.status ?? "").trim().toLowerCase()] ?? "—";
}

export function formatAuthSummary(auth) {
  if (!isRecord(auth)) return "—";
  const mode = textOrNull(auth.mode);
  const modeText = mode === null ? null : AUTH_MODE_WORD[mode] ?? mode;
  if (auth.status === "ok" || (auth.status === null && modeText !== null)) {
    return modeText === null ? "已配置" : `已配置（${modeText}）`;
  }
  return STATUS_WORD[String(auth.status ?? "").trim().toLowerCase()] ?? "—";
}

async function findCodex(exec, homeDir) {
  for (const candidate of ["codex", `${homeDir}/.local/bin/codex`]) {
    try {
      const result = await exec(candidate, ["--version"], { timeout: VERSION_TIMEOUT_MS });
      if (result !== null && result !== undefined && result.code === 0) return candidate;
    } catch {
      // 试下一个候选路径
    }
  }
  return null;
}

/** 跑一次 `codex doctor --json`；失败抛出带原因的错误。 */
export async function sampleCodexHealth(exec, homeDir) {
  const binary = await findCodex(exec, homeDir);
  if (binary === null) throw new Error("找不到可用的 codex 命令");
  let result;
  try {
    result = await exec(binary, ["doctor", "--json"], { timeout: DOCTOR_TIMEOUT_MS });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }
  const reading = parseCodexDoctor(result?.stdout ?? "");
  if (reading === null) {
    const lines = String(result?.stderr ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "");
    const detail = lines.length > 0 ? lines[lines.length - 1] : null;
    throw new Error(detail ?? `codex doctor 退出码 ${result?.code ?? "未知"}`);
  }
  return { updatedAt: Date.now(), error: null, ...reading };
}
