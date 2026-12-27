// musey-notify 的纯逻辑：通知条目、共享队列和 macOS 通知器的命令行参数。
// 不依赖 "herdr"，可直接用 node --test 跑。

export const QUEUE_KEY = "musey-notify.queue";
export const DEFAULT_TIMEOUT_MS = 5000;
export const WARNING_TIMEOUT_MS = 8000;
export const MAX_ITEMS = 5;
export const HERDR_BUNDLE_ID = "dev.herdr.app";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// 与旧的 toast 汉化克隆保持一致：Herdr 自己的「Codex finished」由 musey-hooks 的
// 「Codex 本轮完成」代替，避免同一轮结束弹两次。
export function isHidden(props) {
  return /^Codex finished$/i.test(String(props?.title ?? "").trim());
}

export function timeoutOf(props) {
  const asked = Number(props?.timeout);
  if (Number.isFinite(asked) && asked >= 1000) return Math.min(asked, 60000);
  return props?.level === "error" || props?.level === "warning" ? WARNING_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
}

// 同一个 agent 的新提醒替换旧提醒；没有目标的提醒各自独立。
export function groupOf(props, id) {
  const action = props?.action;
  const terminal = action?.args?.terminal;
  if (action?.name === "agent.focus" && typeof terminal === "string" && terminal) {
    return `herdr-agent-${terminal.replace(/[^\w./-]+/g, "_")}`;
  }
  return `herdr-${String(id ?? "alert").replace(/[^\w.-]+/g, "_")}`;
}

export function itemFromProps(props, now) {
  const action = props?.action?.name
    ? { name: String(props.action.name), args: isObject(props.action.args) ? props.action.args : {} }
    : null;
  const id = String(props?.overlay ?? "");
  return {
    id,
    title: String(props?.title ?? "").trim(),
    body: String(props?.body ?? "").trim(),
    level: typeof props?.level === "string" ? props.level : "info",
    icon: typeof props?.icon === "string" ? props.icon : "",
    action,
    group: groupOf(props, id),
    created: now,
    expires: now + timeoutOf(props),
    sys: false,
  };
}

export function parseQueue(raw) {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value.filter((item) => isObject(item) && typeof item.id === "string" && Number.isFinite(Number(item.expires)));
}

export function addItem(queue, item, max = MAX_ITEMS) {
  const next = queue.filter((old) => old.id !== item.id);
  next.push(item);
  return next.length > max ? next.slice(next.length - max) : next;
}

export function pruneItems(queue, now) {
  return queue.filter((item) => Number(item.expires) > now);
}

export function dismissItem(queue, id) {
  return queue.filter((item) => item.id !== id);
}

export function markSys(queue, id) {
  return queue.map((item) => (item.id === id ? { ...item, sys: true } : item));
}

export function settleSys(queue, id, sent) {
  return queue.map((item) => (item.id === id ? { ...item, sys: Boolean(sent), sysPending: false } : item));
}

// terminal-notifier 用 NSUserDefaults 读文本参数：它会对以 "\" 开头的值剥掉一个反斜杠，
// 所以给非空文本加一个 "\" 前缀，就能安全显示 "-"、"["、"{" 开头的文字。
export function escapeArg(text) {
  const value = String(text ?? "");
  return value ? `\\${value}` : "";
}

export function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'\\''`)}'`;
}

export function clickCommand(action, herdrApp) {
  if (!action?.name || !herdrApp) return "";
  const args = isObject(action.args) ? action.args : {};
  let command = `${shellQuote(herdrApp)} do ${shellQuote(action.name)}`;
  if (Object.keys(args).length > 0) command += ` ${shellQuote(JSON.stringify(args))}`;
  return command;
}

export function notifierArgs(item, { herdrApp = "", sound = false } = {}) {
  const title = item.title || "Herdr";
  const args = [];
  if (item.body) {
    args.push("-title", escapeArg(title), "-message", escapeArg(item.body));
  } else {
    // terminal-notifier 把空 -message 当成没传：没有正文时把标题放进正文
    args.push("-title", "", "-message", escapeArg(title));
  }
  if (item.group) args.push("-group", item.group);
  args.push("-activate", HERDR_BUNDLE_ID);
  const command = clickCommand(item.action, herdrApp);
  if (command) args.push("-execute", command);
  if (sound) args.push("-sound", "default");
  return args;
}

// terminal-notifier 不可用时的兜底（system notification 会显示为「脚本编辑器」）。
export function osascriptArgs(item) {
  const quote = (text) => `"${String(text).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
  const title = (item.title || "Herdr").replaceAll("\n", " ");
  const body = (item.body || item.title || "Herdr").replaceAll("\n", " ");
  return ["-e", `display notification ${quote(body)} with title ${quote(title)}`];
}
