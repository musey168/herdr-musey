// 项目自己的 TODO.md：解析未完成条目、和待办对账、勾选回写。
// 抄用 herunan/herdr-over9k 的 over9k-todo（MIT，见 SOURCE.md）：
// `fileItems()` 的解析和 `todo-cross.py` 的勾选逻辑，取最小切片（只处理勾选，不新建/删除行）。

export const TODO_NAMES = ["TODO.md", "todo.md", "Todo.md", "TODO", "TODO.txt", "docs/TODO.md"];
export const MAX_MD_ITEMS = 40;

const BOX_LINE = /^(\s*(?:[-*+]|\d+\.)\s+)\[( |x|X)\]\s+(.*)$/;
const BOX_ANY = /^\s*(?:[-*+]|\d+\.)\s+\[[ xX]\]/;
const BULLET = /^\s*(?:[-*+]|\d+\.)\s+(.+)$/;

// 去掉粗体、代码标记和链接目标，用来对账（和 over9k 的 clean 一样）。
export function cleanMd(text) {
  return String(text ?? "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .trim();
}

// 未完成的条目：有 checkbox 的只取 "- [ ] …"（已勾的不算）；没有 checkbox 的每条 bullet 都算。
export function parseTodoMd(text) {
  const lines = String(text ?? "").split("\n");
  const boxes = lines.some((line) => BOX_ANY.test(line));
  const out = [];
  for (const line of lines) {
    const m = boxes ? /^\s*(?:[-*+]|\d+\.)\s+\[ \]\s+(.+)$/.exec(line) : BULLET.exec(line);
    if (!m) continue;
    const item = cleanMd(m[1]);
    if (!item || /^~~.*~~$/.test(m[1].trim()) || item.length >= 300) continue;
    if (out.includes(item)) continue;
    out.push(item);
    if (out.length >= MAX_MD_ITEMS) break;
  }
  return out;
}

// 待办里还没有的 TODO.md 条目。
export function suggestions(store, items) {
  const have = new Set((store?.tasks ?? []).map((t) => cleanMd(t.title).toLowerCase()));
  return (items ?? []).filter((item) => !have.has(cleanMd(item).toLowerCase()));
}

// 把 TODO.md 里文字是 title 的 checkbox 行勾上 / 取消；没这一行或状态没变就返回 null。
export function setDone(text, title, done) {
  const want = cleanMd(title).toLowerCase();
  const lines = String(text ?? "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = BOX_LINE.exec(lines[i]);
    if (!m || cleanMd(m[3]).toLowerCase() !== want) continue;
    const mark = done ? "x" : " ";
    if (m[2] === mark) return null;
    lines[i] = `${m[1]}[${mark}] ${m[3]}`;
    return lines.join("\n");
  }
  return null;
}
