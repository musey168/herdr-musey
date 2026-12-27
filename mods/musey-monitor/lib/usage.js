// 来源：pi-roam-plugins/pi-roam-monitor/usage.ts（MIT © 2026 musey）
// 阿里云 Token Plan 用量统计：读取控制台网关信封，整理 7 天与 5 小时序列。

export const TOOL_CODES = [
  "code_interpreter_count",
  "i2i_search_count",
  "t2i_search_count",
  "web_extractor_count",
  "web_search_count",
];

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

const NOT_LOGGED_IN = /(?:^|\.)NotLogined$/i;

export function readGatewayResult(json) {
  if (!isRecord(json)) return { ok: false, expired: false, message: "阿里云控制台返回了无法识别的内容" };
  const envelope = isRecord(json.data) ? json.data : null;
  if (envelope === null) return { ok: false, expired: false, message: "阿里云控制台返回中没有 data" };
  const errorCode = typeof envelope.errorCode === "string" ? envelope.errorCode : "";
  const errorMsg = typeof envelope.errorMsg === "string" ? envelope.errorMsg : "";
  if (envelope.success === false) {
    const expired = NOT_LOGGED_IN.test(errorCode) || NOT_LOGGED_IN.test(errorMsg);
    return {
      ok: false,
      expired,
      message: errorMsg !== "" ? errorMsg : errorCode !== "" ? errorCode : "阿里云控制台拒绝了请求",
    };
  }
  const dataV2 = isRecord(envelope.DataV2) ? envelope.DataV2 : null;
  const inner = dataV2 !== null && isRecord(dataV2.data) ? dataV2.data : null;
  if (inner === null) {
    return { ok: false, expired: false, message: errorMsg !== "" ? errorMsg : "阿里云控制台返回中没有 DataV2.data" };
  }
  if (inner.success === false) {
    const code = typeof inner.errorCode === "string" ? inner.errorCode : "";
    const message = typeof inner.errorMsg === "string" && inner.errorMsg !== "" ? inner.errorMsg : code;
    return {
      ok: false,
      expired: NOT_LOGGED_IN.test(code),
      message: message !== "" ? message : "阿里云控制台返回了失败",
    };
  }
  const payload = inner.data;
  if (!isRecord(payload)) return { ok: false, expired: false, message: "阿里云控制台返回中没有数据" };
  return { ok: true, payload };
}

export function parseModelStatistic(payload) {
  const byKey = new Map();
  for (const entry of Array.isArray(payload.usages) ? payload.usages : []) {
    if (!isRecord(entry)) continue;
    const key = entry.key;
    const value = finiteNumber(entry.value);
    if (typeof key === "string" && value !== null) byKey.set(key, value);
  }
  const value = (key) => byKey.get(key) ?? 0;
  return {
    totalTokens: value("total_tokens"),
    inputTokens: value("input_tokens"),
    cachedTokens: value("cached_tokens"),
    outputTokens: value("output_tokens"),
    imageTokens: value("image_tokens"),
    callCount: finiteNumber(payload.callCount) ?? 0,
    callSuccessCount: finiteNumber(payload.callSuccessCount) ?? 0,
    callFailedCount: finiteNumber(payload.callFailedCount) ?? 0,
    avgCallDurationMs: finiteNumber(payload.avgCallDuration) ?? 0,
  };
}

export function parseModelMonitor(payload) {
  const series = {};
  for (const item of Array.isArray(payload.originData) ? payload.originData : []) {
    if (!isRecord(item) || !isRecord(item.labels) || !Array.isArray(item.points)) continue;
    const type = item.labels.usage_type;
    if (typeof type !== "string" || type === "") continue;
    const points = [];
    for (const point of item.points) {
      if (!isRecord(point)) continue;
      const timestamp = finiteNumber(point.timestamp);
      const value = finiteNumber(point.value);
      if (timestamp !== null && value !== null) points.push({ timestamp, value });
    }
    series[type] = points;
  }
  return series;
}

function addLocalDays(date, days) {
  const shifted = new Date(date);
  shifted.setDate(shifted.getDate() + days);
  return shifted;
}

export function weeklyWindow(now) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return {
    start: addLocalDays(today, -6).getTime(),
    end: addLocalDays(today, 1).getTime(),
    stepMs: 86_400_000,
  };
}

export function toolUsageWindow(now) {
  const hour = new Date(now);
  hour.setMinutes(0, 0, 0);
  return { start: hour.getTime() - 4 * 3_600_000, end: hour.getTime() + 3_600_000, stepMs: 3_600_000 };
}

function seriesValue(series, type) {
  return new Map((series[type] ?? []).map((point) => [point.timestamp, point.value]));
}

export function buildTokenBuckets(series, stepMs) {
  const totalSeries = seriesValue(series, "total_tokens");
  const inputSeries = seriesValue(series, "input_tokens");
  const cachedSeries = seriesValue(series, "cached_tokens");
  const outputSeries = seriesValue(series, "output_tokens");
  const timestamps = [
    ...new Set([...totalSeries.keys(), ...inputSeries.keys(), ...cachedSeries.keys(), ...outputSeries.keys()]),
  ].sort((a, b) => a - b);
  return timestamps.map((timestamp) => {
    const inputTokens = inputSeries.get(timestamp) ?? 0;
    const cachedTokens = cachedSeries.get(timestamp) ?? 0;
    const outputTokens = outputSeries.get(timestamp) ?? 0;
    const totalTokens = totalSeries.get(timestamp) ?? inputTokens + outputTokens;
    return {
      at: timestamp - stepMs,
      cachedTokens,
      uncachedTokens: Math.max(0, inputTokens - cachedTokens),
      outputTokens,
      totalTokens,
    };
  });
}

export function buildToolHours(series, stepMs) {
  const byTool = new Map(TOOL_CODES.map((code) => [code, seriesValue(series, code)]));
  const timestampSet = new Set();
  for (const points of byTool.values()) {
    for (const timestamp of points.keys()) timestampSet.add(timestamp);
  }
  const timestamps = [...timestampSet].sort((a, b) => a - b);
  let total = 0;
  const hours = timestamps.map((timestamp) => {
    const counts = TOOL_CODES.map((tool) => ({ tool, count: byTool.get(tool)?.get(timestamp) ?? 0 }));
    const hourTotal = counts.reduce((sum, entry) => sum + entry.count, 0);
    total += hourTotal;
    const date = new Date(timestamp - stepMs);
    const pad = (value) => (value < 10 ? `0${value}` : `${value}`);
    return { hour: `${pad(date.getHours())}:00`, total: hourTotal, counts };
  });
  return { hours, total };
}
