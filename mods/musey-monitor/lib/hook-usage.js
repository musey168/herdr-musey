// Codex hooks 记录的「Codex 累计用量」（shared("hooks.usage")）：整理成监控卡片用的结构化摘要。
// 纯函数，不 import herdr / gpui-kit，`node --test` 能直接跑。

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

export function hookUsageSummary(usage) {
  if (!isObject(usage)) return null;
  const requests = count(usage.requests);
  const totalTokens = count(usage.total_tokens);
  if (requests === 0 && totalTokens === 0) return null;
  const last = isObject(usage.last) ? usage.last : null;
  const at = last ? Number(last.at) : 0;
  const model = last && typeof last.model === "string" && last.model.trim() ? last.model.trim() : null;
  return {
    requests,
    failed: count(usage.failed),
    totalTokens,
    inputTokens: count(usage.input_tokens),
    cachedTokens: count(usage.cached_input_tokens),
    outputTokens: count(usage.output_tokens),
    reasoningTokens: count(usage.reasoning_output_tokens),
    model,
    at: Number.isFinite(at) && at > 0 ? at : 0,
  };
}
