// 从 shared("hooks.sessions") 里按 terminal 找 Codex 会话 id。
// 纯函数，不 import herdr / gpui-kit，`node --test` 能直接跑。

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 远端终端地址带机器前缀（"vps/t7"），本机记录里的 terminal 通常不带。
const bare = (id) => String(id ?? "").replace(/^[^/]+\//, "");

export function isUuid(value) {
  return typeof value === "string" && UUID.test(value.trim());
}

export function sessionIdForTerminal(sessions, terminal) {
  if (!Array.isArray(sessions) || !terminal) return null;
  const want = bare(terminal);
  if (!want) return null;
  let best = null;
  for (const item of sessions) {
    if (!item || typeof item !== "object") continue;
    if (!isUuid(item.session_id)) continue;
    if (bare(item.terminal) !== want) continue;
    const updated = Number(item.updated_at);
    const started = Number(item.started_at);
    const at = Number.isFinite(updated) ? updated : Number.isFinite(started) ? started : 0;
    if (best === null || at > best.at) best = { id: item.session_id.trim().toLowerCase(), at };
  }
  return best ? best.id : null;
}
