// 「发给 Codex 会话…」对话框：终端右键菜单打开，带 props { text, cwd }。
// 列出最近 Codex 会话（musey-codex/lib/codex_sessions.py），选中一条后用官方
// `codex queue` 把选中内容排队发过去；↑/↓ 选会话，Enter 发送，Esc 关闭。
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, home, notify, props, theme } from "herdr";
import { parseQueueResult, parseThreadsResult, queueArgs, shortThreadId } from "./lib/queue.js";
import { terminalMessage } from "./lib/message.js";

const message = (e) => (e instanceof Error ? e.message : String(e));

export default class CodexSend extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.cwd = props()?.cwd ?? null;
    this.source = String(props()?.text ?? "");
    this.message = terminalMessage(this.source, this.cwd);
    this.threads = null; // null = 还没拉过
    this.busy = false;
    this.sending = false;
    this.error = null;
    this.threadId = null;
    if (!checking()) this.load(cx);
  }

  close() {
    closeOverlay(props()?.overlay);
  }

  load(cx) {
    if (this.busy) return;
    this.busy = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let parsed;
      try {
        const script = `${appHome()}/mods/musey-codex/lib/codex_sessions.py`;
        const args = ["-u", script, "--app-home", appHome(), "--targets-json", "[]"];
        parsed = parseThreadsResult(await exec("python3", args, { timeout: 15000 }));
      } catch (e) {
        parsed = parseThreadsResult(e);
      }
      this.busy = false;
      this.threads = parsed.threads;
      this.error = parsed.error;
      if (!this.threadId || !this.threads.some((t) => t.id === this.threadId)) this.threadId = this.threads[0]?.id ?? null;
      cx.notify();
    });
  }

  send(cx) {
    if (this.sending) return;
    if (!this.message) {
      this.error = "没有可发送的选中文本：先在终端里选中内容再右键。";
      return cx.notify();
    }
    const thread = this.threads?.find((t) => t.id === this.threadId);
    if (!thread) {
      this.error = "先选一个 Codex 会话。";
      return cx.notify();
    }
    let args;
    try {
      args = queueArgs(thread.id, this.message);
    } catch (e) {
      this.error = message(e);
      return cx.notify();
    }
    this.sending = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let parsed;
      try {
        parsed = parseQueueResult(await exec("codex", args, { cwd: thread.cwd || home(), timeout: 20000 }));
      } catch (e) {
        parsed = parseQueueResult(e);
      }
      this.sending = false;
      if (!parsed.ok) {
        this.error = parsed.error;
        cx.notify();
        return;
      }
      notify({ title: "已发给 Codex 会话", body: thread.name, timeout: 3000 });
      closeOverlay(props()?.overlay);
    });
  }

  render() {
    const t = theme();
    const list = this.threads ?? [];
    const button = (id, label, primary, disabled, onClick) =>
      h_flex()
        .id(id)
        .h(28)
        .px(11)
        .flex_none()
        .items_center()
        .rounded(7)
        .bg(primary ? t.solid : t.raised)
        .text_color(primary ? t.solid_foreground : t.foreground)
        .border_1()
        .border_color(primary ? t.solid : t.input)
        .text_size(12)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.opacity(0.88))
        .when(disabled, (s) => s.opacity(0.45))
        .on_click((_e, cx) => {
          if (!disabled) onClick(cx);
        })
        .child(label);
    return v_flex()
      .id("codex-send")
      .track_focus(this.handle)
      .size_full()
      .min_h(0)
      .p(18)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          this.close();
          return;
        }
        const i = list.findIndex((thread) => thread.id === this.threadId);
        if (e.key === "down" && list.length) this.threadId = list[(i + 1 + list.length) % list.length].id;
        else if (e.key === "up" && list.length) this.threadId = list[(i - 1 + list.length) % list.length].id;
        else if (e.key === "enter") {
          cx.stop_propagation();
          this.send(cx);
          return;
        } else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().text_size(15).font_semibold().child("发给 Codex 会话"))
          .child(div().text_size(11).text_color(t.dim).child("Esc")),
      )
      .child(
        div()
          .text_size(11.5)
          .text_color(t.dim)
          .child(this.source.trim() ? `将发送（${this.message.length} 字）：` : "没有选中文本：先在终端里选中要发送的内容。"),
      )
      .child(
        div()
          .id("cs-preview")
          .flex_none()
          .max_h(96)
          .min_h(0)
          .overflow_y_scrollbar()
          .p(8)
          .rounded(8)
          .bg(t.background)
          .border_1()
          .border_color(t.border)
          .text_size(11)
          .text_color(t.muted)
          .child(this.message || "（空）"),
      )
      .child(
        h_flex()
          .items_center()
          .gap(6)
          .child(
            div()
              .flex_1()
              .text_size(11.5)
              .font_medium()
              .text_color(t.dim)
              .child(list.length ? `选择会话（最近 ${list.length} 个）` : "选择会话"),
          )
          .child(button("cs-refresh", this.busy ? "刷新中…" : "刷新", false, this.busy || this.sending, (cx) => this.load(cx))),
      )
      .child(
        v_flex()
          .id("cs-threads")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .when(this.busy && list.length === 0, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child("正在拉取 Codex 会话…")))
          .when(!this.busy && list.length === 0, (el) =>
            el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error ?? "没有找到可发话的 Codex 会话。")),
          )
          .children(
            list.map((thread) => {
              const on = thread.id === this.threadId;
              return v_flex()
                .id(`cs-thread-${thread.id}`)
                .flex_none()
                .gap(1)
                .px(8)
                .py(5)
                .mx(2)
                .rounded(6)
                .cursor_pointer()
                .bg(on ? t.selected : t.background)
                .border_1()
                .border_color(on ? t.accent : t.border)
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => {
                  this.threadId = thread.id;
                  this.error = null;
                  cx.notify();
                })
                .child(
                  h_flex()
                    .gap(6)
                    .items_center()
                    .child(div().flex_1().min_w(0).truncate().text_size(12).child(thread.name))
                    .child(div().flex_none().text_size(10).text_color(t.dim).child(shortThreadId(thread.id))),
                )
                .child(div().min_w(0).truncate().text_size(10).text_color(t.dim).child(thread.cwd || "（未知目录）"));
            }),
          ),
      )
      .when(Boolean(this.error) && list.length > 0, (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(this.error)))
      .child(
        h_flex()
          .gap(8)
          .justify_end()
          .child(button("cs-cancel", "取消", false, this.sending, () => this.close()))
          .child(
            button("cs-send", this.sending ? "发送中…" : "发送", true, this.sending || !this.message || list.length === 0, (cx) => this.send(cx)),
          ),
      );
  }
}
