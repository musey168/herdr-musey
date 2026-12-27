import test from "node:test";
import assert from "node:assert/strict";
import { hookUsageSummary } from "./hook-usage.js";

const at = (h, m, s) => new Date(2026, 11, 28, h, m, s).getTime();

test("没有用量数据时不显示", () => {
  assert.equal(hookUsageSummary(undefined), null);
  assert.equal(hookUsageSummary(null), null);
  assert.equal(hookUsageSummary({}), null);
  assert.equal(hookUsageSummary({ updated_at: 1, requests: 0, failed: 0, last: null, total_tokens: 0 }), null);
  assert.equal(hookUsageSummary("garbage"), null);
});

test("累计请求数、token 分项，带最近一次的模型与时间", () => {
  const usage = {
    updated_at: at(9, 5, 3),
    requests: 3,
    failed: 0,
    total_tokens: 1200,
    input_tokens: 700,
    cached_input_tokens: 400,
    output_tokens: 100,
    last: { model: "gpt-5", status: "completed", total_tokens: 300, at: at(9, 5, 3) },
  };
  assert.deepEqual(hookUsageSummary(usage), {
    requests: 3,
    failed: 0,
    totalTokens: 1200,
    inputTokens: 700,
    cachedTokens: 400,
    outputTokens: 100,
    reasoningTokens: 0,
    model: "gpt-5",
    at: at(9, 5, 3),
  });
});

test("失败请求、字符串数字和缺字段的 last 也不出垃圾", () => {
  assert.deepEqual(hookUsageSummary({ requests: 2, failed: 1, total_tokens: 500 }), {
    requests: 2,
    failed: 1,
    totalTokens: 500,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    model: null,
    at: 0,
  });
  const partial = hookUsageSummary({ requests: "3", total_tokens: "1250", failed: "x", last: { model: "  ", at: "bad" } });
  assert.equal(partial.requests, 3);
  assert.equal(partial.totalTokens, 1250);
  assert.equal(partial.failed, 0);
  assert.equal(partial.model, null);
  assert.equal(partial.at, 0);
  assert.equal(hookUsageSummary({ requests: 1, total_tokens: 10, last: { model: "gpt-5", at: null } }).model, "gpt-5");
  assert.equal(hookUsageSummary({ requests: 1, total_tokens: 10, last: { model: "gpt-5", at: null } }).at, 0);
});
