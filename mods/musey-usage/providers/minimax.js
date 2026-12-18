// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/providers/pi.js 的形状
// 数据来源：MiniMax 官方接口（helpers/minimax-quota.sh 取数），不读 magpie 的本地会话文件。
// window.percent 是「剩余」百分比：5 小时窗口 + 7 天窗口；第三个窗口是积分（Credits），
// 单位是 credits（剩余 / 总额），不是百分比。
import { makeWindow, okReport, errorReport, unavailableReport, toEpoch, jsonLines } from "../lib/report.js";

const SOURCE = "MiniMax 官方接口";
const HOUR = 3600;
const WEEK = 7 * 24 * HOUR;

const WINDOWS = {
  session: { id: "session", short: "5 小时", long: "5 小时窗口剩余", durationSec: 5 * HOUR },
  weekly_all: { id: "weekly_all", short: "7 天", long: "7 天窗口剩余", durationSec: WEEK },
};

const CREDITS_WINDOW = { id: "credits", short: "积分", long: "Credits 剩余（积分）" };

export function parse(text, now) {
  const msg = jsonLines(text).find((m) => m.type === "control_response");
  if (!msg) return errorReport(SOURCE, "helper 没有返回可解析的结果", now);
  const res = msg.response ?? {};
  if (res.subtype !== "success") return errorReport(SOURCE, String(res.error ?? "MiniMax 接口返回错误"), now);
  const body = res.response ?? {};
  const limits = Array.isArray(body.rate_limits?.limits) ? body.rate_limits.limits : [];
  const windows = limits
    .filter((l) => l && l.percent != null && WINDOWS[l.kind])
    .map((l) => {
      const w = WINDOWS[l.kind];
      return makeWindow({ id: w.id, short: w.short, long: w.long, percent: l.percent, resetsAt: toEpoch(l.resets_at), durationSec: w.durationSec });
    });
  if (windows.length === 0) return unavailableReport(SOURCE, "MiniMax 没有返回额度窗口", now);
  windows.push(creditsWindow(body.credits));
  return okReport(SOURCE, now, windows, body.subscription_type ?? null, now);
}

// 积分窗口：账本读到了就报剩余 / 总额；读不到就报「数据不可用」，不编数字。
function creditsWindow(credits) {
  const remaining = Number(credits?.remaining);
  const limit = Number(credits?.limit);
  const ok = Number.isFinite(remaining) && Number.isFinite(limit) && limit > 0 && remaining >= 0;
  return makeWindow({
    id: CREDITS_WINDOW.id,
    short: CREDITS_WINDOW.short,
    long: CREDITS_WINDOW.long,
    unit: "credits",
    percent: ok ? (remaining / limit) * 100 : 0,
    value: ok ? remaining : null,
    limit: ok ? limit : null,
    available: ok,
    resetsAt: ok ? toEpoch(credits?.resets_at) : null,
  });
}

export default {
  id: "minimax",
  name: "MiniMax",
  icon: "icons/minimax.svg",
  oneColorGlyph: true,
  helper: "helpers/minimax-quota.sh",
  parse,
};
