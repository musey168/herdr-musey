// 终端选中文本 → 发给 Codex 会话的消息。纯函数，`node --test` 能直接跑。

export const MAX_SOURCE_CHARS = 12000;

export function terminalMessage(text, cwd = null) {
  const body = String(text ?? "").replace(/[ \t]+$/gm, "").trim();
  if (!body) return "";
  const clipped = body.length > MAX_SOURCE_CHARS ? `${body.slice(0, MAX_SOURCE_CHARS)}\n…（已截断）` : body;
  const where = cwd ? `（目录：${cwd}）` : "";
  return `以下是终端里选中的内容${where}：\n\n${clipped}`;
}
