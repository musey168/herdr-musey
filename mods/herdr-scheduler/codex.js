// Driving Codex from a script: the UUID check, the `codex queue` / `codex exec` arguments, and the
// JSONL events `codex exec --json` prints. Pure: no herdr or gpui-kit import, so `node --test` runs it.
// The UUID rule matches mods/musey-codex/lib/message.js (same repository).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USAGE_FIELDS = ["input_tokens", "cached_input_tokens", "cache_write_input_tokens", "output_tokens", "reasoning_output_tokens", "total_tokens"];

export const MAX_MESSAGE_CHARS = 20000;
export const DEFAULT_EXEC_TIMEOUT = 120_000;
export const MAX_EXEC_TIMEOUT = 600_000;
export const RECENT_THREADS = 40;

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const oneLine = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

export function validThreadId(id) {
  return typeof id === "string" && UUID_RE.test(id);
}

export function shortThreadId(id) {
  return typeof id === "string" ? id.slice(0, 8) : "";
}

// The recent Codex sessions from `codex_sessions.py`'s JSON: newest first, only valid ids.
export function recentThreads(data, limit = RECENT_THREADS) {
  const list = Array.isArray(data?.threads) ? data.threads : [];
  const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : RECENT_THREADS;
  return list
    .filter((thread) => thread && typeof thread === "object" && validThreadId(thread.id))
    .map((thread) => ({
      id: thread.id,
      name: oneLine(thread.name),
      cwd: typeof thread.cwd === "string" ? thread.cwd.trim() : "",
      updatedAt: Number.isFinite(thread.updatedAt) ? thread.updatedAt : 0,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, max);
}

// `codex_sessions.py`'s exec result -> the sessions to offer, or an error to show.
export function parseThreadsResult(result, limit = RECENT_THREADS) {
  if (result === null || typeof result !== "object" || result instanceof Error)
    return { threads: [], error: "couldn't read Codex sessions" };
  const code = Number(result.code);
  if (Number.isFinite(code) && code !== 0) return { threads: [], error: "couldn't read Codex sessions" };
  let data;
  try { data = JSON.parse(String(result.stdout ?? "")); } catch { return { threads: [], error: "couldn't read Codex sessions" }; }
  const threads = recentThreads(data, limit);
  if (!threads.length) return { threads, error: data?.error ? "couldn't read Codex sessions" : "no Codex sessions found" };
  return { threads, error: null };
}

// `codex queue` arguments: a thread UUID only (session names can pick the wrong session), and
// `--message=` so a message starting with `-` isn't read as an option. No `--resume` / `--no-daemon`.
export function queueArgs(threadId, text) {
  if (!validThreadId(threadId)) throw new Error("thread id must be a UUID");
  if (typeof text !== "string") throw new Error("message must be text");
  const body = text.trim();
  if (!body) throw new Error("message is empty");
  if (body.length > MAX_MESSAGE_CHARS) throw new Error(`message is too long (max ${MAX_MESSAGE_CHARS} chars)`);
  return ["queue", "--thread", threadId, `--message=${body}`];
}

// `codex exec` arguments: JSONL events, no git repo needed, `-C` for the working root, and `--`
// before the prompt so a prompt starting with `-` stays the prompt.
export function execArgs(prompt, { cwd } = {}) {
  if (typeof prompt !== "string" || !prompt.trim()) throw new Error("prompt is empty");
  const args = ["exec", "--json", "--skip-git-repo-check"];
  if (cwd != null) {
    if (typeof cwd !== "string" || !cwd.trim()) throw new Error("cwd must be a string");
    args.push("-C", cwd);
  }
  args.push("--", prompt.trim());
  return args;
}

// The `codex exec` timeout in ms: 120 seconds unless given, never more than 600000.
export function execTimeout(timeout) {
  if (timeout == null) return DEFAULT_EXEC_TIMEOUT;
  if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0)
    throw new Error("timeout must be a positive number of milliseconds");
  return Math.max(1, Math.min(Math.floor(timeout), MAX_EXEC_TIMEOUT));
}

// Only the token counts Codex reports, as numbers; null when a usage object has none.
function usageOf(usage) {
  if (!isObject(usage)) return null;
  const out = {};
  for (const field of USAGE_FIELDS) {
    const value = Number(usage[field]);
    if (usage[field] != null && Number.isFinite(value)) out[field] = value;
  }
  return Object.keys(out).length ? out : null;
}

function errorText(error) {
  if (typeof error === "string" && error) return error;
  if (isObject(error) && typeof error.message === "string" && error.message) return error.message;
  return null;
}

// The final message text and token usage from `codex exec --json`. Broken or non-JSON lines are
// passed over; several agent messages keep the last one (a `final_answer` phase wins).
export function parseExecEvents(stdout) {
  let text = "", finalText = "", tokens = null, error = null;
  for (const raw of String(stdout ?? "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (!isObject(event)) continue;
    if (event.type === "item.completed" && isObject(event.item)) {
      const item = event.item;
      if (item.type === "agent_message" && typeof item.text === "string" && item.text.trim()) {
        text = item.text;
        if (item.phase === "final_answer") finalText = item.text;
      } else if (item.type === "error") {
        error = errorText(item.message) ?? error;
      }
    } else if (event.type === "turn.completed") {
      tokens = usageOf(event.usage) ?? tokens;
    } else if (event.type === "turn.failed") {
      error = errorText(event.error) ?? error;
    } else if (event.type === "error") {
      error = errorText(event.message) ?? error;
    }
  }
  return { text: finalText || text, tokens, error };
}

// A one-line excerpt for a history note.
export function textSummary(text, max = 200) {
  const line = oneLine(text);
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

// A one-line stderr excerpt for a failed run; stdout is the fallback when stderr is empty.
export function stderrSummary(stderr, stdout = "", max = 300) {
  const line = oneLine(stderr) || oneLine(stdout);
  return line.length > max ? `${line.slice(0, max)}…` : line;
}
