import test from "node:test";
import assert from "node:assert/strict";
import { formatHookUsage } from "./hook-usage.js";

const at = (h, m, s) => new Date(2026, 11, 28, h, m, s).getTime();

test("没有用量数据时不显示", () => {
  assert.equal(formatHookUsage(undefined), null);
  assert.equal(formatHookUsage(null), null);
  assert.equal(formatHookUsage({}), null);
  assert.equal(formatHookUsage({ updated_at: 1, requests: 0, failed: 0, last: null, total_tokens: 0 }), null);
  assert.equal(formatHookUsage("garbage"), null);
});

test("累计请求数和 token，带最近一次的模型与时间", () => {
  const usage = {
    updated_at: at(9, 5, 3),
    requests: 3,
    failed: 0,
    total_tokens: 1200,
    last: { model: "gpt-5", status: "completed", total_tokens: 300, at: at(9, 5, 3) },
  };
  assert.equal(formatHookUsage(usage), "hook 用量：3 次 · 1.2K tokens（最近一次 gpt-5 · 09:05:03）");
});

test("失败请求和缺字段的 last 也不出垃圾", () => {
  assert.equal(
    formatHookUsage({ requests: 2, failed: 1, total_tokens: 500 }),
    "hook 用量：2 次（失败 1） · 500 tokens",
  );
  assert.equal(
    formatHookUsage({ requests: 1, total_tokens: 0, last: { model: "gpt-5", at: null } }),
    "hook 用量：1 次 · 0 tokens（最近一次 gpt-5）",
  );
  assert.equal(
    formatHookUsage({ requests: 1, total_tokens: 10, last: { model: "", at: at(23, 0, 0) } }),
    "hook 用量：1 次 · 10 tokens（最近一次 23:00:00）",
  );
  assert.equal(
    formatHookUsage({ requests: "3", total_tokens: "1250", failed: "x", last: { model: "  ", at: "bad" } }),
    "hook 用量：3 次 · 1.3K tokens",
  );
});
