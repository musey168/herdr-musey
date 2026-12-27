// 时间线：当前聚焦终端里 Codex 会话的 prompt 时间线。
// 抄用 herunan/herdr-over9k 的 over9k-timeline（MIT，见 SOURCE.md）的展示方式；
// 数据来自本仓库 hooks 写的 data/musey-hooks/events.jsonl（不再读 Claude Code 的 transcript）。
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, appHome, checking, focused, shared, theme } from "herdr";
import * as fs from "fs/promises";
import { MAX_REPLY, buildTimeline, count, took } from "./lib/timeline.js";

const REFRESH_MS = 2_000;
const EVENTS = () => `${appHome()}/data/musey-hooks/events.jsonl`;
const pad2 = (n) => String(n).padStart(2, "0");
const clock = (ts) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? "" : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const oneLine = (text, max) => {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const shortId = (id) => (typeof id === "string" && id.length > 12 ? `${id.slice(0, 8)}…` : id ?? "");

function parseEvents(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    const s = line.trim();
    if (!s) continue;
    try {
      const event = JSON.parse(s);
      if (event && typeof event.event === "string") out.push(event);
    } catch {
      // 半截或坏行：跳过
    }
  }
  return out;
}

export default class Timeline extends View {
  init(_props, cx) {
    this.terminal = null;
    this.sessionId = null;
    this.prompts = [];
    this.context = 0;
    this.text = null; // 上次读到的 events.jsonl 内容
    this.open = null; // 展开的那条（按 at）
    cx.timer.every(REFRESH_MS, (cx) => this.refresh(cx));
    this.refresh(cx);
  }

  // 聚焦终端 → 最近活跃的那个 Codex 会话。
  pickSession(terminal, cwd) {
    const raw = shared("hooks.sessions");
    const list = (Array.isArray(raw) ? raw : []).filter((s) => s && !s.ended_at);
    const newest = (items) => items.sort((a, b) => (Number(b.updated_at) || 0) - (Number(a.updated_at) || 0))[0];
    const byTerminal = terminal ? list.filter((s) => s.terminal === terminal) : [];
    if (byTerminal.length) return newest(byTerminal);
    const byCwd = cwd ? list.filter((s) => s.cwd === cwd) : [];
    return byCwd.length ? newest(byCwd) : null;
  }

  refresh(cx) {
    if (checking()) return;
    const focus = focused();
    const terminal = focus?.terminal ?? agents().find((a) => a.focused)?.address ?? null;
    const cwd = focus?.cwd ?? null;
    const session = this.pickSession(terminal, cwd);
    const sessionId = session?.session_id ?? null;
    cx.spawn(async (cx) => {
      let text = "";
      try {
        text = await fs.readFile(EVENTS(), "utf8");
      } catch {
        text = "";
      }
      if (text === this.text && sessionId === this.sessionId && terminal === this.terminal) {
        // 有在进行中的 prompt 时仍然重画，让「进行中 3m」跟着走。
        if (this.prompts.some((p) => p.working)) cx.notify();
        return;
      }
      this.text = text;
      this.sessionId = sessionId;
      this.terminal = terminal;
      const timeline = sessionId ? buildTimeline(parseEvents(text), sessionId) : { prompts: [], context: 0 };
      this.prompts = timeline.prompts;
      this.context = timeline.context;
      if (this.open != null && !this.prompts.some((p) => p.at === this.open)) this.open = null;
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    const agent = agents().find((a) => a.address === this.terminal) ?? null;
    const where = agent ? [agent.space_name, agent.tab_name].filter((x) => x && !/^\d+$/.test(x)).join(" / ") : "";
    return v_flex().id("musey-timeline").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background)
      .border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("时间线"))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(where || (this.terminal ?? "没有选中的终端")))
        .when(this.context > 0, (el) => el.child(div().text_size(11).text_color(t.dim).child(`上下文 ${count(this.context)}`)))
        .when(Boolean(this.sessionId), (el) => el.child(div().text_size(10.5).text_color(t.dim).child(shortId(this.sessionId)))))
      .child(v_flex().id("timeline-body").flex_1().min_h(0).p(12).gap(8).overflow_y_scrollbar()
        .when(!this.sessionId, (el) =>
          el.child(div().text_size(12).text_color(t.muted).child("打开一个跑着 Codex 的终端，这里会显示它的 prompt 时间线。")))
        .when(Boolean(this.sessionId) && this.prompts.length === 0, (el) =>
          el.child(div().text_size(12).text_color(t.muted).child("这个会话还没有 prompt 事件。")))
        .children(this.prompts.map((p) => this.card(p, t, cx))));
  }

  card(prompt, t, cx) {
    const open = this.open === prompt.at;
    const elapsed = prompt.working ? Date.now() - prompt.at : (prompt.done ?? prompt.at) - prompt.at;
    const time = prompt.working ? `进行中 ${took(elapsed)}` : took(elapsed);
    const meta = [
      prompt.edits.length ? `改 ${prompt.edits.length} 个文件` : "",
      prompt.cmds ? `跑 ${prompt.cmds} 条命令` : "",
      prompt.tools ? `工具 ${prompt.tools}` : "",
    ].filter(Boolean).join(" · ");
    return v_flex().id(`timeline-prompt-${prompt.at}`).p(9).gap(5).rounded(8).bg(t.raised).border_1().border_color(t.border)
      .cursor_pointer().on_click((_e, cx) => { this.open = open ? null : prompt.at; cx.notify(); })
      .child(h_flex().gap(6).items_center()
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child(clock(prompt.at)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).child(oneLine(prompt.prompt, 70)))
        .when(prompt.working, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.working).child(time)))
        .when(!prompt.working, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(time)))
        .when(prompt.tokens > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.muted).child(`↓ ${count(prompt.tokens)}`))))
      .when(Boolean(meta) || prompt.interrupted, (el) =>
        el.child(div().text_size(10.5).text_color(t.dim).child([meta, prompt.interrupted ? "被中断" : ""].filter(Boolean).join(" · "))))
      .when(!open && Boolean(prompt.reply), (el) =>
        el.child(div().text_size(11).text_color(t.muted).child(oneLine(prompt.reply, 100))))
      .when(open, (el) =>
        el.child(v_flex().gap(6).pt(4)
          .child(div().text_size(11).text_color(t.muted).child(prompt.prompt))
          .when(Boolean(prompt.reply), (x) => x.child(div().text_size(11).text_color(t.muted).child(prompt.reply.slice(0, MAX_REPLY))))
          .when(prompt.edits.length > 0, (x) =>
            x.child(v_flex().gap(2).children(prompt.edits.slice(0, 8).map((file) =>
              div().text_size(10.5).text_color(t.dim).child(file)))))));
  }
}
