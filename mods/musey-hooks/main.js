// Codex hooks 事件接收（常驻 headless）：watchFolder 消费 data/musey-hooks/events.jsonl，
// 发 Stop / PermissionRequest / Interrupt / PostCompact 通知，把 session、token 用量和计划写到 shared("hooks.*")，
// 收到 SessionEnd 时自动 `codex archive <session_id>`（config.json 的 autoArchive 可关）。
import { View, div } from "gpui-kit";
import { agents, appHome, checking, exec, notify, props, setShared, shared, watchFolder, window } from "herdr";
import * as fs from "fs/promises";
import { ARCHIVE_TIMEOUT_MS, CONFIG_FILE, archiveArgs, autoArchiveEnabled, pickArchives } from "./lib/archive.js";
import { EVENTS_FILE, applyEvents, notificationFor, parseLines, stateFromShared } from "./lib/events.js";

const TICK = 10_000; // watchFolder 被回收或漏事件时的兜底
const CURSOR_KEY = "hooks.cursor";
const LAST_TS_KEY = "hooks.lastTs";
const ACTIVITY_MIN_INTERVAL_MS = 2_000; // 工具事件只改内存状态，最多每 2s 写一次 shared
const DIR = () => `${appHome()}/data/musey-hooks`;
const EVENTS = () => `${DIR()}/${EVENTS_FILE}`;
const CONFIG = () => `${DIR()}/${CONFIG_FILE}`;
const inForeground = () => {
  const w = window();
  return Boolean(w && w.active && w.visible);
};

const snap = (state) => ({
  sessions: JSON.stringify(state.sessions),
  usage: JSON.stringify(state.usage),
  plan: JSON.stringify(state.plan),
  plans: JSON.stringify(state.plans),
});

export default class Hooks extends View {
  init(_props, cx) {
    this.loaded = false; // 是否已从 shared / localStorage 恢复
    this.state = null; // { sessions, usage, plan, plans, seen, pending }
    this.offset = 0; // events.jsonl 已消费到的字符位置
    this.lastTs = 0; // 已处理过的最新事件时间戳，防止轮转/重启重放时重复通知或归档
    this.silent = false; // 首次跑或文件被截断时：只补状态，不补通知
    this.busy = false; // 防止 watch 与兜底 tick 同时消费
    this.published = null; // 上次写到 shared 的值，避免重复 setShared
    this.lastSessionsWrite = 0; // 上次写 hooks.sessions 的时间，用来节流工具活动
    this.dirtySessions = false; // 有节流掉的 sessions 改动待写
    this.archived = new Set(); // 已触发过自动归档的 session id
    this.archiveQueue = Promise.resolve(); // 归档串行执行，避免重复
    if (checking() || !props()?.headless) return; // 只有 headless 副本消费，避免多副本重复通知

    cx.spawn(async (cx) => {
      await fs.mkdir(DIR(), { recursive: true }).catch(() => {});
      await this.consume();
      for (;;) {
        try {
          await watchFolder(DIR());
        } catch {
          await this.consume();
          await cx.sleep(2000);
          continue;
        }
        await this.consume();
        cx.notify();
      }
    });

    cx.timer.every(TICK, (cx) => {
      if (checking()) return;
      cx.spawn(async () => {
        await this.consume();
        if (this.loaded && this.dirtySessions) this.publishSessions(true);
      });
      cx.notify();
    });
  }

  load() {
    this.loaded = true;
    this.state = stateFromShared(shared("hooks.sessions"), shared("hooks.usage"), shared("hooks.plan"), shared("hooks.plans"));
    this.published = snap(this.state);
    const stored = Number(localStorage.getItem(CURSOR_KEY));
    if (Number.isInteger(stored) && stored > 0) {
      this.offset = stored;
      this.lastTs = Number(localStorage.getItem(LAST_TS_KEY)) || 0;
    } else {
      this.silent = true; // 没有游标：历史事件只补状态，不补通知
    }
  }

  async consume() {
    if (this.busy) return;
    this.busy = true;
    try {
      if (!this.loaded) this.load();
      let text;
      try {
        text = await fs.readFile(EVENTS(), "utf8");
      } catch {
        return; // 还没有 hook 写过事件
      }
      let silent = this.silent;
      if (text.length < this.offset) {
        this.offset = 0;
        silent = true; // 文件被清掉或轮转：从头补状态，不补通知
        localStorage.setItem(CURSOR_KEY, "0");
      }
      if (text.length === this.offset) return;
      const rest = text.slice(this.offset);
      const end = rest.lastIndexOf("\n");
      if (end < 0) return; // 半截行，等 hook 写完
      const events = parseLines(rest.slice(0, end + 1));
      this.offset += end + 1;
      localStorage.setItem(CURSOR_KEY, String(this.offset));
      if (events.length) this.dispatch(events, silent);
    } catch {
      // 读盘失败（目录被删、权限等）：下次 watch 或兜底 tick 重试
    } finally {
      this.busy = false;
      this.silent = false; // 首次启动/截断那一次已消化（或还没事件），之后的事件正常通知
    }
  }

  dispatch(events, silent) {
    const result = applyEvents(this.state, events);
    this.state = result.state;
    let newest = this.lastTs;
    for (const event of events) {
      const ts = Number(event.ts);
      if (Number.isFinite(ts) && ts > newest) newest = ts;
    }
    if (!silent) {
      const fresh = events.filter((event) => {
        const ts = Number(event.ts);
        return !(Number.isFinite(ts) && ts > 0 && ts < this.lastTs);
      });
      for (const event of fresh) {
        const agent = event.terminal ? agents().find((item) => item.address === event.terminal) : null;
        const message = notificationFor(event, agent, Date.now(), inForeground());
        if (!message) continue;
        const action = agent ? { name: "agent.focus", args: { terminal: agent.address } } : undefined;
        notify({ ...message, timeout: 5000, ...(action ? { action } : {}) });
      }
      this.queueArchive(fresh); // 只对实时事件归档，首次补历史状态时不补归档
    }
    if (newest !== this.lastTs) {
      this.lastTs = newest;
      localStorage.setItem(LAST_TS_KEY, String(newest));
    }
    const current = snap(this.state);
    if (result.touched.has("sessions")) this.publishSessions(true);
    else if (result.touched.has("activity")) this.publishSessions(false);
    if (result.touched.has("usage") && current.usage !== this.published.usage) {
      this.published.usage = current.usage;
      setShared("hooks.usage", this.state.usage);
    }
    if (result.touched.has("plan")) {
      if (current.plan !== this.published.plan) {
        this.published.plan = current.plan;
        setShared("hooks.plan", this.state.plan);
      }
      if (current.plans !== this.published.plans) {
        this.published.plans = current.plans;
        setShared("hooks.plans", this.state.plans);
      }
    }
  }

  publishSessions(force) {
    if (!this.published) return;
    const current = JSON.stringify(this.state.sessions);
    if (current === this.published.sessions) {
      this.dirtySessions = false;
      return;
    }
    const now = Date.now();
    if (!force && now - this.lastSessionsWrite < ACTIVITY_MIN_INTERVAL_MS) {
      this.dirtySessions = true;
      return;
    }
    this.published.sessions = current;
    this.lastSessionsWrite = now;
    this.dirtySessions = false;
    setShared("hooks.sessions", this.state.sessions);
  }

  queueArchive(events) {
    this.archiveQueue = this.archiveQueue
      .then(async () => {
        const config = await fs.readFile(CONFIG(), "utf8").catch(() => null);
        const { ids, archived } = pickArchives(events, autoArchiveEnabled(config), this.archived);
        this.archived = archived;
        for (const id of ids) {
          try {
            const result = await exec("codex", archiveArgs(id), { timeout: ARCHIVE_TIMEOUT_MS });
            if (result.code !== 0) {
              console.log(`musey-hooks: 自动归档 ${id} 失败（exit ${result.code}）：${(result.stderr ?? "").trim()}`);
            }
          } catch (error) {
            console.log(`musey-hooks: 自动归档 ${id} 失败：${error?.message ?? error}`); // 失败不重试
          }
        }
      })
      .catch(() => {}); // 队列不因意外错误断掉
  }

  render() {
    return div();
  }
}
