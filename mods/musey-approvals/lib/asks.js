// Asks：「Codex 停下来在问你」的纯逻辑。
// 思路参考 sachin-philip/herdr-agent-ask（MIT，见 SOURCE.md）：
// 一个 turn 以纯文本提问结束时做成卡片，让你直接回答，答案送回那个终端。
// 这里不读屏幕：直接用 hooks 的 Stop 事件带的 last_assistant_message（存在 hooks.sessions 里）。

export const ASK_MAX = 400;
export const ASK_MAX_AGE_MS = 24 * 3600 * 1000;

// 最后一段有内容的行以 ? / ？ 结尾，就算在提问。
export function isQuestion(text) {
  const lines = String(text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return false;
  return /[?？]\s*$/.test(lines[lines.length - 1]);
}

// hooks.sessions 里「停在提问上」的会话 → 卡片列表（新的在前）。
// last_event === "Stop" 表示它是该会话的最后一个事件；回答后会话会收到 UserPromptSubmit，卡片自动消失。
export function asksFromSessions(sessions, now = Date.now(), maxAgeMs = ASK_MAX_AGE_MS) {
  if (!Array.isArray(sessions)) return [];
  const asks = [];
  for (const session of sessions) {
    if (!session || typeof session !== "object") continue;
    if (session.last_event !== "Stop" || session.ended_at) continue;
    const text = String(session.last_message ?? "").trim();
    if (!text || !isQuestion(text)) continue;
    const at = Number(session.updated_at) || 0;
    if (now - at > maxAgeMs) continue;
    const id = String(session.session_id ?? session.terminal ?? "");
    if (!id) continue;
    asks.push({
      id,
      terminal: typeof session.terminal === "string" ? session.terminal : null,
      cwd: typeof session.cwd === "string" ? session.cwd : "",
      text,
      at,
    });
  }
  return asks.sort((a, b) => b.at - a.at);
}

// 卡片上只显示正文的前 ASK_MAX 个字。
export function clipAsk(text, max = ASK_MAX) {
  const t = String(text ?? "").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
