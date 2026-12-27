// Better Alerts 切片：Herdr 自己发的「needs you」通知正文只有 space / tab 名；
// 读 agent 的终端屏幕，把它正在问的那句话补进通知 body。
// 抄自 munza/herdr-mods 的 better-alerts/words.js（Apache-2.0，见 SOURCE.md）；不依赖 herdr。

export const QUESTION_MAX = 140;

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;
// 行首行尾的框线、项目符号和光标。
const EDGES = /^[\s│┃║|╭╰>❯●○◆⏺•*\-]+|[\s│┃║|╮╯]+$/g;

// Herdr 自己发的「需要你」提醒（如 "Codex needs you"）——标题里带 needs you。
export function isNeedsYou(title) {
  return /needs you/i.test(String(title ?? ""));
}

function clean(line) {
  return line.replace(EDGES, "").replace(/\s+/g, " ").trim();
}

function cut(text, max = QUESTION_MAX) {
  if (text.length <= max) return text;
  const room = text.slice(0, max - 1);
  const word = room.lastIndexOf(" ");
  return `${(word > max / 2 ? room.slice(0, word) : room).replace(/[\s,;:.]+$/, "")}…`;
}

// 屏幕最下面那条以 ? 结尾的长行 → 它在问什么；没有就 null。
export function questionOf(screen) {
  const lines = String(screen ?? "").replace(ANSI, "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = clean(lines[i]);
    if (line.length > 3 && line.endsWith("?")) return cut(line);
  }
  return null;
}
