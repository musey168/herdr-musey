// magpie 的数据口：跑 magpie 命令行，解析成分组树与当前路由状态。
import { exec, home } from "herdr";
import { parseGroups, buildTree } from "./parse.js";

const BIN = "magpie";
const LIVE_WINDOW_MS = 60_000;
const LOG_TAIL_BYTES = 60_000;

async function magpie(args, timeout = 20_000) {
  const r = await exec(BIN, args, { timeout });
  if (r.code !== 0) {
    throw new Error(`magpie ${args.join(" ")} 退出码 ${r.code}：${(r.stderr || "").trim()}`);
  }
  return r.stdout ?? "";
}

// group/hindsight -> hindsight，auto/deepseek-flash -> auto-deepseek-flash
export function bareId(id) {
  if (id.startsWith("auto/")) return "auto-" + id.slice("auto/".length);
  return id.replace(/^group\//, "");
}

export async function loadGroups() {
  const groups = parseGroups(await magpie(["groups"]));
  // 一个分组读不出来（服务商刚下线之类），不该把整棵树拖垮。
  return buildTree(groups, async (id) => {
    try {
      return await magpie(["group", bareId(id)]);
    } catch (e) {
      return `  ${id}  ${id}\n  error  ${String(e?.message ?? e)}`;
    }
  });
}

// magpie 记下每次请求走过的路：~/.config/magpie/routing/<今天>.jsonl 的末尾几行。
// 正在跑的请求让界面上的成员闪一下（magpie 界面里的 rtlive 动画）。
export async function loadLive() {
  const active = new Set();
  let inflight = 0;
  try {
    const dir = await dataDir();
    const file = `${dir}/routing/${today()}.jsonl`;
    const tail = await exec("tail", ["-c", String(LOG_TAIL_BYTES), file], { timeout: 5_000 });
    if (tail.code !== 0) return { active, inflight };
    const now = Date.now();
    for (const line of (tail.stdout ?? "").split("\n")) {
      if (!line.trim()) continue;
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      const at = Date.parse(rec.time ?? "");
      if (!at || now - at > LIVE_WINDOW_MS) continue;
      if (!rec.done) inflight += 1;
      for (const o of rec.order ?? []) {
        if (o.provider && o.model) active.add(`${o.provider}/${o.model}`);
        else if (o.provider) active.add(o.provider);
      }
      if (rec.provider && rec.model) active.add(`${rec.provider}/${rec.model}`);
    }
  } catch {
    // 读不到路由日志时只是没有活跃标记，界面照常用。
  }
  return { active, inflight };
}

async function dataDir() {
  const out = await magpie(["data"], 10_000);
  const m = /^files:\s*(\S+)/m.exec(out);
  return m ? m[1] : `${home()}/.config/magpie`;
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export async function loadRouting() {
  const [roots, live] = await Promise.all([loadGroups(), loadLive()]);
  return { roots, active: live.active, inflight: live.inflight };
}
