// 把 hooks 的 events.jsonl 整理成「按 prompt 的时间线」（Over9k Timeline 的切片）。
// 抄自 herunan/herdr-over9k 的 over9k-timeline（MIT，见 SOURCE.md）的展示方式：
// 每次 prompt 的用时、输出 token、改的文件、跑的命令、回复开头。
// 数据不是读 Claude Code 的 transcript，而是本仓库 hooks 写的 Codex 事件。

export const MAX_PROMPTS = 30;
export const MAX_REPLY = 400;

const payloadOf = (event) => (event && typeof event.payload === "object" && event.payload ? event.payload : {});

// apply_patch 的 patch 文本里列出的文件。
export function filesFromPatch(text) {
  const files = [];
  const re = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm;
  let match;
  while ((match = re.exec(String(text ?? ""))) !== null) {
    const file = match[1].trim();
    if (file && !files.includes(file)) files.push(file);
  }
  return files;
}

// 一次工具调用改了哪些文件。
export function filesOfTool(input) {
  if (!input || typeof input !== "object") return [];
  if (typeof input.file_path === "string" && input.file_path) return [input.file_path];
  if (typeof input.path === "string" && input.path) return [input.path];
  if (typeof input.command === "string" && input.command.includes("*** ")) return filesFromPatch(input.command);
  return [];
}

function finish(prompt) {
  let tokens = 0;
  for (const { out } of prompt.byReq.values()) tokens += out;
  return {
    at: prompt.at,
    done: prompt.done,
    prompt: prompt.prompt,
    reply: prompt.reply,
    tokens,
    edits: prompt.edits,
    cmds: prompt.cmds,
    tools: prompt.tools,
    interrupted: prompt.interrupted,
    working: prompt.done == null,
  };
}

// events：parseLines(events.jsonl) 的结果；sessionId：要看的会话。
// 返回 { prompts: 新的在前, context }。
export function buildTimeline(events, sessionId) {
  const list = [];
  let current = null;
  let context = 0;
  for (const event of events ?? []) {
    if (!event || event.session_id !== sessionId) continue;
    const payload = payloadOf(event);
    const ts = Number(event.ts) || 0;
    if (event.event === "UserPromptSubmit") {
      const text = String(payload.prompt ?? "").trim();
      if (!text) continue;
      current = {
        at: ts,
        done: null,
        prompt: text,
        reply: "",
        byReq: new Map(),
        edits: [],
        cmds: 0,
        tools: 0,
        interrupted: false,
      };
      list.push(current);
      continue;
    }
    if (!current) continue;
    if (event.event === "PostModelRequest") {
      const usage = payload.token_usage ?? {};
      const out = Number(usage.output_tokens);
      if (Number.isFinite(out) && typeof payload.request_id === "string" && payload.request_id) {
        const attempt = Number(payload.attempt_number) || 0;
        const prev = current.byReq.get(payload.request_id);
        if (!prev || attempt >= prev.attempt) current.byReq.set(payload.request_id, { attempt, out });
      }
      const ctx = (Number(usage.input_tokens) || 0) + (Number(usage.cached_input_tokens) || 0);
      if (ctx > 0) context = ctx;
      continue;
    }
    if (event.event === "PreToolUse") {
      current.tools += 1;
      const name = String(payload.tool_name ?? "");
      if (name === "Bash" || name === "shell") current.cmds += 1;
      for (const file of filesOfTool(payload.tool_input)) {
        if (!current.edits.includes(file)) current.edits.push(file);
      }
      continue;
    }
    if (event.event === "Stop") {
      current.done = ts;
      current.reply = String(payload.last_assistant_message ?? "").trim();
      continue;
    }
    if (event.event === "Interrupt") {
      current.done = ts;
      current.interrupted = true;
    }
  }
  const prompts = list.map(finish).reverse().slice(0, MAX_PROMPTS);
  return { prompts, context };
}

// "45s" / "5m 12s" / "1h 3m"。
export function took(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ""}`;
  return `${Math.floor(s / 3600)}h${Math.floor(s / 60) % 60 ? ` ${Math.floor(s / 60) % 60}m` : ""}`;
}

// "840" / "12.3k" / "1.2M"。
export function count(n) {
  const v = Number(n) || 0;
  if (v < 1000) return String(v);
  if (v < 1e6) return `${(v / 1000).toFixed(v < 1e4 ? 1 : 0)}k`;
  return `${(v / 1e6).toFixed(1)}M`;
}
