// GitHub issue 的纯逻辑（不 import herdr），musey-issues 用。
// 抄用自 stefanoginella/herdr-powertools 的 issues 面板（Apache-2.0，见 SOURCE.md）：
// 取「按状态分组 / 优先级 / 搜索 / 起 agent」的最小切片，去掉 GraphQL 的 blockedBy、
// sub-issue 关系和写 GitHub 的操作（本面板只读）。

export const FLOW_LABEL = { progress: "进行中", ready: "可开始", blocked: "被阻塞" };
export const FLOW_ORDER = ["progress", "ready", "blocked"];

// 优先级词的常见写法，下标即优先级（0 最急）。
const PRIORITY_WORDS = [
  ["critical", "urgent", "blocker", "highest", "critical-urgent"],
  ["high", "important", "major", "important-soon"],
  ["medium", "normal", "moderate", "mid", "important-longterm"],
  ["low", "lowest", "minor", "trivial", "backlog", "someday"],
];

// 一个 label 表示的优先级：0（最急）到 3，或 null。
// 认 P0–P3、priority:P1、priority/high、high priority、priority: critical 等写法。
export function priorityOf(name) {
  const s = String(name ?? "").trim().toLowerCase();
  if (!s) return null;
  const direct = /^p([0-3])(?![a-z0-9.])/.exec(s);
  if (direct) return Math.min(3, Number(direct[1]));
  const m = /(?:priority|prio)\b\s*[:/_-]?\s*([a-z0-9-]+)/.exec(s);
  const word = m ? m[1] : s.replace(/\s*priority$/, "").trim();
  const n = /^p?([0-3])$/.exec(word);
  if (n) return Math.min(3, Number(n[1]));
  const k = PRIORITY_WORDS.findIndex((words) => words.includes(word));
  return k < 0 ? null : k;
}

// `gh repo view --json url` 的输出 → owner/name（非 github.com 带 host），或 null。
export function parseRepoUrl(url) {
  const m = /^https?:\/\/([^/\s]+)\/([^/\s]+\/[^/\s]+?)\/?$/.exec(String(url ?? "").trim());
  if (!m) return null;
  const [, host, repo] = m;
  return host === "github.com" ? repo : `${host}/${repo}`;
}

export const labelNames = (issue) =>
  (Array.isArray(issue?.labels) ? issue.labels : []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);

// 按 label 判断粗略的状态：被阻塞 / 进行中 / 可开始。
export function flowOf(issue) {
  const labels = labelNames(issue);
  if (labels.some((l) => /(^|[^a-z])(blocked|waiting|on[- ]hold)([^a-z]|$)/i.test(l))) return "blocked";
  if (labels.some((l) => /(^|[^a-z])(in[- ]?progress|wip|doing|started)([^a-z]|$)/i.test(l))) return "progress";
  return "ready";
}

// `gh issue list --json number,title,body,url,labels,assignees,comments,updatedAt` 的一项 → 内部结构。
export function normalizeIssue(raw) {
  const labels = labelNames(raw);
  let priority = null;
  for (const label of labels) {
    const p = priorityOf(label);
    if (p != null && (priority == null || p < priority)) priority = p;
  }
  const updatedAt = Date.parse(raw?.updatedAt);
  return {
    number: Number(raw?.number) || 0,
    title: String(raw?.title ?? "").trim() || "（无标题）",
    body: String(raw?.body ?? ""),
    url: String(raw?.url ?? ""),
    labels,
    assignees: (Array.isArray(raw?.assignees) ? raw.assignees : [])
      .map((a) => (typeof a === "string" ? a : a?.login))
      .filter(Boolean),
    comments: Array.isArray(raw?.comments) ? raw.comments.length : Number(raw?.comments) || 0,
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
    priority,
    flow: flowOf({ labels }),
  };
}

export function normalizeIssues(raws) {
  return (Array.isArray(raws) ? raws : []).map(normalizeIssue).filter((i) => i.number > 0);
}

// 搜索：每个词都要出现在标题、label、编号或 assignee 里；`#12` 按编号前缀找。
export function matchesQuery(issue, query) {
  const words = String(query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [
    String(issue.number),
    `#${issue.number}`,
    issue.title,
    ...issue.labels,
    ...issue.assignees,
    ...issue.assignees.map((a) => `@${a}`),
  ]
    .join(" ")
    .toLowerCase();
  return words.every((w) => (w.startsWith("#") && /^#\d+$/.test(w) ? String(issue.number).startsWith(w.slice(1)) : hay.includes(w)));
}

export function searchIssues(issues, query) {
  return (Array.isArray(issues) ? issues : []).filter((i) => matchesQuery(i, query));
}

// 同组内：优先级高的在前（没有的排后），再按最近更新，再按编号。
export function compareIssues(a, b) {
  const pa = a.priority == null ? 9 : a.priority;
  const pb = b.priority == null ? 9 : b.priority;
  if (pa !== pb) return pa - pb;
  if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
  return b.number - a.number;
}

export function groupIssues(issues) {
  const list = Array.isArray(issues) ? issues : [];
  return FLOW_ORDER.map((flow) => ({
    flow,
    label: FLOW_LABEL[flow],
    items: list.filter((i) => i.flow === flow).sort(compareIssues),
  })).filter((g) => g.items.length > 0);
}

// 交给 agent 的 prompt：说清是哪个 issue、在哪、正文，以及关闭 issue 要人确认。
export function issuePrompt(repo, issue) {
  const lines = [`处理 GitHub issue #${issue.number}：${issue.title}`];
  if (issue.url) lines.push(issue.url);
  const body = issue.body.trim();
  if (body) lines.push("", body.length > 4000 ? `${body.slice(0, 4000)}…` : body);
  lines.push("", `repo：${repo || "（未知）"}`, "做完请简述结果。不要替我关闭 issue。");
  return lines.join("\n");
}

// "5 分钟前" / "3 小时前" / "2 天前"。
export function ageLabel(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const diff = Math.max(0, now - ms);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return `${Math.floor(days / 30)} 个月前`;
}
