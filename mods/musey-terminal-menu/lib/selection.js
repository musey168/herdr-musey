// 从终端 selection + terminalRows 的行数据拼出文本。纯函数，`node --test` 能直接跑。
// 端点都是含端点的零基 cell：start 是锚点，end 是移动端，可能在前。
// 行数据来自 herdr.terminalRows：cells 里宽字符占两列（wide: true），空格子 text 是 ""。

function tidy(text) {
  return String(text ?? "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

export function selectionBounds(sel) {
  const a = sel?.start;
  const b = sel?.end;
  if (!a || !b) return null;
  if (![a.row, a.col, b.row, b.col].every(Number.isFinite)) return null;
  const start = { row: Math.max(0, a.row), col: Math.max(0, a.col) };
  const end = { row: Math.max(0, b.row), col: Math.max(0, b.col) };
  if (start.row < end.row || (start.row === end.row && start.col <= end.col)) return { start, end };
  return { start: end, end: start };
}

// 一行 cells → 文本；只取 [fromCol, toCol] 覆盖到的字符。
export function rowText(cells, fromCol = 0, toCol = Infinity) {
  let out = "";
  let col = 0;
  for (const cell of Array.isArray(cells) ? cells : []) {
    const width = cell?.wide ? 2 : 1;
    const last = col + width - 1;
    if (last >= fromCol && col <= toCol) out += cell?.text ?? "";
    col += width;
  }
  return out;
}

// 软换行（wrapped）的行之间不插换行。
function join(rows) {
  let out = "";
  for (let i = 0; i < rows.length; i++) {
    out += rowText(rows[i]?.cells);
    if (i < rows.length - 1 && !rows[i]?.wrapped) out += "\n";
  }
  return out;
}

// 选中范围（rows 是 selectionRows 读回来的那几行）→ 文本。
export function selectionText(rows, startCol, endCol) {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  let out = "";
  for (let i = 0; i < rows.length; i++) {
    const first = i === 0;
    const last = i === rows.length - 1;
    out += rowText(rows[i]?.cells, first ? startCol : 0, last ? endCol : Infinity);
    if (!last && !rows[i]?.wrapped) out += "\n";
  }
  return tidy(out);
}

// 一整屏 / 一段行 → 文本（没有选区时的兜底）。
export function rowsText(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return "";
  return tidy(join(rows));
}

// 屏幕兜底最多读多少行。
export const SCREEN_LINES = 60;
