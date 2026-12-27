// 快速加待办：从命令面板（mod.open musey-quick）或快捷键 cmd-alt-n 打开的浮层。
// 输入一行自然语言 → 写进和 musey-todo 面板共用的 data/musey-todo/tasks.json；
// 写完后 bump shared("musey-todo.rev")，已打开的待办面板会重读。
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { appHome, checking, closeOverlay, notify, props, readTextFile, setShared, theme, writeTextFile } from "herdr";
import * as fs from "fs/promises";
import { addTask, dueLabel, normalizeStore, parseQuickAdd, PRIORITY_LABEL } from "./lib/todo.js";
import { prefillTitle } from "./lib/prefill.js";

const DIR = () => `${appHome()}/data/musey-todo`;
const FILE = () => `${DIR()}/tasks.json`;
const REPEAT_LABEL = { day: "每天", weekday: "工作日", week: "每周", month: "每月" };

function summary(task, now) {
  const bits = [task.title];
  if (task.due != null) bits.push(dueLabel(task, now));
  if (task.priority) bits.push(`优先级 ${PRIORITY_LABEL[task.priority]}`);
  for (const tag of task.tags) bits.push(`#${tag}`);
  if (task.project) bits.push(`@${task.project}`);
  if (task.repeat) bits.push(REPEAT_LABEL[task.repeat]);
  return bits.join(" · ");
}

export default class QuickAdd extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.text = prefillTitle(props()?.text ?? "");
    this.input = InputState.new({ value: this.text, placeholder: "明天 15:00 交报告 #工作 @客户 !高" });
    this.input.on("change", (_e, cx) => { this.text = this.input.value(); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.add(cx));
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.store = null; // 读盘之前是 null
    this.raw = null; // 上次读 / 写的文本，写回时做 CAS
    this.busy = false;
    this.error = null;
    cx.spawn(async (cx) => {
      try { this.raw = await readTextFile(FILE()); } catch { this.raw = null; }
      this.store = normalizeStore(this.raw);
      cx.notify();
    });
  }

  add(cx) {
    const text = this.text.trim();
    if (!text || this.busy || this.store === null) return;
    let next, created;
    try {
      ({ store: next, task: created } = addTask(this.store, text, Date.now()));
    } catch (e) {
      this.error = String(e?.message ?? e);
      return cx.notify();
    }
    this.busy = true;
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (!checking()) {
          await fs.mkdir(DIR(), { recursive: true });
          let body = `${JSON.stringify(next, null, 2)}\n`;
          try {
            await writeTextFile(FILE(), body, this.raw);
          } catch {
            // 别的副本刚改过：重读最新文件，在这份上再追加一次，别盖掉别人。
            const fresh = await readTextFile(FILE()).catch(() => null);
            const merged = addTask(normalizeStore(fresh), text, Date.now());
            next = merged.store;
            created = merged.task;
            body = `${JSON.stringify(next, null, 2)}\n`;
            await writeTextFile(FILE(), body, fresh);
          }
          this.raw = body;
          setShared("musey-todo.rev", Date.now());
        }
        this.store = next;
        this.busy = false;
        notify({ title: "已加待办", body: summary(created, Date.now()), timeout: 3000 });
        closeOverlay(props().overlay);
      } catch (e) {
        this.busy = false;
        this.error = `保存失败：${e?.message ?? e}`;
        cx.notify();
      }
    });
  }

  hint() {
    const text = this.text.trim();
    if (!text) return "例：明天 15:00 交报告 #工作 @客户 !高";
    const p = parseQuickAdd(text, Date.now());
    if (!p.title) return "写点什么，回车添加";
    return summary(p, Date.now());
  }

  render() {
    const t = theme();
    const hint = this.store === null ? "正在读取待办…" : this.hint();
    return v_flex()
      .id("musey-quick")
      .track_focus(this.handle)
      .size_full()
      .min_h(0)
      .p(18)
      .gap(10)
      .bg(t.popover)
      .text_size(13)
      .text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        closeOverlay(props().overlay);
      })
      .child(
        h_flex()
          .items_center()
          .child(div().flex_1().text_size(15).font_semibold().child("快速加待办"))
          .child(div().text_size(11).text_color(t.dim).child("Esc")),
      )
      .child(
        h_flex()
          .h(36)
          .flex_none()
          .px(10)
          .gap(8)
          .items_center()
          .rounded(9)
          .border_1()
          .border_color(t.accent)
          .bg(t.background)
          .child(Input.new(this.input).flex_1().h_full().text_size(12.8).text_color(t.foreground)),
      )
      .child(
        div()
          .flex_1()
          .min_h(16)
          .truncate()
          .text_size(11)
          .text_color(this.error ? t.ansi1 : t.dim)
          .child(this.error ?? hint),
      )
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(div().flex_1().truncate().text_size(11).text_color(t.dim).child("回车添加 · 支持 明天 / 周X / 15:00 / #标签 / @项目 / !高"))
          .child(
            h_flex()
              .id("quick-cancel")
              .h(26)
              .px(9)
              .flex_none()
              .items_center()
              .rounded(7)
              .bg(t.raised)
              .border_1()
              .border_color(t.border)
              .text_size(11.5)
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.opacity(0.85))
              .on_click(() => closeOverlay(props().overlay))
              .child("取消"),
          )
          .child(
            h_flex()
              .id("quick-add")
              .h(26)
              .px(10)
              .flex_none()
              .items_center()
              .rounded(7)
              .bg(t.solid)
              .text_color(t.solid_foreground)
              .text_size(11.5)
              .font_medium()
              .cursor_pointer()
              .hover((s) => s.opacity(0.85))
              .when(this.busy, (s) => s.opacity(0.5))
              .on_click((_e, cx) => this.add(cx))
              .child(this.busy ? "保存中…" : "添加"),
          ),
      );
  }
}
