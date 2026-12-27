// 来源：pi-roam-plugins/pi-roam-monitor/server.ts、proc.ts（MIT © 2026 musey）
// 阿里云 Token Plan 采样：bl 配额、控制台会话读取、控制台 RPC 与自动续期。
import { parseTokenPlan } from "./parse.js";
import { isExpiredConsoleSession, runCommand, withConsoleRenewal } from "./proc.js";
import {
  buildTokenBuckets,
  buildToolHours,
  parseModelMonitor,
  parseModelStatistic,
  readGatewayResult,
  toolUsageWindow,
  weeklyWindow,
} from "./usage.js";

const BL_TIMEOUT_MS = 20_000;
const MODEL_STATISTIC_API = "zeldaEasy.bailian-telemetry.platform-model.getModelStatistic";
const MODEL_MONITOR_API = "zeldaEasy.bailian-telemetry.platform-model.getModelMonitorDataWithOss";
const STATISTIC_FIELDS = [
  "callCount",
  "callSuccessCount",
  "callFailedCount",
  "call4xxErrorCount",
  "call5xxErrorCount",
  "avgCallDuration",
  "avgFirstTokenDuration",
  "resourceCount",
];

const BL_SCRIPT = `
set -eu
best=""
bestv=""
for d in "$HOME"/.nvm/versions/node/*/bin; do
  [ -x "$d/bl" ] || continue
  v=$(basename "$(dirname "$d")")
  if [ -z "$bestv" ] || [ "$(printf '%s\\n%s\\n' "$bestv" "$v" | sort -V | tail -1)" = "$v" ]; then
    bestv="$v"
    best="$d"
  fi
done
if [ -n "$best" ]; then
  PATH="$best:$PATH"
  export PATH
  if [ -x "$best/node" ]; then
    exec "$best/node" "$best/bl" usage token-plan --output json
  fi
  exec "$best/bl" usage token-plan --output json
fi
exec bl usage token-plan --output json
`;

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

export function friendlyAliyunError(error) {
  const text = messageOf(error);
  if (/(ENOTFOUND|EAI_AGAIN|getaddrinfo|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|ECONNRESET|ECONNREFUSED)/i.test(text)) {
    return "连不上阿里云（网络或 DNS 暂时异常），稍后自动重试";
  }
  return text;
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function sampleTokenPlanOnce(exec) {
  const output = await runCommand(exec, "sh", ["-c", BL_SCRIPT], { timeoutMs: BL_TIMEOUT_MS });
  const reading = parseTokenPlan(output);
  if (reading === null) throw new Error("无法解析 bl 的输出");
  return { updatedAt: Date.now(), error: null, ...reading };
}

export async function sampleTokenPlan(exec) {
  try {
    return await withConsoleRenewal(() => sampleTokenPlanOnce(exec));
  } catch (error) {
    const message = messageOf(error);
    if (!isExpiredConsoleSession(message)) throw new Error(friendlyAliyunError(error));
    throw new Error(`阿里云控制台会话已过期，自动续期失败：${message}`);
  }
}

export function chooseConsoleSession(config, sessionFile) {
  const root = isRecord(config) ? config : {};
  const profileName = typeof root.active_config === "string" ? root.active_config : "token-plan";
  const profile = isRecord(root[profileName]) ? root[profileName] : null;
  const oauth = profile !== null && isRecord(profile.aliyun_oauth) ? profile.aliyun_oauth : null;
  if (oauth === null || typeof oauth.session_ref !== "string" || typeof oauth.console_gateway !== "string") {
    throw new Error("阿里云配置里没有控制台登录；请运行 bl auth login --oauth --config token-plan");
  }
  const region =
    typeof oauth.console_region === "string"
      ? oauth.console_region
      : typeof profile?.console_region === "string"
        ? profile.console_region
        : "cn-beijing";
  const site =
    typeof oauth.console_site === "string"
      ? oauth.console_site
      : typeof profile?.console_site === "string"
        ? profile.console_site
        : "domestic";
  const gateway = oauth.console_gateway;
  const session = isRecord(sessionFile) && isRecord(sessionFile.session) ? sessionFile.session : null;
  const tokens = session !== null && isRecord(session.consoleTokens) ? session.consoleTokens : {};
  let token = null;
  for (const [key, value] of Object.entries(tokens)) {
    if (!isRecord(value) || typeof value.token !== "string") continue;
    const parsed = parseJson(key);
    if (Array.isArray(parsed) && parsed[0] === region && parsed[1] === site && parsed[3] === gateway) {
      token = value.token;
      break;
    }
  }
  if (token === null) {
    throw new Error("阿里云控制台还没有登录；请运行 bl auth login --oauth --config token-plan");
  }
  return { token, gateway, region, site };
}

export async function readBlConsoleSession(readTextFile, homeDir) {
  const dir = `${homeDir}/.bailian`;
  const configText = await readTextFile(`${dir}/config.json`).catch(() => null);
  if (configText === null || configText === undefined) {
    throw new Error(
      "找不到阿里云配置（~/.bailian/config.json）；请安装 bl 并运行 bl auth login --oauth --config token-plan",
    );
  }
  const config = parseJson(configText);
  if (config === null) {
    throw new Error("阿里云配置无法解析；请检查 ~/.bailian/config.json");
  }
  const root = isRecord(config) ? config : {};
  const profileName = typeof root.active_config === "string" ? root.active_config : "token-plan";
  const profile = isRecord(root[profileName]) ? root[profileName] : null;
  const oauth = profile !== null && isRecord(profile.aliyun_oauth) ? profile.aliyun_oauth : null;
  if (oauth === null || typeof oauth.session_ref !== "string") {
    throw new Error("阿里云配置里没有控制台登录；请运行 bl auth login --oauth --config token-plan");
  }
  const sessionText = await readTextFile(`${dir}/oauth/${oauth.session_ref}.json`).catch(() => null);
  if (sessionText === null || sessionText === undefined) {
    throw new Error("找不到阿里云登录会话；请运行 bl auth login --oauth --config token-plan");
  }
  const sessionFile = parseJson(sessionText);
  if (sessionFile === null) {
    throw new Error("阿里云登录会话无法解析；请运行 bl auth login --oauth --config token-plan");
  }
  return chooseConsoleSession(config, sessionFile);
}

class ConsoleSessionExpiredError extends Error {}

export async function consoleRpc(session, api, data, fetchFn = fetch) {
  const params = JSON.stringify({
    Api: api,
    V: "1.0",
    Data: {
      ...data,
      cornerstoneParam: {
        protocol: "V2",
        console: "ONE_CONSOLE",
        productCode: "p_efm",
        switchUserType: 3,
        consoleSite: "BAILIAN_ALIYUN",
      },
    },
  });
  const url = `${session.gateway}/cli/api.json?action=BroadScopeAspnGateway&product=sfm_bailian&api=${encodeURIComponent(api)}`;
  const body = `params=${encodeURIComponent(params)}&region=${encodeURIComponent(session.region)}`;
  let response;
  try {
    response = await fetchFn(url, {
      method: "POST",
      headers: {
        Accept: "*/*",
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Bearer ${session.token}`,
      },
      body,
    });
  } catch (error) {
    throw new Error(`连不上阿里云控制台：${messageOf(error)}`);
  }
  let json;
  try {
    json = JSON.parse(await response.text());
  } catch {
    throw new Error(`阿里云控制台返回了无法解析的内容（HTTP ${response.status}）`);
  }
  const result = readGatewayResult(json);
  if (!result.ok) {
    if (result.expired) throw new ConsoleSessionExpiredError(result.message);
    throw new Error(result.message);
  }
  return result.payload;
}

async function fetchUsageStats(session, fetchFn) {
  const now = Date.now();
  const week = weeklyWindow(now);
  const tools = toolUsageWindow(now);
  const metricFilters = [{ aggMethod: "sum", metricName: "model_usage" }];
  const [statJson, seriesJson, toolJson] = await Promise.all([
    consoleRpc(
      session,
      MODEL_STATISTIC_API,
      {
        reqDTO: {
          productMode: "TokenPlanPersonal",
          usageMetricFilters: metricFilters,
          statisticFields: STATISTIC_FIELDS,
          startTime: week.start,
          endTime: week.end,
        },
      },
      fetchFn,
    ),
    consoleRpc(
      session,
      MODEL_MONITOR_API,
      {
        reqDTO: {
          productMode: "TokenPlanPersonal",
          startTime: week.start,
          endTime: week.end,
          step: week.stepMs / 1000,
          metricFilters,
        },
      },
      fetchFn,
    ),
    consoleRpc(
      session,
      MODEL_MONITOR_API,
      {
        reqDTO: {
          productMode: "TokenPlanPersonal",
          startTime: tools.start,
          endTime: tools.end,
          step: tools.stepMs / 1000,
          metricFilters,
        },
      },
      fetchFn,
    ),
  ]);
  const totals = parseModelStatistic(statJson);
  const toolReading = buildToolHours(parseModelMonitor(toolJson), tools.stepMs);
  return {
    updatedAt: Date.now(),
    error: null,
    totalTokens: totals.totalTokens,
    inputTokens: totals.inputTokens,
    cachedTokens: totals.cachedTokens,
    outputTokens: totals.outputTokens,
    imageTokens: totals.imageTokens,
    cacheHitPercent: totals.inputTokens > 0 ? (totals.cachedTokens / totals.inputTokens) * 100 : null,
    callCount: totals.callCount,
    callSuccessCount: totals.callSuccessCount,
    callFailedCount: totals.callFailedCount,
    callSuccessPercent: totals.callCount > 0 ? (totals.callSuccessCount / totals.callCount) * 100 : null,
    avgCallDurationMs: totals.avgCallDurationMs,
    buckets: buildTokenBuckets(parseModelMonitor(seriesJson), week.stepMs),
    toolHours: toolReading.hours,
    toolTotal: toolReading.total,
  };
}

export async function sampleUsageStats({ readTextFile, homeDir, exec, fetchFn = fetch }) {
  try {
    try {
      return await fetchUsageStats(await readBlConsoleSession(readTextFile, homeDir), fetchFn);
    } catch (error) {
      if (!(error instanceof ConsoleSessionExpiredError)) throw error;
      await withConsoleRenewal(() => sampleTokenPlanOnce(exec));
      return await fetchUsageStats(await readBlConsoleSession(readTextFile, homeDir), fetchFn);
    }
  } catch (error) {
    if (error instanceof ConsoleSessionExpiredError) {
      throw new Error("阿里云控制台会话已过期，自动续期失败；请运行 bl auth login --oauth --config token-plan");
    }
    throw new Error(friendlyAliyunError(error));
  }
}
