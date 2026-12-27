// SessionEnd 自动归档的纯逻辑：session id 校验、config.json 解析、去重和 `codex archive` 参数。
// 不 import herdr / gpui-kit，所以 `node --test` 能直接跑。

export const CONFIG_FILE = "config.json";
export const ARCHIVE_TIMEOUT_MS = 20_000;
export const MAX_ARCHIVED = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validSessionId(value) {
  return typeof value === "string" && UUID.test(value);
}

// config.json 里只有 {"autoArchive": false} 关闭；文件缺失、坏 JSON、类型不对都按默认开。
export function autoArchiveEnabled(text) {
  if (typeof text !== "string" || !text.trim()) return true;
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value) && value.autoArchive === false) return false;
  } catch {
    // 坏 JSON 当默认
  }
  return true;
}

export function shouldAutoArchive(event, enabled = true) {
  if (!enabled || !event || event.event !== "SessionEnd") return false;
  return validSessionId(event.session_id);
}

export function archiveArgs(sessionId) {
  return ["archive", sessionId];
}

// 从一批事件里挑出还没归档过的 session id：同一个 session 只归档一次，集合最多留 limit 条。
export function pickArchives(events, enabled = true, archived = new Set(), limit = MAX_ARCHIVED) {
  const ids = [];
  const seen = new Set(archived);
  for (const event of events ?? []) {
    if (!shouldAutoArchive(event, enabled)) continue;
    const id = event.session_id;
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  while (seen.size > limit) seen.delete(seen.values().next().value);
  return { ids, archived: seen };
}
