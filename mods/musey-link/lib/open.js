// 终端文件链接 → 系统打开命令。纯函数，`node --test` 能直接跑。

export function normalizeLinkPath(path, cwd, homeDir = null) {
  if (typeof path !== "string") return null;
  let p = path.trim();
  if (!p) return null;
  if (homeDir) {
    const home = homeDir.replace(/\/+$/, "");
    if (p === "~") return home;
    if (p.startsWith("~/")) p = `${home}${p.slice(1)}`;
  }
  if (p === "~" || p.startsWith("~/")) return null; // 没有 home 可展开，交给 Herdr 默认
  if (p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p)) return p;
  if (typeof cwd === "string" && cwd.startsWith("/")) {
    return `${cwd.replace(/\/+$/, "")}/${p.replace(/^\.\//, "")}`;
  }
  return null;
}

export function openerFor(platform) {
  if (platform === "windows") return { command: "cmd", args: ["/c", "start", ""] };
  if (platform === "linux") return { command: "xdg-open", args: [] };
  if (platform === "macos" || platform == null) return { command: "open", args: [] };
  return null;
}

export function failureMessage(result, path) {
  const firstLine = (text) =>
    String(text ?? "")
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) ?? "";
  const detail = result instanceof Error
    ? firstLine(result.message)
    : firstLine(result?.stderr) || firstLine(result?.stdout);
  return detail ? detail.slice(0, 160) : `打不开 ${path}`;
}
