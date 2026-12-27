// 终端里 Ctrl/Cmd 点文件路径：交给系统默认程序打开（macOS `open`，Linux `xdg-open`，
// Windows `start`）。远端、解析不出或非本地路径返回 "pass"，交回 Herdr 默认处理。
import { exec, home, notify, window } from "herdr";
import { failureMessage, normalizeLinkPath, openerFor } from "./lib/open.js";

export async function handleLink({ link, source } = {}) {
  if (!link || link.kind !== "file") return "pass";
  const path = normalizeLinkPath(link.path, source?.cwd, home());
  const opener = openerFor(window()?.platform);
  if (!path || !opener) return "pass";
  try {
    const result = await exec(opener.command, [...opener.args, path], { timeout: 10000 });
    if (result.code === 0) return "handled";
    notify({ title: "打不开这个文件", body: failureMessage(result, path), level: "warning" });
    return "handled";
  } catch (e) {
    notify({ title: "打不开这个文件", body: failureMessage(e, path), level: "warning" });
    return "handled";
  }
}
