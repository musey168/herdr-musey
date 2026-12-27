import test from "node:test";
import assert from "node:assert/strict";
import { chooseConsoleSession } from "./aliyun.js";
import { parseTokenPlan } from "./parse.js";
import { stderrDetail } from "./proc.js";
import {
  buildTokenBuckets,
  buildToolHours,
  parseModelMonitor,
  parseModelStatistic,
  readGatewayResult,
  toolUsageWindow,
  weeklyWindow,
} from "./usage.js";

test("parseTokenPlan reads bl JSON after warnings", () => {
  const raw = 'noise\n{"warning":{"message":"update"}}\n{"per1MonthPercentage":0.5814,"per1MonthResetTime":1800633600000,"hasQuotaData":true}\n';
  assert.deepEqual(parseTokenPlan(raw), {
    percent: 58.14,
    resetAt: 1800633600000,
    hasQuotaData: true,
  });
  assert.equal(parseTokenPlan("not json"), null);
});

test("stderrDetail prefers bl JSON errors and drops node warnings", () => {
  const stderr = [
    "(node:123) [UNDICI-EHPA] Warning: proxy",
    "noise",
    '{"error":{"message":"Console session is not logged in or has expired.","hint":"run again"}}',
  ].join("\n");
  assert.equal(
    stderrDetail(stderr),
    "Console session is not logged in or has expired.（run again）",
  );
  assert.equal(stderrDetail("(node:1) Warning: x\nreal error"), "real error");
});

test("gateway envelope distinguishes data, errors and expired sessions", () => {
  assert.deepEqual(readGatewayResult({ data: { DataV2: { data: { success: true, data: { ok: 1 } } } } }), {
    ok: true,
    payload: { ok: 1 },
  });
  assert.deepEqual(
    readGatewayResult({ data: { success: false, errorCode: "BailianGateway.Login.NotLogined", errorMsg: "expired" } }),
    { ok: false, expired: true, message: "expired" },
  );
  assert.equal(readGatewayResult(null).ok, false);
});

test("usage totals and daily buckets", () => {
  const totals = parseModelStatistic({
    usages: [
      { key: "total_tokens", value: 100 },
      { key: "input_tokens", value: 80 },
      { key: "cached_tokens", value: 60 },
      { key: "output_tokens", value: 20 },
      { key: "image_tokens", value: 5 },
    ],
    callCount: 10,
    callSuccessCount: 9,
    callFailedCount: 1,
    avgCallDuration: 1234,
  });
  assert.deepEqual(totals, {
    totalTokens: 100,
    inputTokens: 80,
    cachedTokens: 60,
    outputTokens: 20,
    imageTokens: 5,
    callCount: 10,
    callSuccessCount: 9,
    callFailedCount: 1,
    avgCallDurationMs: 1234,
  });
  const series = parseModelMonitor({
    originData: [
      { labels: { usage_type: "total_tokens" }, points: [{ timestamp: 2000, value: 100 }] },
      { labels: { usage_type: "input_tokens" }, points: [{ timestamp: 2000, value: 80 }] },
      { labels: { usage_type: "cached_tokens" }, points: [{ timestamp: 2000, value: 60 }] },
      { labels: { usage_type: "output_tokens" }, points: [{ timestamp: 2000, value: 20 }] },
    ],
  });
  assert.deepEqual(buildTokenBuckets(series, 1000), [
    { at: 1000, cachedTokens: 60, uncachedTokens: 20, outputTokens: 20, totalTokens: 100 },
  ]);
});

test("tool hours keep every tool kind and the total", () => {
  const series = parseModelMonitor({
    originData: [
      { labels: { usage_type: "web_search_count" }, points: [{ timestamp: 3600000, value: 3 }] },
      { labels: { usage_type: "code_interpreter_count" }, points: [{ timestamp: 3600000, value: 2 }] },
    ],
  });
  const reading = buildToolHours(series, 3600000);
  assert.equal(reading.total, 5);
  assert.equal(reading.hours.length, 1);
  assert.equal(reading.hours[0].total, 5);
  assert.equal(reading.hours[0].counts.length, 5);
});

test("local windows cover today plus six days and the current hour plus four", () => {
  const now = new Date(2026, 11, 27, 22, 15).getTime();
  const week = weeklyWindow(now);
  assert.equal(new Date(week.start).getHours(), 0);
  assert.equal(new Date(week.start).getDate(), 21);
  assert.equal(new Date(week.end).getDate(), 28);
  const tools = toolUsageWindow(now);
  assert.equal(new Date(tools.start).getHours(), 18);
  assert.equal(new Date(tools.end).getHours(), 23);
});

test("chooseConsoleSession picks the matching gateway token", () => {
  const config = {
    "token-plan": {
      console_region: "cn-beijing",
      console_site: "domestic",
      aliyun_oauth: {
        session_ref: "ref",
        console_gateway: "https://gw.example",
        console_region: "cn-beijing",
        console_site: "domestic",
      },
    },
  };
  const sessionFile = {
    session: {
      consoleTokens: {
        '["cn-beijing","domestic",null,"https://gw.example"]': { token: "tok" },
      },
    },
  };
  assert.deepEqual(chooseConsoleSession(config, sessionFile), {
    token: "tok",
    gateway: "https://gw.example",
    region: "cn-beijing",
    site: "domestic",
  });
  assert.throws(() => chooseConsoleSession(config, { session: { consoleTokens: {} } }));
});
