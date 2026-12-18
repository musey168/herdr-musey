// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/lib/view.js
// 只保留「限额」读数：window.percent 是剩余百分比，越低越危险。
import { timeLeft, level, ago, creditsNumber, UNAVAILABLE } from "./format.js";
import { isShown, isFolded, effectivePrefs } from "./prefs.js";
import { PROVIDERS } from "../providers/index.js";

const STALE_AFTER_S = 15 * 60;
const NO_READING = "—";
const FAILED_MARK = "!";
const LOADING_MARK = "…";

export const DENSITY = { FULL: 0, NO_BARS: 1, NO_LABELS: 2, BRIEF: 3 };

const fillOf = (percent) => Math.min(1, Math.max(0, percent / 100));
const passed = (w, now) => w.resetsAt != null && w.resetsAt <= now;
const isStale = (reading, now) => now - reading.observedAt > STALE_AFTER_S;
const shownReading = (st) => (st?.report?.status === "ok" ? st.report : st?.lastGood ?? null);

export function segmentView(w, now, showResetTime = false) {
  if (w.unit === "credits") return creditsSegment(w);
  if (passed(w, now)) {
    return { id: w.id, short: w.short, unit: w.unit, text: NO_READING, brief: NO_READING, level: "ok", fill: 0, expired: true };
  }
  const lv = level(w.percent);
  const timeToReset = w.resetsAt != null ? ` · ${timeLeft(w.resetsAt - now)}` : "";
  const brief = `${w.percent}%${lv !== "ok" ? timeToReset : ""}`;
  return {
    id: w.id,
    short: w.short,
    unit: w.unit,
    text: showResetTime ? `${w.percent}%${timeToReset}` : brief,
    brief,
    level: lv,
    fill: fillOf(w.percent),
    expired: false,
  };
}

// 积分窗口：显示「剩余 / 总额」，读不到就写「数据不可用」，不显示假数字。
function creditsSegment(w) {
  if (w.available === false || w.value == null || w.limit == null) {
    return { id: w.id, short: w.short, unit: "credits", text: UNAVAILABLE, brief: UNAVAILABLE, level: "ok", fill: 0, expired: false };
  }
  const text = `${creditsNumber(w.value)}/${creditsNumber(w.limit)}`;
  const fill = Math.min(1, Math.max(0, w.value / w.limit));
  return { id: w.id, short: w.short, unit: "credits", text, brief: text, level: level(w.percent), fill, expired: false };
}

function cardRow(w, now) {
  if (w.unit === "credits") {
    if (w.available === false || w.value == null || w.limit == null) {
      return { id: w.id, long: w.long, percent: UNAVAILABLE, unit: "credits", level: "ok", fill: 0, left: "", detail: "积分账本读不到" };
    }
    return {
      id: w.id,
      long: w.long,
      percent: `${creditsNumber(w.value)}/${creditsNumber(w.limit)}`,
      unit: "credits",
      level: level(w.percent),
      fill: Math.min(1, Math.max(0, w.value / w.limit)),
      left: w.resetsAt != null ? timeLeft(w.resetsAt - now) : "",
      detail: "积分（credits）剩余 / 总额",
    };
  }
  if (passed(w, now)) {
    return { id: w.id, long: w.long, percent: NO_READING, level: "ok", fill: 0, left: "", detail: "已重置，等待新读数" };
  }
  return {
    id: w.id,
    long: w.long,
    percent: `${w.percent}%`,
    level: level(w.percent),
    fill: fillOf(w.percent),
    left: w.resetsAt != null ? timeLeft(w.resetsAt - now) : "",
    detail: "",
  };
}

const resetOrLater = (w) => w.resetsAt ?? Infinity;

function closerToRunningOut(w, best, now) {
  if (passed(w, now) !== passed(best, now)) return passed(best, now);
  return w.percent < best.percent || (w.percent === best.percent && resetOrLater(w) < resetOrLater(best));
}

export function tightest(windows, now) {
  // 积分窗口的百分比是「剩余占比」，和额度窗口不同量纲，不参与「谁先用完」的比较。
  return (windows ?? []).filter((w) => w.unit !== "credits").reduce((best, w) => (best == null || closerToRunningOut(w, best, now) ? w : best), null);
}

export function wanted(prefs, p) {
  return isShown(prefs, p.id);
}

function readingStatus(report, lastGood, now) {
  if (report.status === "ok") return { status: `更新于 ${ago(report.observedAt, now)}`, failed: false, dim: isStale(report, now), age: null };
  return {
    status: report.message ?? report.status,
    failed: true,
    dim: true,
    age: lastGood ? `上次读数 ${ago(lastGood.observedAt, now)}` : null,
  };
}

const LOADING = { status: "读取中…", failed: false, dim: false, age: null };

const FOLDED_ROOM_W = 121;
const NAME_CHAR_W = 7.5;
const PLAN_CHAR_W = 6;
const PLAN_PAD_W = 16;
const FOLDED_LABEL_CHAR_W = 6;

function foldedLabel(name, plan, w) {
  if (!w) return null;
  const header = NAME_CHAR_W * name.length + (plan ? PLAN_CHAR_W * plan.length + PLAN_PAD_W : 0);
  return FOLDED_LABEL_CHAR_W * w.long.length <= FOLDED_ROOM_W - header ? w.long : w.short;
}

const planOf = (report) => (report?.status === "ok" && report.plan ? report.plan : null);

function limitsGroup(p, st, now, prefs) {
  const { report = null, lastGood = null } = st ?? {};
  const windows = (report?.status === "ok" ? report.windows : lastGood?.windows) ?? [];
  const closest = tightest(windows, now);
  const plan = planOf(report);
  return {
    providerId: p.id, name: p.name, icon: p.icon,
    plan,
    ...(report ? readingStatus(report, lastGood, now) : LOADING),
    rows: report ? windows.map((w) => cardRow(w, now)) : [],
    kind: "limits",
    folded: isFolded(prefs, p.id),
    summary: report && closest ? cardRow(closest, now) : null,
    foldedLabel: foldedLabel(p.name, plan, closest),
  };
}

function panelGroup(p, st, now, prefs) {
  if (st?.installed === false) return null;
  return limitsGroup(p, st, now, prefs);
}

export function cardModel(states, now, providers = PROVIDERS, prefs = effectivePrefs()) {
  const groups = providers.map((p) => panelGroup(p, states[p.id], now, prefs)).filter(Boolean);
  return { groups, empty: groups.length === 0, arrows: groups.length >= 3 };
}

export const PANEL = { LIMITS: "limits", SETTINGS: "settings" };

export const closedSinceLeft = (leftAt, nowMs, closeDelay) => leftAt != null && nowMs - leftAt > closeDelay;

export function panelOnEnter(panel, leftAt, nowMs, closeDelay) {
  return closedSinceLeft(leftAt, nowMs, closeDelay) ? PANEL.LIMITS : panel;
}

export function hoveredAfter(hovered, id, on) {
  if (on) return id;
  return hovered === id ? null : hovered;
}

function barReading(report, lastGood) {
  if (!report) return { mark: LOADING_MARK, source: null };
  if (report.status !== "ok") return { mark: FAILED_MARK, source: lastGood };
  return { mark: null, source: report };
}

function limitsBarGroup(p, st, now, prefs) {
  if (!isShown(prefs, p.id) || st?.installed === false) return null;
  const { mark, source } = barReading(st?.report ?? null, st?.lastGood ?? null);
  const segments = (source?.windows ?? [])
    .filter((w) => isShown(prefs, p.id, w.id, w.offBarByDefault === true))
    .map((w) => segmentView(w, now, prefs.showResetTime));
  const dim = mark === FAILED_MARK || (source != null && isStale(source, now));
  return { providerId: p.id, name: p.name, icon: p.icon, mark, dim, segments };
}

export function barModel(states, prefs, now, providers = PROVIDERS) {
  const groups = providers.map((p) => limitsBarGroup(p, states[p.id], now, prefs)).filter(Boolean);
  return { groups, empty: groups.length === 0 };
}

const GROUP_W = 20;
const CHAR_W = 7;
const LABEL_CHAR_W = 6.5;
const SEGMENT_BAR_W = 30;
const GAP_W = 12;
const LABEL_GAP_W = 8;

function segmentWidth(s, density) {
  const text = CHAR_W * (density === DENSITY.BRIEF ? s.brief : s.text).length + GAP_W;
  if (density >= DENSITY.NO_LABELS) return text;
  const label = LABEL_GAP_W + LABEL_CHAR_W * s.short.length;
  return density === DENSITY.NO_BARS ? label + text : label + SEGMENT_BAR_W + text;
}

function groupWidth(g, density) {
  return GROUP_W + g.segments.reduce((a, s) => a + segmentWidth(s, density), 0);
}

export function chooseDensity(model, widthPx, showBars = true) {
  const steps = showBars ? [DENSITY.FULL, DENSITY.NO_BARS, DENSITY.NO_LABELS, DENSITY.BRIEF] : [DENSITY.NO_BARS, DENSITY.NO_LABELS, DENSITY.BRIEF];
  return steps.find((d) => model.groups.reduce((sum, g) => sum + groupWidth(g, d), 0) <= widthPx) ?? DENSITY.BRIEF;
}
