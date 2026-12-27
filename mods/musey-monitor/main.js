// 来源：pi-roam-plugins/pi-roam-monitor（MIT © 2026 musey）—— 把 Pi Roam 的「监控」面板
// 移植成 Herdr mod：本机硬件 + 阿里云 Token Plan 配额与用量统计。只盯这一台 Mac，
// 不连其他服务器；本机 10 秒、Token Plan 5 分钟、储存空间构成 15 分钟采样。
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  agents,
  appHome,
  checking,
  exec,
  home,
  layout,
  panes,
  readTextFile,
  run,
  setShared,
  shared,
  terminals,
  theme,
  window,
} from "herdr";
import { sampleTokenPlan, sampleUsageStats } from "./lib/aliyun.js";
import {
  codexHealthLevel,
  formatAppServerSummary,
  formatAuthSummary,
  formatRolloutSummary,
  formatThreadsDetail,
  formatThreadsSummary,
  sampleCodexHealth,
} from "./lib/codex-health.js";
import { collectDiskBreakdown } from "./lib/disk.js";
import { hookUsageSummary } from "./lib/hook-usage.js";
import {
  formatBucketLabel,
  formatBytes,
  formatClock,
  formatCount,
  formatDecimalGB,
  formatDuration,
  formatLatency,
  formatMilliwatts,
  formatPercent,
  formatReset,
  formatTokens,
  formatWholePercent,
} from "./lib/format.js";
import {
  DISK_CRITICAL,
  DISK_WARN,
  levelFor,
  overallHealth,
  tokenPlanHealth,
  USAGE_CRITICAL,
  USAGE_WARN,
  worst,
} from "./lib/health.js";
import { sampleLocal } from "./lib/local.js";
import { TOOL_CODES } from "./lib/usage.js";

const MOD = "musey-monitor";
const LOCAL_INTERVAL_MS = 10_000;
const CODEX_INTERVAL_MS = 3_000;
const TOKEN_PLAN_INTERVAL_MS = 300_000;
const TOKEN_PLAN_RETRY_MS = 30_000;
const CODEX_HEALTH_INTERVAL_MS = 1_800_000;
const DISK_INTERVAL_MS = 900_000;
const TICK_MS = 2_000;
const PANELS = ["files", "changes", "monitor", "codex", "timeline", "scheduler", "todos", "approvals", "issues"];
const HEALTH_WORD = { ok: "正常", warn: "警告", critical: "严重" };
const CODEX_WARN = 80;
const CODEX_CRITICAL = 95;
const CODEX_STATE_LABEL = {
  starting: "启动中",
  ready: "空闲",
  working: "正在工作",
  waiting: "等待中",
  thinking: "思考中",
  idle: "空闲",
  blocked: "需要处理",
  done: "已完成",
};
const DISK_LABEL = {
  documents: "文稿",
  applications: "应用程序",
  developer: "开发者",
  trash: "废纸篓",
  systemData: "系统数据",
  macos: "macOS",
};
const TOOL_LABEL = {
  code_interpreter_count: "代码解释器",
  i2i_search_count: "图搜图",
  t2i_search_count: "文搜图",
  web_extractor_count: "网页抓取",
  web_search_count: "网页搜索",
};

const EMPTY_LOCAL = {
  updatedAt: 0,
  error: null,
  hostname: "",
  osVersion: "",
  uptimeSeconds: null,
  cpuCores: 0,
  cpuPercent: null,
  memUsedBytes: 0,
  memTotalBytes: 0,
  memPercent: 0,
  swapUsedBytes: null,
  swapTotalBytes: null,
  gpuActivePercent: null,
  gpuPowerMw: null,
  health: "ok",
};
const EMPTY_CODEX = {
  updatedAt: 0,
  error: null,
  activeTargets: 0,
  focusedTerminal: null,
  selectedTerminal: null,
  sessions: [],
  selected: null,
};
const EMPTY_DISK = { updatedAt: 0, error: null, name: "", totalBytes: 0, usedBytes: 0, freeBytes: 0, categories: [] };
const EMPTY_TOKEN_PLAN = { updatedAt: 0, error: null, percent: null, resetAt: null, hasQuotaData: null };
const EMPTY_CODEX_HEALTH = {
  updatedAt: 0,
  error: null,
  overallStatus: null,
  codexVersion: null,
  rollouts: { files: null, bytes: null },
  threads: {
    status: null,
    issueCount: null,
    missingActiveRows: null,
    staleRows: null,
    scanErrors: null,
  },
  appServer: { status: null, detail: null },
  auth: { status: null, mode: null },
};
const EMPTY_USAGE = {
  updatedAt: 0,
  error: null,
  totalTokens: 0,
  inputTokens: 0,
  cachedTokens: 0,
  outputTokens: 0,
  imageTokens: 0,
  cacheHitPercent: null,
  callCount: 0,
  callSuccessCount: 0,
  callFailedCount: 0,
  callSuccessPercent: null,
  avgCallDurationMs: 0,
  buckets: [],
  toolHours: [],
  toolTotal: 0,
};

const message = (e) => (e instanceof Error ? e.message : String(e));

const healthFor = (local, disk) => {
  let health = local.health;
  if (disk.totalBytes > 0)
    health = worst(health, levelFor((disk.usedBytes / disk.totalBytes) * 100, DISK_WARN, DISK_CRITICAL));
  if (local.error !== null || disk.error !== null) health = worst(health, "warn");
  return health;
};

/** 这个 mod 的块现在是否真的画在窗口里（栈只认激活的那一项，隐藏的祖先不算）。 */
function shownIn(node, mod) {
  if (!node || typeof node !== "object" || node.hidden) return false;
  if (node.content?.mod === mod) return true;
  if (!Array.isArray(node.children)) return false;
  if (node.type === "stack") {
    const active = node.children.find((child) => child.id === node.active) ?? node.children[0];
    return shownIn(active, mod);
  }
  return node.children.some((child) => shownIn(child, mod));
}

const toneFor = (level, t) =>
  level === "critical" ? (t.ansi1 ?? t.blocked) : level === "warn" ? (t.ansi3 ?? t.done) : (t.ansi2 ?? t.working);

const diskColor = (key, t) =>
  ({
    documents: t.ansi4,
    applications: t.ansi5,
    developer: t.ansi6,
    trash: t.ansi3,
    systemData: t.ansi2,
    macos: t.dim,
  })[key] ?? t.muted;

const toolColor = (tool, t) =>
  ({
    code_interpreter_count: t.ansi2,
    i2i_search_count: t.ansi1,
    t2i_search_count: t.foreground,
    web_extractor_count: t.ansi4,
    web_search_count: t.ansi3,
  })[tool] ?? t.ansi6;

export default class Monitor extends View {
  init(_props, cx) {
    this.local = null;
    this.codex = null;
    this.disk = null;
    this.tokenPlan = null;
    this.codexHealth = null;
    this.usage = null;
    this.localAt = 0;
    this.codexAt = 0;
    this.codexSelectedTerminal = null;
    this.diskAt = 0;
    this.tokenPlanAt = 0;
    this.codexHealthAt = 0;
    this.usageAt = 0;
    this.samplingLocal = false;
    this.samplingCodex = false;
    this.samplingDisk = false;
    this.samplingTokenPlan = false;
    this.samplingCodexHealth = false;
    this.samplingUsage = false;
    this.refreshing = false;
    this.wasShown = false;
    if (!checking()) {
      const panels = shared("workspace.panels");
      if (JSON.stringify(panels) !== JSON.stringify(PANELS)) setShared("workspace.panels", PANELS);
    }
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    this.tick(cx);
  }

  shown() {
    const w = window();
    if (w !== null && !w.visible) return false;
    return shownIn(layout(), MOD);
  }

  tick(cx) {
    if (checking()) return;
    const now = Date.now();
    if (!this.shown()) {
      this.wasShown = false;
      return;
    }
    if (!this.wasShown) {
      this.wasShown = true;
      this.localAt = 0;
      this.codexAt = 0;
      this.tokenPlanAt = 0;
      this.usageAt = 0;
      // Codex 健康要跑 codex doctor（约 10 秒），不随面板显示重置，按 30 分钟缓存复用。
    }
    if (!this.samplingLocal && now - this.localAt >= LOCAL_INTERVAL_MS) this.sampleLocalNow(cx);
    if (!this.samplingCodex && now - this.codexAt >= CODEX_INTERVAL_MS) this.sampleCodexNow(cx);
    if (!this.samplingDisk && now - this.diskAt >= DISK_INTERVAL_MS) this.sampleDiskNow(cx);
    if (!this.samplingTokenPlan && now - this.tokenPlanAt >= TOKEN_PLAN_INTERVAL_MS) this.sampleTokenPlanNow(cx);
    if (!this.samplingUsage && now - this.usageAt >= TOKEN_PLAN_INTERVAL_MS) this.sampleUsageNow(cx);
    if (!this.samplingCodexHealth && now - this.codexHealthAt >= CODEX_HEALTH_INTERVAL_MS)
      this.sampleCodexHealthNow(cx);
  }

  async fetchLocal() {
    try {
      this.local = await sampleLocal(exec);
    } catch (e) {
      const error = message(e);
      this.local = this.local ? { ...this.local, error } : { ...EMPTY_LOCAL, error };
    }
  }

  async fetchDisk() {
    try {
      const reading = await collectDiskBreakdown(exec, home());
      this.disk = { updatedAt: Date.now(), error: null, ...reading };
    } catch (e) {
      const error = message(e);
      this.disk = this.disk ? { ...this.disk, error } : { ...EMPTY_DISK, error };
    }
  }

  async fetchCodex() {
    const terminalByAddress = new Map(terminals().map((terminal) => [terminal.address, terminal]));
    const paneById = new Map(panes().map((pane) => [pane.pane, pane]));
    const targets = [];
    for (const agent of agents()) {
      if (String(agent.app ?? "").toLowerCase() !== "codex") continue;
      if (terminalByAddress.get(agent.address)?.parent) continue;
      targets.push({
        terminal: agent.address,
        focused: agent.focused,
        title: agent.title,
        cwd: paneById.get(agent.pane)?.cwd ?? null,
        status: agent.status,
      });
    }

    const focused = targets.find((target) => target.focused);
    if (focused) this.codexSelectedTerminal = focused.terminal;
    if (
      this.codexSelectedTerminal &&
      !targets.some((target) => target.terminal === this.codexSelectedTerminal)
    ) {
      this.codexSelectedTerminal = null;
    }

    if (targets.length === 0) {
      this.codex = {
        ...EMPTY_CODEX,
        updatedAt: Date.now(),
      };
      return;
    }

    const script = `${appHome()}/mods/musey-monitor/lib/codex_context.py`;
    const args = [
      "-u",
      script,
      "--app-home",
      appHome(),
      "--targets-json",
      JSON.stringify(targets),
      "--selected-terminal",
      this.codexSelectedTerminal ?? "",
    ];
    let result;
    try {
      result = await exec("python3", args, { timeout: 6000 });
    } catch (error) {
      throw new Error(message(error));
    }
    if (result.code !== 0) {
      throw new Error((result.stderr || "").trim() || `python3 退出码 ${result.code}`);
    }
    const lines = result.stdout.trim().split(/\r?\n/);
    const parsed = JSON.parse(lines[lines.length - 1] ?? "");
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.sessions)) {
      throw new Error("Codex 上下文采集结果无效");
    }
    this.codex = parsed;
    if (parsed.selectedTerminal) this.codexSelectedTerminal = parsed.selectedTerminal;
  }

  async fetchTokenPlan() {
    try {
      this.tokenPlan = await sampleTokenPlan(exec);
    } catch (e) {
      const error = message(e);
      this.tokenPlan = this.tokenPlan ? { ...this.tokenPlan, error } : { ...EMPTY_TOKEN_PLAN, error };
      this.tokenPlanAt = Date.now() - TOKEN_PLAN_INTERVAL_MS + TOKEN_PLAN_RETRY_MS;
    }
  }

  async fetchUsage() {
    try {
      this.usage = await sampleUsageStats({ readTextFile, homeDir: home(), exec });
    } catch (e) {
      const error = message(e);
      this.usage = this.usage ? { ...this.usage, error } : { ...EMPTY_USAGE, error };
      this.usageAt = Date.now() - TOKEN_PLAN_INTERVAL_MS + TOKEN_PLAN_RETRY_MS;
    }
  }

  async fetchCodexHealth() {
    try {
      this.codexHealth = await sampleCodexHealth(exec, home());
    } catch (e) {
      const error = message(e);
      this.codexHealth = this.codexHealth ? { ...this.codexHealth, error } : { ...EMPTY_CODEX_HEALTH, error };
    }
  }

  sampleLocalNow(cx) {
    this.samplingLocal = true;
    this.localAt = Date.now();
    cx.spawn(async (cx) => {
      await this.fetchLocal();
      this.samplingLocal = false;
      cx.notify();
    });
  }

  sampleCodexNow(cx) {
    this.samplingCodex = true;
    this.codexAt = Date.now();
    cx.spawn(async (cx) => {
      try {
        await this.fetchCodex();
      } catch (error) {
        const text = message(error);
        this.codex = this.codex
          ? { ...this.codex, error: text }
          : { ...EMPTY_CODEX, updatedAt: Date.now(), error: text };
      }
      this.samplingCodex = false;
      cx.notify();
    });
  }

  sampleDiskNow(cx) {
    this.samplingDisk = true;
    this.diskAt = Date.now();
    cx.spawn(async (cx) => {
      await this.fetchDisk();
      this.samplingDisk = false;
      cx.notify();
    });
  }

  sampleTokenPlanNow(cx) {
    this.samplingTokenPlan = true;
    this.tokenPlanAt = Date.now();
    cx.spawn(async (cx) => {
      await this.fetchTokenPlan();
      this.samplingTokenPlan = false;
      cx.notify();
    });
  }

  sampleUsageNow(cx) {
    this.samplingUsage = true;
    this.usageAt = Date.now();
    cx.spawn(async (cx) => {
      await this.fetchUsage();
      this.samplingUsage = false;
      cx.notify();
    });
  }

  sampleCodexHealthNow(cx) {
    this.samplingCodexHealth = true;
    this.codexHealthAt = Date.now();
    cx.spawn(async (cx) => {
      await this.fetchCodexHealth();
      this.samplingCodexHealth = false;
      cx.notify();
    });
  }

  refreshNow(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    this.tokenPlanAt = Date.now();
    this.usageAt = Date.now();
    cx.notify();
    cx.spawn(async (cx) => {
      await Promise.all([
        this.fetchCodex().catch((error) => {
          const text = message(error);
          this.codex = this.codex
            ? { ...this.codex, error: text }
            : { ...EMPTY_CODEX, updatedAt: Date.now(), error: text };
        }),
        this.fetchTokenPlan(),
        this.fetchUsage(),
      ]);
      this.refreshing = false;
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const local = this.local ?? EMPTY_LOCAL;
    const codex = this.codex ?? EMPTY_CODEX;
    const disk = this.disk ?? EMPTY_DISK;
    const plan = this.tokenPlan ?? EMPTY_TOKEN_PLAN;
    const codexHealth = this.codexHealth ?? EMPTY_CODEX_HEALTH;
    const usage = this.usage ?? EMPTY_USAGE;
    const hookUsage = shared("hooks.usage");
    const localLevel = healthFor(local, disk);
    const health = overallHealth({
      localHealth: localLevel,
      localError: local.error,
      diskError: disk.error,
      tokenPlanError: plan.error,
      usageError: usage.error,
      tokenPlanPercent: plan.percent,
    });
    return v_flex()
      .id("musey-monitor")
      .size_full()
      .min_h(0)
      .rounded(10)
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .text_color(t.foreground)
      .text_size(13)
      .child(this.header(t, local, disk, plan, usage, health))
      .child(
        v_flex()
          .id("musey-monitor-body")
          .flex_1()
          .min_h(0)
          .p(10)
          .gap(8)
          .overflow_y_scrollbar()
          .child(this.localBlock(t, local, disk))
          .child(this.codexBlock(t, codex, hookUsage))
          .child(this.codexHealthBlock(t, codexHealth))
          .child(this.tokenPlanBlock(t, plan, usage)),
      );
  }

  header(t, local, disk, plan, usage, health) {
    const times = [];
    if (local.updatedAt > 0) times.push(`本机 ${formatClock(local.updatedAt)}`);
    if (disk.updatedAt > 0) times.push(`磁盘 ${formatClock(disk.updatedAt)}`);
    if (plan.updatedAt > 0) times.push(`Token Plan ${formatClock(plan.updatedAt)}`);
    if (usage.updatedAt > 0) times.push(`用量统计 ${formatClock(usage.updatedAt)}`);
    const waiting = local.updatedAt === 0 && plan.updatedAt === 0 && usage.updatedAt === 0;
    return h_flex()
      .h(42)
      .flex_none()
      .px(14)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(div().font_semibold().child("监控"))
      .child(
        div()
          .px(6)
          .rounded(8)
          .text_size(10.5)
          .bg(t.raised)
          .text_color(waiting ? t.dim : toneFor(health, t))
          .child(waiting ? "正在采集…" : HEALTH_WORD[health]),
      )
      .child(div().flex_1())
      .child(div().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(times.join(" · ")));
  }

  stale(t, error, updatedAt) {
    if (error === null || error === undefined) return null;
    const text = updatedAt > 0 ? `数据过期：${error}（上次成功 ${formatClock(updatedAt)}）` : `数据过期：${error}`;
    return div().text_size(11).text_color(t.ansi3).child(text);
  }

  fact(t, label, value) {
    return h_flex()
      .gap(4)
      .flex_none()
      .child(div().text_size(10.5).text_color(t.dim).child(label))
      .child(div().text_size(11.5).text_color(t.foreground).child(value));
  }

  measure(t, label, valueText, percent, tone) {
    const pct = Math.min(100, Math.max(0, percent ?? 0));
    return v_flex()
      .gap(3)
      .child(
        h_flex()
          .items_center()
          .gap(6)
          .child(div().text_size(11.5).text_color(t.muted).child(label))
          .child(div().flex_1())
          .child(div().text_size(11.5).text_color(t.foreground).child(valueText)),
      )
      .child(
        div()
          .h(5)
          .flex_none()
          .rounded(3)
          .bg(t.raised)
          .child(div().h(5).rounded(3).bg(tone).w(`${pct.toFixed(1)}%`)),
      );
  }

  meter(t, percent, tone) {
    const pct = Math.min(100, Math.max(0, percent ?? 0));
    return div()
      .h(6)
      .flex_none()
      .rounded(3)
      .bg(t.raised)
      .child(div().h(6).rounded(3).bg(tone).w(`${pct.toFixed(1)}%`));
  }

  hookUsageBlock(t, summary) {
    const parts = [
      summary.inputTokens > 0 ? `输入 ${formatTokens(summary.inputTokens)}` : null,
      summary.cachedTokens > 0 ? `缓存 ${formatTokens(summary.cachedTokens)}` : null,
      summary.outputTokens > 0 ? `输出 ${formatTokens(summary.outputTokens)}` : null,
      summary.reasoningTokens > 0 ? `思考 ${formatTokens(summary.reasoningTokens)}` : null,
    ].filter(Boolean);
    const countText = summary.failed > 0 ? `${summary.requests} 次请求 · 失败 ${summary.failed}` : `${summary.requests} 次请求`;
    return v_flex()
      .id("monitor-hook-usage")
      .gap(4)
      .p(8)
      .rounded(6)
      .bg(t.raised)
      .border_1()
      .border_color(t.border)
      .tooltip("本机全部 Codex 会话的 token 累计（来自 Codex hooks 的 PostModelRequest 事件，不是 hook 本身的开销）")
      .child(
        h_flex()
          .items_center()
          .gap(6)
          .child(div().font_semibold().text_size(12).child("Codex 累计用量"))
          .child(div().flex_1())
          .when(summary.at > 0, (el) =>
            el.child(div().text_size(10).text_color(t.dim).child(`最近 ${formatClock(summary.at)}`)),
          ),
      )
      .child(
        h_flex()
          .flex_wrap()
          .items_baseline()
          .gap(6)
          .child(div().text_size(18).font_semibold().child(formatTokens(summary.totalTokens)))
          .child(div().text_size(10.5).text_color(t.dim).child("tokens（本机全部会话）"))
          .child(div().flex_1())
          .child(div().text_size(11.5).text_color(t.foreground).child(countText)),
      )
      .when(parts.length > 0, (el) =>
        el.child(div().text_size(10.5).text_color(t.dim).child(parts.join(" · "))),
      )
      .when(summary.model !== null, (el) =>
        el.child(div().text_size(10.5).text_color(t.dim).child(`最近一次 ${summary.model}`)),
      );
  }

  codexBlock(t, codex, hookUsage = null) {
    const waiting = codex.updatedAt === 0 && (codex.error === null || codex.error === undefined);
    const selected = codex.selected;
    const sessions = Array.isArray(codex.sessions) ? codex.sessions : [];
    const hookSummary = hookUsageSummary(hookUsage);
    const sourceLabel = !selected
      ? null
      : selected.source === "official"
        ? codex.updatedAt - (selected.seenAt ?? 0) < 15_000
          ? "实时"
          : "上次记录"
        : "日志记录";
    const stateLabel = selected === null ? null : CODEX_STATE_LABEL[selected.state] ?? selected.state ?? "—";
    const stateTone =
      selected?.state === "working" || selected?.state === "thinking"
        ? t.working
        : selected?.state === "blocked"
          ? t.blocked
          : selected?.state === "done"
            ? t.done
            : t.dim;
    const head = h_flex()
      .items_center()
      .gap(8)
      .child(div().font_semibold().text_size(13).child("Codex 上下文"))
      .when(selected !== null && selected !== undefined, (el) =>
        el
          .child(div().size(7).rounded(4).bg(stateTone))
          .child(div().text_size(10.5).text_color(t.muted).child(stateLabel)),
      )
      .child(div().flex_1())
      .when(sourceLabel !== null, (el) =>
        el
          .child(
            div()
              .px(6)
              .py(2)
              .rounded(6)
              .bg(t.raised)
              .text_size(10)
              .text_color(selected?.source === "official" && sourceLabel === "实时" ? t.working : t.dim)
              .tooltip(
                selected?.source === "official"
                  ? "来自 Codex 官方 statusline 快照"
                  : "Codex 官方 statusline 尚未接入，当前读取本地会话记录",
              )
              .child(sourceLabel),
          )
          .when((selected?.usageAt ?? 0) > 0, (leaf) =>
            leaf.child(div().text_size(10.5).text_color(t.dim).child(formatClock(selected.usageAt))),
          ),
      );

    const emptyText =
      codex.activeTargets > 0 ? "无法确认当前 Codex 会话" : "当前没有 Codex 会话";
    const percent = selected?.usedPercent;
    const percentLevel =
      percent === null || percent === undefined
        ? "ok"
        : levelFor(percent, CODEX_WARN, CODEX_CRITICAL);
    const tone = toneFor(percentLevel, t);
    const usedText =
      selected?.usedTokens === null || selected?.usedTokens === undefined
        ? null
        : formatTokens(selected.usedTokens);
    const windowText =
      selected?.contextWindow === null || selected?.contextWindow === undefined
        ? null
        : formatTokens(selected.contextWindow);
    const remainingText =
      selected?.remainingTokens === null || selected?.remainingTokens === undefined
        ? null
        : formatTokens(selected.remainingTokens);
    const resetOnly =
      selected !== null &&
      selected !== undefined &&
      selected.usedTokens === null &&
      selected.resetAt !== null &&
      selected.resetAt !== undefined;

    return v_flex()
      .id("monitor-codex-context")
      .p(10)
      .gap(7)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(head)
      .when(codex.error !== null && codex.error !== undefined, (el) =>
        el.child(this.stale(t, codex.error, codex.updatedAt)),
      )
      .when(waiting, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("正在采集…")))
      .when(!waiting && (selected === null || selected === undefined), (el) =>
        el.child(div().text_size(11.5).text_color(t.dim).child(emptyText)),
      )
      .when(selected !== null && selected !== undefined, (el) =>
        el
          .when(!resetOnly, (card) =>
            card
              .child(
                h_flex()
                  .items_baseline()
                  .justify_between()
                  .gap(8)
                  .child(
                    h_flex()
                      .items_baseline()
                      .gap(6)
                      .child(div().text_size(20).font_semibold().child(formatWholePercent(percent)))
                      .child(div().text_size(10.5).text_color(t.dim).child("当前窗口")),
                  )
                  .child(
                    div()
                      .text_size(11.5)
                      .text_color(t.foreground)
                      .child(`${usedText ?? "—"} / ${windowText ?? "—"}`),
                  ),
              )
              .when(percent !== null && percent !== undefined, (leaf) => leaf.child(this.meter(t, percent, tone)))
              .when(
                Array.isArray(selected.history) &&
                  selected.history.length > 1 &&
                  selected.contextWindow > 0,
                (leaf) =>
                  leaf.child(this.contextChart(t, selected.history, selected.contextWindow, tone)),
              ),
          )
          .when(resetOnly, (card) =>
            card
              .child(div().text_size(15).font_semibold().child("刚完成上下文压缩"))
              .child(div().text_size(11).text_color(t.dim).child("等待 Codex 记录下一次用量")),
          )
          .child(
            h_flex()
              .flex_wrap()
              .gap(8)
              .children(
                [
                  selected.model
                    ? h_flex()
                        .items_baseline()
                        .gap(4)
                        .flex_none()
                        .child(div().text_size(11.5).text_color(t.foreground).child(selected.model))
                        .when(selected.reasoning, (leaf) =>
                          leaf.child(div().text_size(10.5).text_color(t.dim).child(selected.reasoning)),
                        )
                    : null,
                  remainingText === null
                    ? null
                    : this.fact(t, "剩余", remainingText),
                ].filter(Boolean),
              ),
          ),
      )
      .when(hookSummary !== null, (el) => el.child(this.hookUsageBlock(t, hookSummary)))
      .when(sessions.length > 1, (el) =>
        el.child(
          v_flex()
            .gap(5)
            .child(div().text_size(10.5).text_color(t.dim).child("Codex 会话"))
            .child(
              h_flex().flex_wrap().gap(5).children(
                sessions.map((session) => {
                  const active = !codex.focusedTerminal && session.threadId === selected?.threadId;
                  const isFocused = session.terminal === codex.focusedTerminal;
                  const chipTone =
                    session.usedPercent === null || session.usedPercent === undefined
                      ? t.dim
                      : toneFor(levelFor(session.usedPercent, CODEX_WARN, CODEX_CRITICAL), t);
                  return h_flex()
                    .h(24)
                    .px(7)
                    .gap(5)
                    .rounded(6)
                    .flex_none()
                    .items_center()
                    .bg(active || isFocused ? t.hover : t.raised)
                    .cursor_pointer()
                    .hover((state) => state.bg(t.hover))
                    .tooltip(
                      `${session.title ?? "Codex"} · ${
                        session.usedPercent === null || session.usedPercent === undefined
                          ? "等待用量"
                          : `${formatWholePercent(session.usedPercent)}`
                      } · ${session.source === "official" ? "官方快照" : "日志记录"}`,
                    )
                    .on_click((_event, chipCx) => {
                      if (session.terminal) run("agent.focus", { terminal: session.terminal });
                      this.codexSelectedTerminal = session.terminal ?? null;
                      this.codexAt = 0;
                      chipCx.notify();
                    })
                    .child(div().size(6).rounded(3).bg(chipTone))
                    .child(
                      div()
                        .max_w(128)
                        .truncate()
                        .text_size(10.5)
                        .text_color(t.muted)
                        .child(session.title || "Codex"),
                    )
                    .child(
                      div()
                        .text_size(10.5)
                        .text_color(t.foreground)
                        .child(
                          session.usedPercent === null || session.usedPercent === undefined
                            ? "—"
                            : formatWholePercent(session.usedPercent),
                        ),
                    );
                }),
              ),
            ),
        ),
      );
  }

  contextChart(t, points, contextWindow, tone) {
    const visible = points
      .filter((point) => typeof point?.used === "number" && Number.isFinite(point.used))
      .slice(-24);
    if (visible.length < 2 || !Number.isFinite(contextWindow) || contextWindow <= 0) return null;
    const values = visible.map((point) => point.used);
    const lowest = Math.min(...values);
    const highest = Math.max(...values);
    const spread = Math.max(highest - lowest, contextWindow * 0.01);
    const height = (used) => Math.max(5, Math.min(28, Math.round(6 + ((used - lowest) / spread) * 22)));
    const bars = visible.map((point, index) => {
      const pointPercent = (point.used / contextWindow) * 100;
      const pointTone =
        index === visible.length - 1
          ? tone
          : toneFor(levelFor(pointPercent, CODEX_WARN, CODEX_CRITICAL), t);
      return v_flex()
        .h(28)
        .w(8)
        .flex_none()
        .items_center()
        .justify_end()
        .child(div().w(6).h(height(point.used)).rounded(2).bg(pointTone));
    });
    return v_flex()
      .gap(4)
      .child(
        h_flex()
          .items_baseline()
          .justify_between()
          .child(div().text_size(10.5).text_color(t.dim).child("当前窗口走势"))
          .child(div().text_size(9.5).text_color(t.dim).child(`最近 ${visible.length} 次采样`)),
      )
      .child(h_flex().h(28).items_end().gap(3).children(bars));
  }

  codexHealthBlock(t, health) {
    const waiting = health.updatedAt === 0 && (health.error === null || health.error === undefined);
    const hasStatus = health.overallStatus !== null && health.overallStatus !== undefined;
    const level = hasStatus ? codexHealthLevel(health.overallStatus) : "ok";
    const statusTone = hasStatus ? toneFor(level, t) : t.dim;
    const valueTone = (status) => {
      if (status === null || status === undefined) return t.foreground;
      const itemLevel = codexHealthLevel(status);
      return itemLevel === "ok" ? t.foreground : toneFor(itemLevel, t);
    };
    const version =
      health.codexVersion === null || health.codexVersion === undefined ? null : `v${health.codexVersion}`;
    const threadsDetail = formatThreadsDetail(health.threads);
    const row = (label, value, tone = t.foreground, tip = null) =>
      h_flex()
        .items_center()
        .gap(6)
        .child(div().w(76).flex_none().text_size(11).text_color(t.muted).child(label))
        .child(
          div()
            .flex_1()
            .text_size(11.5)
            .text_color(tone)
            .when(tip !== null && tip !== undefined, (el) => el.tooltip(tip))
            .child(value),
        );
    return v_flex()
      .id("monitor-codex-health")
      .p(10)
      .gap(6)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(
        h_flex()
          .items_center()
          .gap(8)
          .child(div().size(8).rounded(4).bg(statusTone))
          .child(div().font_semibold().text_size(13).child("Codex 健康"))
          .when(version !== null, (el) => el.child(div().text_size(10.5).text_color(t.dim).child(version)))
          .when(hasStatus, (el) =>
            el.child(div().text_size(10.5).text_color(statusTone).child(HEALTH_WORD[level])),
          )
          .child(div().flex_1())
          .when(health.updatedAt > 0, (el) =>
            el.child(div().text_size(10.5).text_color(t.dim).child(`更新于 ${formatClock(health.updatedAt)}`)),
          ),
      )
      .when(health.error !== null && health.error !== undefined, (el) =>
        el.child(this.stale(t, health.error, health.updatedAt)),
      )
      .when(waiting, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("正在采集…")))
      .when(!waiting, (el) =>
        el
          .child(row("Rollout 文件", formatRolloutSummary(health.rollouts)))
          .child(
            row(
              "Thread 问题",
              formatThreadsSummary(health.threads),
              valueTone(health.threads?.status),
              threadsDetail,
            ),
          )
          .child(row("app-server", formatAppServerSummary(health.appServer), valueTone(health.appServer?.status)))
          .child(row("auth", formatAuthSummary(health.auth), valueTone(health.auth?.status))),
      );
  }

  localBlock(t, local, disk) {
    const waiting = local.updatedAt === 0 && (local.error === null || local.error === undefined);
    const cpuTone = toneFor(
      local.cpuPercent === null ? "ok" : levelFor(local.cpuPercent, USAGE_WARN, USAGE_CRITICAL),
      t,
    );
    const memTone = toneFor(levelFor(local.memPercent, USAGE_WARN, USAGE_CRITICAL), t);
    const gpuParts = [];
    if (local.gpuActivePercent !== null && local.gpuActivePercent !== undefined)
      gpuParts.push(`活跃 ${formatPercent(local.gpuActivePercent)}`);
    if (local.gpuPowerMw !== null && local.gpuPowerMw !== undefined)
      gpuParts.push(`功耗 ${formatMilliwatts(local.gpuPowerMw)}`);
    const gpuText = gpuParts.length === 0 ? "无数据" : gpuParts.join(" · ");
    const cpuText = `${local.cpuPercent === null || local.cpuPercent === undefined ? "—" : formatPercent(local.cpuPercent)} · ${local.cpuCores} 核`;
    const memText = `${formatBytes(local.memUsedBytes)} / ${formatBytes(local.memTotalBytes)} · ${formatPercent(local.memPercent)}`;
    return v_flex()
      .id("monitor-local")
      .p(10)
      .gap(6)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(
        h_flex()
          .items_center()
          .gap(8)
          .child(div().font_semibold().text_size(13).child("本机"))
          .child(div().flex_1())
          .when(local.updatedAt > 0, (el) =>
            el.child(div().text_size(10.5).text_color(t.dim).child(`更新于 ${formatClock(local.updatedAt)}`)),
          ),
      )
      .when(local.error !== null && local.error !== undefined, (el) => el.child(this.stale(t, local.error, local.updatedAt)))
      .when(waiting, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("正在采集…")))
      .when(!waiting, (el) =>
        el
          .child(
            h_flex()
              .gap(10)
              .flex_wrap()
              .child(this.fact(t, "主机名", local.hostname === "" ? "—" : local.hostname))
              .child(this.fact(t, "macOS", local.osVersion === "" ? "—" : local.osVersion))
              .child(this.fact(t, "运行时间", local.uptimeSeconds === null ? "—" : formatDuration(local.uptimeSeconds))),
          )
          .child(this.measure(t, "CPU", cpuText, local.cpuPercent, cpuTone))
          .child(this.measure(t, "内存", memText, local.memPercent, memTone))
          .when(
            local.swapUsedBytes !== null && local.swapUsedBytes !== undefined && local.swapUsedBytes > 0,
            (e) =>
              e.child(
                h_flex()
                  .gap(6)
                  .child(div().text_size(11).text_color(t.muted).child("交换"))
                  .child(div().flex_1())
                  .child(
                    div()
                      .text_size(11)
                      .text_color(t.foreground)
                      .child(`${formatBytes(local.swapUsedBytes)} / ${formatBytes(local.swapTotalBytes ?? 0)}`),
                  ),
              ),
          )
          .child(
            h_flex()
              .gap(6)
              .child(div().text_size(11.5).text_color(t.muted).child("GPU"))
              .child(div().flex_1())
              .child(div().text_size(11.5).text_color(t.foreground).child(gpuText)),
          )
          .child(this.diskUsage(t, disk)),
      );
  }

  tokenPlanBlock(t, plan, usage) {
    const waitingPlan = plan.updatedAt === 0 && (plan.error === null || plan.error === undefined);
    const waitingUsage = usage.updatedAt === 0 && (usage.error === null || usage.error === undefined);
    const updatedAt = Math.max(plan.updatedAt, usage.updatedAt);
    const level = tokenPlanHealth(plan.percent);
    const refresh = h_flex()
      .id("musey-monitor-refresh")
      .h(22)
      .w(22)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(6)
      .bg(t.raised)
      .text_size(13)
      .text_color(this.refreshing ? t.dim : t.muted)
      .tooltip(this.refreshing ? "刷新中…" : "刷新")
      .when(!this.refreshing, (el) =>
        el
          .cursor_pointer()
          .hover((state) => state.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.refreshNow(cx)),
      )
      .child(this.refreshing ? "…" : "↻");
    return v_flex()
      .id("monitor-token-plan")
      .p(10)
      .gap(6)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(
        h_flex()
          .items_center()
          .gap(8)
          .child(div().text_size(13).child("☁"))
          .child(div().font_semibold().text_size(13).child("阿里云 Token Plan"))
          .child(div().flex_1())
          .when(updatedAt > 0, (el) =>
            el.child(div().text_size(10.5).text_color(t.dim).child(`更新于 ${formatClock(updatedAt)}`)),
          )
          .child(refresh),
      )
      .when(plan.error !== null && plan.error !== undefined, (el) =>
        el.child(this.stale(t, plan.error, plan.updatedAt)),
      )
      .when(waitingPlan, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("正在采集…")))
      .when(!waitingPlan, (el) =>
        el
          .child(
            h_flex()
              .flex_wrap()
              .items_baseline()
              .justify_between()
              .gap(8)
              .child(
                h_flex()
                  .items_baseline()
                  .gap(6)
                  .child(
                    div()
                      .text_size(20)
                      .font_semibold()
                      .child(plan.percent === null ? "—" : formatPercent(plan.percent)),
                  )
                  .child(div().text_size(10.5).text_color(t.dim).child("本月已用")),
              )
              .child(
                div()
                  .text_size(10)
                  .text_color(t.dim)
                  .child(`重置时间 ${plan.resetAt === null ? "未知" : formatReset(plan.resetAt)}`),
              ),
          )
          .when(plan.hasQuotaData === false, (el) =>
            el.child(div().text_size(10.5).text_color(t.dim).child("暂无配额数据")),
          )
          .child(this.meter(t, plan.percent, toneFor(level, t))),
      )
      .child(div().h(1).flex_none().bg(t.border))
      .child(
        h_flex()
          .items_baseline()
          .justify_between()
          .gap(6)
          .child(div().text_size(12).font_semibold().child("用量统计"))
          .child(div().text_size(10).text_color(t.dim).child("近 7 天")),
      )
      .when(usage.error !== null && usage.error !== undefined, (el) =>
        el.child(this.stale(t, usage.error, usage.updatedAt)),
      )
      .when(waitingUsage, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("正在采集…")))
      .when(!waitingUsage, (el) =>
        el
          .child(
            h_flex()
              .flex_wrap()
              .items_baseline()
              .justify_between()
              .gap(8)
              .child(
                v_flex()
                  .gap(1)
                  .child(div().text_size(20).font_semibold().child(formatTokens(usage.totalTokens)))
                  .child(div().text_size(10).text_color(t.dim).child("总 Token 数")),
              )
              .child(
                v_flex()
                  .items_end()
                  .gap(1)
                  .child(
                    div()
                      .text_size(15)
                      .font_semibold()
                      .child(usage.cacheHitPercent === null ? "—" : formatWholePercent(usage.cacheHitPercent)),
                  )
                  .child(div().text_size(10).text_color(t.dim).child("缓存命中率")),
              ),
          )
          .when(usage.inputTokens > 0, (el) =>
            el.child(
              div()
                .text_size(10.5)
                .text_color(t.dim)
                .child(`缓存 ${formatTokens(usage.cachedTokens)} / 输入 ${formatTokens(usage.inputTokens)}`),
            ),
          )
          .child(this.dailyChart(t, usage.buckets))
          .child(this.tokenStrip(t, usage))
          .child(this.callStats(t, usage))
          .child(this.toolBars(t, usage.toolHours, usage.toolTotal)),
      );
  }

  dailyChart(t, buckets) {
    if (buckets.length === 0) {
      return div().text_size(11).text_color(t.dim).child("暂无用量数据");
    }
    const totals = buckets.map((bucket) => bucket.cachedTokens + bucket.uncachedTokens + bucket.outputTokens);
    const max = totals.reduce((highest, value) => Math.max(highest, value), 0);
    const px = (value) => (max > 0 && value > 0 ? Math.max(1, Math.round((value / max) * 56)) : 0);
    const columns = buckets.map((bucket) => {
      const sum = bucket.cachedTokens + bucket.uncachedTokens + bucket.outputTokens;
      const bar =
        sum > 0
          ? v_flex()
              .w(18)
              .rounded(4)
              .overflow_hidden()
              .when(bucket.outputTokens > 0, (el) =>
                el.child(div().w(18).flex_none().h(px(bucket.outputTokens)).bg(t.ansi2)),
              )
              .when(bucket.uncachedTokens > 0, (el) =>
                el.child(div().w(18).flex_none().h(px(bucket.uncachedTokens)).bg(t.ansi3)),
              )
              .when(bucket.cachedTokens > 0, (el) =>
                el.child(div().w(18).flex_none().h(px(bucket.cachedTokens)).bg(t.ansi4)),
              )
          : div().w(10).h(2).rounded(2).bg(t.border);
      return v_flex()
        .flex_1()
        .min_w(0)
        .items_center()
        .gap(4)
        .child(v_flex().h(56).w_full().justify_end().items_center().child(bar))
        .child(div().text_size(9.5).text_color(t.dim).child(formatBucketLabel(bucket.at, "day")));
    });
    return v_flex()
      .gap(5)
      .child(h_flex().items_end().gap(6).children(columns))
      .child(
        this.chartLegend(t, [
          ["缓存输入", t.ansi4],
          ["未缓存输入", t.ansi3],
          ["输出", t.ansi2],
        ]),
      );
  }

  chartLegend(t, entries) {
    return h_flex()
      .flex_wrap()
      .gap(8)
      .children(
        entries.map(([label, color]) =>
          h_flex()
            .items_center()
            .gap(4)
            .flex_none()
            .child(div().size(8).rounded(2).bg(color))
            .child(div().text_size(10).text_color(t.dim).child(label)),
        ),
      );
  }

  tokenStrip(t, usage) {
    const cell = (value, label) =>
      v_flex()
        .min_w(62)
        .gap(1)
        .child(div().text_size(11.5).text_color(t.foreground).child(value))
        .child(div().text_size(10).text_color(t.dim).child(label));
    return h_flex()
      .flex_wrap()
      .gap(10)
      .children([
        cell(formatTokens(usage.inputTokens), "输入"),
        cell(formatTokens(usage.outputTokens), "输出"),
        cell(formatTokens(usage.cachedTokens), "缓存输入"),
        cell(formatTokens(Math.max(0, usage.inputTokens - usage.cachedTokens)), "未缓存输入"),
        cell(formatTokens(usage.imageTokens), "图片 Token"),
      ]);
  }

  callStats(t, usage) {
    const item = (value, label) =>
      h_flex()
        .items_baseline()
        .gap(3)
        .flex_none()
        .child(div().text_size(10.5).text_color(t.foreground).font_semibold().child(value))
        .child(div().text_size(10).text_color(t.dim).child(label));
    return h_flex()
      .flex_wrap()
      .gap(10)
      .children([
        item(formatCount(usage.callCount), "调用"),
        item(usage.callSuccessPercent === null ? "—" : formatWholePercent(usage.callSuccessPercent), "成功率"),
        ...(usage.callFailedCount > 0 ? [item(formatCount(usage.callFailedCount), "失败")] : []),
        item(formatLatency(usage.avgCallDurationMs), "平均耗时"),
      ]);
  }

  toolBars(t, hours, total) {
    const byTool = new Map();
    for (const hour of hours) {
      for (const entry of hour.counts) byTool.set(entry.tool, (byTool.get(entry.tool) ?? 0) + entry.count);
    }
    const used = TOOL_CODES.filter((code) => (byTool.get(code) ?? 0) > 0);
    const head = h_flex()
      .items_baseline()
      .justify_between()
      .gap(6)
      .child(div().text_size(11.5).text_color(t.muted).child("工具调用 · 近 5 小时"))
      .child(div().text_size(10).text_color(t.dim).child(`${formatCount(total)} 次`));
    if (hours.length === 0)
      return v_flex().gap(5).child(head).child(div().text_size(10.5).text_color(t.dim).child("暂无用量数据"));
    const max = hours.reduce((highest, hour) => Math.max(highest, hour.total), 0);
    const px = (value) => (max > 0 && value > 0 ? Math.max(1, Math.round((value / max) * 34)) : 0);
    const columns = hours.map((hour) => {
      const bar =
        hour.total > 0
          ? v_flex()
              .w(20)
              .rounded(3)
              .overflow_hidden()
              .children(
                [...TOOL_CODES]
                  .reverse()
                  .filter((code) => (hour.counts.find((entry) => entry.tool === code)?.count ?? 0) > 0)
                  .map((code) => {
                    const count = hour.counts.find((entry) => entry.tool === code)?.count ?? 0;
                    return div().w(20).flex_none().h(px(count)).bg(toolColor(code, t));
                  }),
              )
          : div().w(10).h(2).rounded(2).bg(t.border);
      return v_flex()
        .flex_1()
        .min_w(0)
        .items_center()
        .gap(3)
        .child(v_flex().h(34).w_full().justify_end().items_center().child(bar))
        .child(div().text_size(9.5).text_color(t.dim).child(hour.hour.slice(0, 2)));
    });
    return v_flex()
      .gap(5)
      .child(div().h(1).flex_none().bg(t.border))
      .child(head)
      .child(h_flex().items_end().gap(6).children(columns))
      .when(used.length > 0, (el) =>
        el.child(
          this.chartLegend(
            t,
            used.map((code) => [`${TOOL_LABEL[code] ?? code} ${formatCount(byTool.get(code) ?? 0)}`, toolColor(code, t)]),
          ),
        ),
      );
  }

  diskUsage(t, disk) {
    const waiting = disk.updatedAt === 0 && (disk.error === null || disk.error === undefined);
    if (waiting) return div().text_size(11.5).text_color(t.dim).child("正在采集…");
    if (disk.totalBytes <= 0) return div().text_size(11.5).text_color(t.dim).child("—");
    const width = (bytes) => `${Math.max(0, (bytes / disk.totalBytes) * 100).toFixed(2)}%`;
    const segments = [];
    for (const category of disk.categories) {
      if (category.bytes > 0) {
        segments.push(
          div()
            .h(10)
            .w(width(category.bytes))
            .flex_none()
            .bg(diskColor(category.key, t))
            .tooltip(`${DISK_LABEL[category.key] ?? category.key} ${formatDecimalGB(category.bytes)}`),
        );
      }
    }
    segments.push(div().h(10).flex_1().bg(t.raised).tooltip(`可用 ${formatDecimalGB(disk.freeBytes)}`));
    const legend = disk.categories.map((category) =>
      h_flex()
        .gap(4)
        .flex_none()
        .child(div().size(7).rounded(4).bg(diskColor(category.key, t)))
        .child(div().text_size(10).text_color(t.dim).child(DISK_LABEL[category.key] ?? category.key)),
    );
    return v_flex()
      .gap(4)
      .when(disk.error !== null && disk.error !== undefined, (el) => el.child(this.stale(t, disk.error, disk.updatedAt)))
      .child(
        h_flex()
          .items_center()
          .gap(6)
          .child(div().text_size(11.5).text_color(t.muted).child(disk.name === "" ? "磁盘" : disk.name))
          .child(div().flex_1())
          .child(
            div()
              .text_size(11.5)
              .text_color(t.foreground)
              .child(`已使用 ${formatDecimalGB(disk.usedBytes)}/${formatDecimalGB(disk.totalBytes)}`),
          ),
      )
      .child(h_flex().h(10).rounded(3).overflow_hidden().flex_none().children(segments))
      .child(h_flex().gap(8).flex_wrap().children(legend));
  }
}
