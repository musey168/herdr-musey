// 跨会话发话的纯函数：校验 thread UUID、拼 `codex queue` 参数、分类执行结果。
// 不读 ~/.codex，不写日志；错误只给分类后的中文提示，不回显 stderr 原文。

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUEUED_RE = /Queued message (\S+) for thread (\S+)\./;

export const MAX_MESSAGE_CHARS = 20000;

/** 只接受标准 UUID：`codex queue` 传重名 session name 可能发错目标，一律传 id。 */
export function validThreadId(id) {
  return typeof id === "string" && UUID_RE.test(id);
}

/** `codex queue` 的固定参数：不带 `--resume` / `--no-daemon`，`--message=` 防止 `-` 开头被当成选项。 */
export function queueArgs(threadId, text) {
  if (!validThreadId(threadId)) throw new Error("会话 ID 不是有效的 UUID，不能发话。");
  if (typeof text !== "string") throw new Error("消息必须是文本。");
  const body = text.trim();
  if (!body) throw new Error("消息不能为空。");
  if (body.length > MAX_MESSAGE_CHARS) throw new Error(`消息太长（最多 ${MAX_MESSAGE_CHARS} 字）。`);
  return ["queue", "--thread", threadId, `--message=${body}`];
}

const ERROR_RULES = [
  [/is archived/i, "archived", "目标会话已归档，请先恢复归档再发话。"],
  [/queue cannot contain more than \d+ submissions/i, "full", "目标会话的待处理队列已满（最多 100 条），等它处理完再发。"],
  [/direct app-server input is not allowed|does not support queued submissions/i, "refused", "该会话不接受发话。"],
  [/requires experimentalApi|does not support thread\/queue\/add|unknown variant `thread\/queue\/add`|method not found/i, "unsupported", "当前 Codex 服务不支持排队发话（thread/queue/add），请升级或重启 Codex。"],
  [/already has an active writer/i, "busy", "目标会话正被另一个进程写入，稍后再试。"],
  [/cannot queue through an embedded app server while a local app-server daemon is running/i, "daemon", "本机有 Codex 本地 daemon 在运行，暂时无法排队；请先关闭 daemon 再试。"],
  [/--no-daemon cannot be used with codex queue/i, "cli", "Codex 启动参数与发话不兼容。"],
  [/thread not found|no active session found/i, "missing", "找不到目标会话，可能已被删除。"],
];

function failureText(value) {
  if (value instanceof Error) return value.message ?? "";
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof value.code !== "number" && typeof value.message === "string") return value.message;
  return null;
}

/** 解析 `exec` 的返回值或抛出的错误，产出可直接显示的中文结果。 */
export function parseQueueResult(result) {
  const failure = failureText(result);
  if (failure !== null) {
    if (/timed?\s*out|timeout|超时/i.test(failure)) {
      return { ok: false, kind: "timeout", error: "发话超时：消息可能已经入队，不要重复发送，请先到目标会话确认。" };
    }
    return { ok: false, kind: "launch", error: "无法执行 codex 命令，请确认 Codex 已安装并可用。" };
  }
  if (!result || typeof result !== "object") {
    return { ok: false, kind: "empty", error: "发话没有返回结果。" };
  }
  const code = Number(result.code);
  const stdout = String(result.stdout ?? "");
  const stderr = String(result.stderr ?? "");
  if (code === 0) {
    const match = stdout.match(QUEUED_RE);
    if (match) return { ok: true, kind: "queued", queuedId: match[1], threadId: match[2], error: null };
    return { ok: false, kind: "unrecognized", error: "codex queue 返回了无法识别的结果，请到目标会话确认是否已入队。" };
  }
  const text = `${stderr}\n${stdout}`;
  for (const [pattern, kind, error] of ERROR_RULES) {
    if (pattern.test(text)) return { ok: false, kind, error };
  }
  return { ok: false, kind: "failed", error: `发话失败（退出码 ${Number.isFinite(code) ? code : "未知"}）。` };
}

/** 发送区与行内按钮共用的目标状态判断。 */
export function targetPlan(thread, state = null, archived = false) {
  if (archived) return { allowed: false, canOpen: false, hint: "已归档：先恢复归档再发话" };
  if (!validThreadId(thread?.id)) return { allowed: false, canOpen: false, hint: "会话 ID 不是 UUID，不能发话" };
  if (state === "blocked") return { allowed: false, canOpen: false, hint: "目标正在等你确认，先处理确认再发话" };
  if (!thread.open) return { allowed: true, canOpen: true, hint: "未打开：只排队，打开会话后执行" };
  if (state === "working") return { allowed: true, canOpen: false, hint: "运行中：排队，当前 turn 结束后执行" };
  return { allowed: true, canOpen: false, hint: "已打开：排队后开始新 turn" };
}
