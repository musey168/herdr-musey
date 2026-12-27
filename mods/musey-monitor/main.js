// 来源：pi-roam-plugins/pi-roam-monitor（MIT © 2026 musey）—— 把 Pi Roam 的「监控」面板
// 移植成 Herdr mod，只盯这一台 Mac 的硬件：CPU、内存、交换、GPU、磁盘与储存空间构成。
// 采样节奏照原插件：本机 10 秒、储存空间构成 15 分钟；面板不在眼前就不采。
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, exec, home, layout, setShared, shared, theme, window } from "herdr";
import { collectDiskBreakdown } from "./lib/disk.js";
import { formatBytes, formatClock, formatDecimalGB, formatDuration, formatMilliwatts, formatPercent } from "./lib/format.js";
import { DISK_CRITICAL, DISK_WARN, levelFor, USAGE_CRITICAL, USAGE_WARN, worst } from "./lib/health.js";
import { sampleLocal } from "./lib/local.js";

const MOD = "musey-monitor";
const LOCAL_INTERVAL_MS = 10_000;
const DISK_INTERVAL_MS = 900_000;
const TICK_MS = 2_000;
const PANELS = ["files", "changes", "monitor", "scheduler"];
const HEALTH_WORD = { ok: "正常", warn: "警告", critical: "严重" };
const DISK_LABEL = {
  documents: "文稿",
  applications: "应用程序",
  developer: "开发者",
  trash: "废纸篓",
  systemData: "系统数据",
  macos: "macOS",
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
const EMPTY_DISK = { updatedAt: 0, error: null, name: "", totalBytes: 0, usedBytes: 0, freeBytes: 0, categories: [] };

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

export default class Monitor extends View {
  init(_props, cx) {
    this.local = null;
    this.disk = null;
    this.localAt = 0;
    this.diskAt = 0;
    this.samplingLocal = false;
    this.samplingDisk = false;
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
      // 刚回到这个面板：旧读数先留着，马上重采一次本机。
      this.wasShown = true;
      this.localAt = 0;
    }
    if (!this.samplingLocal && now - this.localAt >= LOCAL_INTERVAL_MS) this.sampleLocalNow(cx);
    if (!this.samplingDisk && now - this.diskAt >= DISK_INTERVAL_MS) this.sampleDiskNow(cx);
  }

  sampleLocalNow(cx) {
    this.samplingLocal = true;
    this.localAt = Date.now();
    cx.spawn(async (cx) => {
      try {
        this.local = await sampleLocal(exec);
      } catch (e) {
        const error = message(e);
        this.local = this.local ? { ...this.local, error } : { ...EMPTY_LOCAL, error };
      }
      this.samplingLocal = false;
      cx.notify();
    });
  }

  sampleDiskNow(cx) {
    this.samplingDisk = true;
    this.diskAt = Date.now();
    cx.spawn(async (cx) => {
      try {
        const reading = await collectDiskBreakdown(exec, home());
        this.disk = { updatedAt: Date.now(), error: null, ...reading };
      } catch (e) {
        const error = message(e);
        this.disk = this.disk ? { ...this.disk, error } : { ...EMPTY_DISK, error };
      }
      this.samplingDisk = false;
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const local = this.local ?? EMPTY_LOCAL;
    const disk = this.disk ?? EMPTY_DISK;
    const health = healthFor(local, disk);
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
      .child(this.header(t, local, disk, health))
      .child(
        v_flex()
          .id("musey-monitor-body")
          .flex_1()
          .min_h(0)
          .p(10)
          .gap(8)
          .overflow_y_scrollbar()
          .child(this.localBlock(t, local, disk)),
      );
  }

  header(t, local, disk, health) {
    const times = [];
    if (local.updatedAt > 0) times.push(`本机 ${formatClock(local.updatedAt)}`);
    if (disk.updatedAt > 0) times.push(`磁盘 ${formatClock(disk.updatedAt)}`);
    const waiting = local.updatedAt === 0;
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

  localBlock(t, local, disk) {
    const waiting = local.updatedAt === 0 && (local.error === null || local.error === undefined);
    const cpuTone = toneFor(local.cpuPercent === null ? "ok" : levelFor(local.cpuPercent, USAGE_WARN, USAGE_CRITICAL), t);
    const memTone = toneFor(levelFor(local.memPercent, USAGE_WARN, USAGE_CRITICAL), t);
    const gpuParts = [];
    if (local.gpuActivePercent !== null && local.gpuActivePercent !== undefined)
      gpuParts.push(`活跃 ${formatPercent(local.gpuActivePercent)}`);
    if (local.gpuPowerMw !== null && local.gpuPowerMw !== undefined) gpuParts.push(`功耗 ${formatMilliwatts(local.gpuPowerMw)}`);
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
