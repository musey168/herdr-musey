// 会话归档（真归档）：快照目录、命令和 agent 会话 id，然后关掉终端释放内存；
// 需要时从左侧「已归档」恢复，终端回到原来的 space/tab，agent 用 `codex resume <id>` /
// `claude --resume <id>` 原地续上。
// 设计参考：yigitkonur/herdr-archive、yavuzhansarmaz/herdr-archive、francocalvo/herdr-settle。

import { View, div } from "gpui-kit";
import { checking, exec, run, spaces, agents, terminals, shared, setShared, nextCommand, notify, knownAgents, home } from "herdr";
import { sessionIdForTerminal } from "./lib/session.js";

const KEY = "musey.archive";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function items() {
  const v = shared(KEY);
  return Array.isArray(v) ? v : [];
}
function save(list) { setShared(KEY, list); }

// Remote ids look like "vps/t7"; labels on that machine are bare.
const bare = (id) => String(id ?? "").replace(/^[^/]+\//, "");
const shellQuote = (s) => (/^[A-Za-z0-9_./:=+@%,\-]+$/.test(s) ? s : `'${String(s).replace(/'/g, "'\\''")}'`);
const cmdline = (argv) => argv.map(shellQuote).join(" ");

const hcOn = (args, on) => (on ? exec("hc", args, { on }) : exec("hc", args));
const shOn = (script, on) => (on ? exec("sh", ["-c", script], { on }) : exec("sh", ["-c", script]));

async function getTerm(addr, on) {
  try {
    const r = await hcOn(["get", bare(addr)], on);
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
}

async function screenOf(addr, on) {
  try {
    return (await hcOn(["read", bare(addr)], on)).stdout ?? "";
  } catch {
    return "";
  }
}

// Codex 把当前会话 id 显示在状态行；对着 ~/.codex/sessions 里的文件核一下再用。
async function codexResume(addr, on) {
  // hooks 只写本机的 shared("hooks.sessions")，远端终端（vps/t7）对不上本机记录。
  const hooked = on ? null : sessionIdForTerminal(shared("hooks.sessions"), addr);
  if (hooked) return ["codex", "resume", hooked];
  const text = await screenOf(addr, on);
  const ids = [...new Set((text.match(UUID) ?? []).map((s) => s.toLowerCase()))].reverse();
  for (const id of ids) {
    const r = await shOn(`ls "$HOME"/.codex/sessions/*/*/*/*-${id}.jsonl >/dev/null 2>&1 && echo yes`, on).catch(() => null);
    if (r && r.code === 0 && r.stdout.trim() === "yes") return ["codex", "resume", id];
  }
  return null;
}

// Claude Code 的会话 id 在 ~/.claude/sessions/<pid>.json 里（yigitkonur/herdr-archive 的做法）。
async function claudeResume(info, on) {
  const pid = info?.foreground?.pid;
  if (!pid) return null;
  const r = await shOn(`cat "$HOME/.claude/sessions/${pid}.json" 2>/dev/null`, on).catch(() => null);
  let sessionId = null;
  try {
    const j = JSON.parse(r?.stdout ?? "");
    sessionId = j.sessionId ?? j.session_id ?? null;
  } catch {}
  if (!sessionId) return null;
  const chk = await shOn(`ls "$HOME"/.claude/projects/*/${sessionId}.jsonl >/dev/null 2>&1 && echo yes`, on).catch(() => null);
  if (chk && chk.code === 0 && chk.stdout.trim() === "yes") return ["claude", "--resume", sessionId];
  return ["claude", "--continue"];
}

// The agent's own start command, from Herdr's program table (e.g. ["codex"]).
async function agentRun(key, on) {
  if (!key) return null;
  try {
    const list = await knownAgents(on ? { on } : undefined);
    const a = list.find((x) => x.key === key);
    return a?.run?.length ? a.run : null;
  } catch {
    return null;
  }
}

async function archiveTab(tabId) {
  const space = spaces().find((s) => (s.tabs ?? []).some((t) => t.id === tabId));
  const tab = space?.tabs.find((t) => t.id === tabId);
  if (!space || !tab) return;
  const inTab = agents().filter((a) => a.tab === tabId);
  if (inTab.some((a) => a.status === "working" || a.status === "blocked")) {
    notify({ title: "先别归档", body: "这个会话还有 agent 在跑或等你确认，等它停下再归档。", level: "warning" });
    return;
  }
  const on = space.machine ?? null;
  const terms = terminals().filter((t) =>
    bare(t.labels?.["herdr.tab"]) === bare(tabId) && bare(t.labels?.["herdr.space"]) === bare(space.id));
  const panes = [];
  for (const t of terms) {
    const info = await getTerm(t.address, on);
    const ag = agents().find((a) => a.address === t.address);
    const appKey = ag?.program?.key ?? ag?.app ?? info?.status?.app ?? null;
    let resume = null;
    if (appKey === "codex") resume = await codexResume(t.address, on);
    else if (appKey === "claude-code" || appKey === "claude") resume = await claudeResume(info, on);
    if (!resume && appKey) resume = (await agentRun(ag?.program?.key ?? appKey, on)) ?? (info?.foreground?.argv?.length ? info.foreground.argv : null);
    panes.push({ cwd: info?.cwd ?? t.cwd ?? null, app: ag?.app ?? appKey ?? null, resume });
  }
  const item = {
    id: "ar" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    at: Date.now(),
    title: tab.named ? tab.name : (inTab[0]?.title || tab.name),
    spaceId: space.id, spaceName: space.name, spaceNamed: Boolean(space.named),
    tabId: tab.id, tabName: tab.name, tabNamed: Boolean(tab.named), tabIndex: tab.index,
    machine: on, cwd: space.folder, panes,
  };
  save([item, ...items()]);
  // Last: close for real (terminals die, RAM freed). If anything above failed the tab stays.
  run("tab.close", { id: tabId, confirmed: true });
  notify({ title: "已归档", body: `${item.title} · 点击撤销`, timeout: 5000, action: { name: `musey-archive.restore-${item.id}` } });
}

async function waitTab(spaceId, tabId, tries = 25) {
  for (let i = 0; i < tries; i++) {
    if (spaces().some((s) => s.id === spaceId && (s.tabs ?? []).some((t) => t.id === tabId))) return true;
    await exec("sleep", ["0.15"]);
  }
  return false;
}

async function restore(itemId) {
  const it = items().find((i) => i.id === itemId);
  if (!it) return;
  const on = it.machine ?? null;
  save(items().filter((i) => i.id !== itemId));
  const panes = it.panes?.length ? it.panes : [{ cwd: it.cwd, resume: null }];
  for (const p of panes) {
    let r;
    try {
      r = await hcOn(["run", "--bg", "--json", "--cwd", p.cwd || it.cwd || home(),
        "--label", `herdr.space=${bare(it.spaceId)}`, "--label", `herdr.tab=${bare(it.tabId)}`], on);
    } catch {
      continue;
    }
    let addr = null;
    try {
      addr = JSON.parse(r.stdout.trim().split("\n").pop()).address;
    } catch {}
    if (addr && p.resume?.length) {
      await exec("sleep", ["0.4"]);
      await hcOn(["send", bare(addr), cmdline(p.resume)], on).catch(() => {});
    }
  }
  await waitTab(it.spaceId, it.tabId);
  if (it.spaceNamed && it.spaceName) run("space.rename", { id: it.spaceId, name: it.spaceName });
  if (it.tabNamed && it.tabName) run("tab.rename", { id: it.tabId, name: it.tabName });
  try {
    if (Number(it.tabIndex) > 1) run("tab.move", { id: it.tabId, index: Number(it.tabIndex) });
  } catch {}
  run("space.select", { id: it.spaceId });
  run("tab.select", { id: it.tabId });
  notify({ title: "已恢复", body: it.title });
}

function discard(itemId) {
  save(items().filter((i) => i.id !== itemId));
}

export default class Archive extends View {
  init() {
    if (checking()) return;
    (async () => {
      for (;;) {
        let c;
        try {
          c = await nextCommand();
        } catch {
          return;
        }
        try {
          if (c.startsWith("archive-tab-")) await archiveTab(c.slice("archive-tab-".length));
          else if (c.startsWith("restore-")) await restore(c.slice("restore-".length));
          else if (c.startsWith("discard-")) discard(c.slice("discard-".length));
        } catch (e) {
          console.log(`musey-archive: ${c} failed: ${e?.message ?? e}`);
        }
      }
    })();
  }

  render() {
    return div();
  }
}
