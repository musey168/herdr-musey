// Pure helpers for the file panel: language by extension and bounded preview/editability.

export const LANG = {
  ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js",
  toml: "yaml", jsonc: "json", svelte: "html", vue: "html",
};

export const MAX_EDIT_CHARS = 400000;

export function languageFor(path) {
  const base = String(path ?? "").split(/[\\/]/).pop() || "";
  if (!base.includes(".")) return "txt";
  const ext = base.split(".").pop().toLowerCase();
  return LANG[ext] ?? ext;
}

export function preview(text, max = MAX_EDIT_CHARS) {
  const value = String(text ?? "");
  if (value.length <= max) return { value, truncated: false, editable: true };
  return { value: `${value.slice(0, max)}\n… （文件已截断）`, truncated: true, editable: false };
}
