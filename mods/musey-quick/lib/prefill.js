// 终端选中文本 -> 快速加待办输入框的预填：压成一行，太长截断。
// 纯函数，`node --test` 能直接跑。

export const PREFILL_LIMIT = 160;

export function prefillTitle(text, limit = PREFILL_LIMIT) {
  const one = String(text ?? "").replace(/\s+/g, " ").trim();
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : PREFILL_LIMIT;
  if (one.length <= max) return one;
  return `${one.slice(0, Math.max(0, max - 1))}…`;
}
