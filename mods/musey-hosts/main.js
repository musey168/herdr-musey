// 来源：https://github.com/ecylmz/herdr-hostlight —— mods/hostlight/main.js
// 本地改动：只改用户可见文案；另把 workspace.panels 的列表加上 automations，
// 否则标签栏只认得 files/changes/hostlight，定时任务面板选不到。上游无 LICENSE 文件，captain 已拍板照搬。
//
// CPU, memory, disk, uptime and GPU of every Herdr machine, read over herdr-core's own SSH.
// Two copies: `{ button: true }` beside Files/Changes polls and shows a problem count;
// the panel copy (a child of the layout's panel-body stack) draws the cards.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, machines, theme, run, shared, setShared, layout, window, checking, props } from "herdr";
import { PROBE, parse, size, uptime } from "./probe.js";

const EVERY_MS = 30 * 1000;
const KEY = "hostlight.data"; // machine name ("" = this computer) → reading
const WARN = 80, DANGER = 90;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// What is wrong with one machine, or null.
export function problem(d) {
  if (!d) return null;
  if (d.offline) return "离线";
  if (d.error && !d.at) return "无法连接";
  const full = [["磁盘", d.disk], ["内存", d.mem], ...(d.vols ?? []).map((v) => [v.name, v])]
    .filter(([, v]) => v?.pct >= DANGER).map(([k]) => k);
  return full.length ? `${full.join(" 和 ")} 超过 ${DANGER}%` : null;
}

export default class Hostlight extends View {
  init(_props, cx) {
    this.button = props()?.button === true;
    if (!this.button || checking()) return;
    // The tabs mod remembers each space's open panel only among these.
    setShared("workspace.panels", ["files", "changes", "hostlight", "automations"]);
    cx.timer.every(EVERY_MS, (cx) => this.refresh(cx));
    this.refresh(cx);
  }

  refresh(cx) {
    if (window() && !window().visible) return;
    const put = (id, d) => setShared(KEY, { ...(shared(KEY) ?? {}), [id]: d });
    for (const m of machines()) {
      const id = m.name ?? "";
      if (m.layout === "unavailable") { put(id, { offline: true }); continue; }
      cx.spawn(async () => {
        try {
          const r = await exec("sh", ["-c", PROBE], { on: m.name, timeout: 20000 });
          if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`);
          put(id, { ...parse(r.stdout), at: Date.now() });
        } catch (e) {
          const { offline, ...prev } = (shared(KEY) ?? {})[id] ?? {};
          put(id, { ...prev, error: String(e?.message ?? e) });
        }
      });
    }
  }

  render() {
    const t = theme();
    const data = shared(KEY) ?? {};
    const names = machines().map((m) => m.name ?? "");
    return this.button ? this.renderButton(t, data, names) : this.renderPanel(t, data, names);
  }

  renderButton(t, data, names) {
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    const on = panel && !panel.hidden && body?.active === "hostlight";
    const bad = names.filter((n) => problem(data[n]));
    const tip = bad.length ? bad.map((n) => `${n || "本机"}: ${problem(data[n])}`).join("\n") : `${names.length} 台机器，全部正常`;
    return h_flex().size_full().pr(10).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(h_flex().id("hostlight-button").h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover)).tooltip(tip)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: "hostlight" }); run("layout.show", { id: "panel" }); }
        })
        .child(svg("mods/hostlight/hosts.svg").size(14))
        .child("机器资源")
        .when(bad.length > 0, (el) => el.child(div().px(5).rounded(7).text_size(10.5).bg(t.ansi1).text_color(t.background).child(String(bad.length)))));
  }

  renderPanel(t, data, names) {
    const tone = (pct) => (pct >= DANGER ? t.ansi1 : pct >= WARN ? t.ansi3 : t.accent);
    const meter = (label, pct, detail) => h_flex().gap(8).items_center().text_size(11.5)
      .child(div().w(52).flex_none().truncate().text_color(t.dim).child(label))
      .child(div().flex_1().h(6).rounded(3).bg(t.raised)
        .child(div().h_full().rounded(3).bg(tone(pct)).w(`${Math.min(100, Math.max(0, pct)).toFixed(1)}%`)))
      .child(div().w(116).flex_none().text_color(t.muted).truncate().child(detail));

    const card = (n) => {
      const d = data[n] ?? {}, p = problem(d);
      const dot = d.offline || (d.error && !d.at) ? t.ansi1 : d.error ? t.ansi3 : d.at ? t.ansi2 : t.dim;
      const sub = [d.os, d.up != null && `已运行 ${uptime(d.up)}`].filter(Boolean).join(" · ");
      return v_flex().id(`hl-${n}`).p(10).gap(6).rounded(8).bg(t.surface).border_1().border_color(p ? t.ansi1 : t.border)
        .child(h_flex().gap(7).items_center()
          .child(div().size(7).rounded(4).flex_none().bg(dot))
          .child(div().font_semibold().text_size(13).truncate().child(n || "本机"))
          .child(div().flex_1())
          .child(div().text_size(11).text_color(t.dim).truncate().child(sub)))
        .when(Boolean(d.offline), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child("离线")))
        .when(Boolean(d.error), (el) => el.child(div().text_size(11).text_color(d.at ? t.dim : t.ansi1).truncate()
          .child(d.at ? `上次刷新失败：${d.error}` : d.error)))
        .when(!d.at && !d.offline && !d.error, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("读取中…")))
        .when(Boolean(d.at && !d.offline), (el) => el
          .child(meter("CPU", d.cpu, `${Math.round(d.cpu)}% · 负载 ${d.load} / ${d.cpus}`))
          .when(Boolean(d.mem), (e) => e.child(meter("内存", d.mem.pct, `${size(d.mem.used)} / ${size(d.mem.total)}`)))
          .when(Boolean(d.disk), (e) => e.child(meter("磁盘", d.disk.pct, `${size(d.disk.used)} / ${size(d.disk.total)}`)))
          .children((d.vols ?? []).map((v) => meter(v.name, v.pct, `${size(v.used)} / ${size(v.total)}`).tooltip(`外置磁盘：${v.name}`)))
          .children(d.gpus.map((g, i) => meter(`GPU${d.gpus.length > 1 ? i : ""}`, g.util,
            `${g.util}% · ${size(g.mem.used * 2 ** 20)} / ${size(g.mem.total * 2 ** 20)}`).tooltip(g.name))));
    };

    // This computer first, then problems, then as Herdr lists the machines.
    const rank = (n) => (n === "" ? 0 : problem(data[n]) ? 1 : 2);
    const order = [...names].sort((a, b) => rank(a) - rank(b));
    return v_flex().id("hostlight").size_full().min_h(0).rounded(10).bg(t.background).border_1().border_color(t.border)
      .text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("机器资源"))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(t.dim).child(`每 ${EVERY_MS / 1000} 秒刷新`)))
      .child(v_flex().id("hostlight-list").flex_1().min_h(0).p(10).gap(8).overflow_y_scrollbar().children(order.map(card)));
  }
}
