// 待答收件箱：两件事放在一个面板里——
//   1. 提问：Codex 一个 turn 以纯文本提问结束时（hooks.sessions 里 last_event 是 Stop），
//      做成卡片，输入答案用 `hc send` 发回那个终端（抄了 herdr-agent-ask 的思路，见 SOURCE.md）。
//   2. 审批：Codex 的 PermissionRequest hook 把待审批请求写进 data/musey-approvals/pending/，
//      点「允许 / 拒绝」写 decisions/<id>.json，hook 读到就回给 Codex；等不到回复（默认 120 秒）
//      就删 pending、退回 Codex 自己的确认框。YOLO（approval_policy = never）时不会出现审批。
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { appHome, checking, hc, run, shared, theme, watchFolder } from "herdr";
import * as fs from "fs/promises";
import { asksFromSessions, clipAsk } from "./lib/asks.js";
import {
  BEHAVIOR_LABEL,
  ageLabel,
  clockLabel,
  decisionPayload,
  isYoloMode,
  listPending,
  parseHistory,
  toolDetail,
} from "./lib/approvals.js";

const DIR = () => `${appHome()}/data/musey-approvals`;
const PENDING_DIR = () => `${DIR()}/pending`;
const DECISIONS_DIR = () => `${DIR()}/decisions`;
const HISTORY_FILE = () => `${DIR()}/history.jsonl`;

export default class Approvals extends View {
  init(_props, cx) {
    this.pending = [];
    this.history = [];
    this.asks = []; // Codex 停在提问上的会话
    this.replies = new Map(); // ask id -> InputState
    this.answeredAt = new Map(); // ask id -> 我回答的时间（同一会话下一次 Stop 之前不再弹）
    this.answering = new Set(); // 正在 hc send 的 ask id
    this.busy = new Set(); // 正在写回复的请求 id
    this.error = null;

    cx.spawn(async (cx) => {
      await this.reload(cx);
    });
    // hook 写 pending/ 时立刻刷新；watchFolder 被回收时靠下面的 1 秒 tick 兜底。
    cx.spawn(async (cx) => {
      for (;;) {
        try {
          await watchFolder(PENDING_DIR());
        } catch {
          await cx.sleep(1000);
        }
        await this.reload(cx);
      }
    });
    cx.timer.every(1000, (cx) => {
      cx.spawn(async () => {
        await this.reload(cx);
      });
    });
  }

  async reload(cx) {
    if (checking()) return;
    let names = [];
    try {
      names = (await fs.readdir(PENDING_DIR())).map((entry) => entry.name ?? entry).filter((name) => name.endsWith(".json"));
    } catch {
      names = [];
    }
    const records = [];
    for (const name of names) {
      try {
        records.push(JSON.parse(await fs.readFile(`${PENDING_DIR()}/${name}`, "utf8")));
      } catch {
        // 文件正在写 / 被删：下一轮再看
      }
    }
    const next = listPending(records, Date.now());

    let text = "";
    try {
      text = await fs.readFile(HISTORY_FILE(), "utf8");
    } catch {
      text = "";
    }
    const history = parseHistory(text);
    const now = Date.now();
    const asks = asksFromSessions(shared("hooks.sessions"), now).filter((ask) => {
      const answered = this.answeredAt.get(ask.id);
      return !answered || ask.at > answered;
    });
    // InputState 只能在 init 或事件回调里建，不能在 render 里建，所以新卡片的输入框在这里建好。
    for (const ask of asks) {
      if (this.replies.has(ask.id)) continue;
      const state = InputState.new({ placeholder: "回答它…（回车发送）" });
      state.on("submit", (_e, cx) => this.answer(ask, cx));
      this.replies.set(ask.id, state);
    }
    const live = new Set(asks.map((ask) => ask.id));
    for (const id of [...this.replies.keys()]) if (!live.has(id)) this.replies.delete(id);

    if (
      JSON.stringify(next) !== JSON.stringify(this.pending) ||
      JSON.stringify(history) !== JSON.stringify(this.history) ||
      JSON.stringify(asks) !== JSON.stringify(this.asks)
    ) {
      this.pending = next;
      this.history = history;
      this.asks = asks;
      cx.notify();
    }
  }

  async decide(item, behavior, cx) {
    if (this.busy.has(item.id) || checking()) return;
    this.busy.add(item.id);
    this.error = null;
    try {
      await fs.mkdir(DECISIONS_DIR(), { recursive: true });
      await fs.writeFile(`${DECISIONS_DIR()}/${item.id}.json`, JSON.stringify(decisionPayload(behavior)));
      this.pending = this.pending.filter((pending) => pending.id !== item.id);
    } catch (e) {
      this.error = `回复失败：${e?.message ?? e}`;
    } finally {
      this.busy.delete(item.id);
    }
    cx.notify();
  }

  focus(item) {
    if (item.terminal) run("agent.focus", { terminal: item.terminal });
  }

  // 答案用 `hc send` 发回那个终端；发送后会话会收到 UserPromptSubmit，卡片自己消失。
  async answer(ask, cx) {
    const state = this.replies.get(ask.id);
    const text = String(state?.value() ?? "").trim();
    if (!text || !ask.terminal || this.answering.has(ask.id) || checking()) return;
    this.answering.add(ask.id);
    this.error = null;
    cx.notify();
    try {
      const r = await hc(["send", ask.terminal, text]);
      if (r.code !== 0) throw new Error((r.stderr || r.stdout || "").trim() || `hc send 退出码 ${r.code}`);
      state.set_value("");
      this.replies.delete(ask.id);
      this.answeredAt.set(ask.id, Date.now());
      this.asks = this.asks.filter((item) => item.id !== ask.id);
    } catch (e) {
      this.error = `发送失败：${e?.message ?? e}`;
    }
    this.answering.delete(ask.id);
    cx.notify();
  }

  render(cx) {
    const t = theme();
    const count = this.pending.length;
    const asks = this.asks.length;
    return v_flex().id("musey-approvals").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background)
      .border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().font_semibold().child("待答"))
        .child(div().text_size(11).text_color(asks + count > 0 ? t.working : t.dim).child(`${asks + count} 条待处理`)))
      .child(v_flex().id("approval-body").flex_1().min_h(0).p(12).gap(8).overflow_y_scrollbar()
        .when(Boolean(this.error), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(this.error)))
        .when(asks > 0, (el) => el.child(v_flex().id("ask-list").gap(8)
          .child(div().text_size(10.5).font_semibold().text_color(t.dim).child(`Codex 在问你（${asks}）`))
          .children(this.asks.map((ask) => this.askCard(ask, t, cx)))))
        .when(count > 0, (el) => el.child(v_flex().gap(8).children(this.pending.map((item) => this.card(item, t)))))
        .when(count === 0 && asks === 0, (el) => el.child(this.empty(t)))
        .when(this.history.length > 0, (el) => el.child(this.historyBlock(t))));
  }

  askCard(ask, t, cx) {
    const state = this.replies.get(ask.id);
    const sending = this.answering.has(ask.id);
    let actions = h_flex().gap(6).items_center();
    if (state) {
      actions = actions.child(
        div().id(`ask-reply-${ask.id}`).h(28).flex_1().min_w(0).px(9).flex().items_center().rounded(7)
          .border_1().border_color(t.input).bg(t.background)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(state).h_full().w_full().text_size(12)),
      );
      if (ask.terminal) {
        actions = actions.child(this.button(`ask-send-${ask.id}`, sending ? "发送中…" : "发送", t, true,
          (cx) => this.answer(ask, cx)));
      }
    }
    if (ask.terminal) {
      actions = actions.child(this.button(`ask-focus-${ask.id}`, "去终端", t, false,
        () => this.focus({ terminal: ask.terminal })));
    }
    return v_flex().id(`ask-${ask.id}`).p(10).gap(6).rounded(8).bg(t.raised).border_1().border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().font_semibold().text_size(12).child("提问"))
        .child(div().flex_1())
        .child(div().text_size(10).text_color(t.dim).child(ageLabel(ask.at))))
      .child(div().text_size(11.5).text_color(t.muted).child(clipAsk(ask.text)))
      .child(actions);
  }

  card(item, t) {
    const detail = toolDetail(item.toolInput);
    const meta = [item.terminal, ageLabel(item.ts)].filter(Boolean).join(" · ");
    return v_flex().id(`approval-${item.id}`).p(10).gap(6).rounded(8).bg(t.raised).border_1().border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().font_semibold().text_size(12).child(item.toolName))
        .child(div().flex_1())
        .when(Boolean(meta), (el) => el.child(div().text_size(10).text_color(t.dim).child(meta))))
      .when(Boolean(detail), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(detail)))
      .when(Boolean(item.cwd), (el) => el.child(div().text_size(10.5).text_color(t.dim).child(item.cwd)))
      .child(h_flex().gap(6).items_center()
        .child(this.button(`approval-allow-${item.id}`, "允许", t, true, (cx) => this.decide(item, "allow", cx)))
        .child(this.button(`approval-deny-${item.id}`, "拒绝", t, false, (cx) => this.decide(item, "deny", cx)))
        .child(div().flex_1())
        .when(Boolean(item.terminal), (el) =>
          el.child(this.button(`approval-focus-${item.id}`, "去终端", t, false, (cx) => this.focus(item, cx)))));
  }

  empty(t) {
    const yolo = isYoloMode(shared("hooks.sessions"));
    return v_flex().id("approval-empty").gap(6)
      .child(div().text_size(12).text_color(t.muted).child("没有待答的提问或审批。"))
      .child(div().text_size(11).text_color(t.dim).child(
        yolo
          ? "Codex 一个 turn 以提问结束时会出现在这里，直接输入回答即可；当前是 YOLO（approval_policy = never），不会出现审批。"
          : "Codex 提问或请求确认时会出现在这里：提问直接输入回答；审批点「允许」或「拒绝」，2 分钟内不点就退回 Codex 自己的确认框。",
      ));
  }

  historyBlock(t) {
    return v_flex().id("approval-history").gap(4).pt(6)
      .child(div().text_size(10.5).font_semibold().text_color(t.dim).child("最近处理"))
      .children(this.history.map((entry) =>
        h_flex().id(`approval-history-${entry.id}`).gap(6).items_center().text_size(11).text_color(t.muted)
          .child(div().flex_none().text_color(entry.behavior === "allow" ? t.ansi2 : entry.behavior === "deny" ? t.ansi1 : t.dim)
            .child(BEHAVIOR_LABEL[entry.behavior] ?? entry.behavior))
          .child(div().min_w(0).truncate().text_color(t.muted).child(entry.toolName))
          .child(div().flex_1())
          .child(div().flex_none().text_size(10).text_color(t.dim).child(clockLabel(entry.decidedAt || entry.ts)))));
  }

  button(id, label, t, solid, onClick) {
    return h_flex().id(id).h(26).px(10).flex_none().items_center().justify_center().rounded(7).text_size(11.5).cursor_pointer()
      .bg(solid ? t.solid : t.raised).text_color(solid ? t.solid_foreground : t.muted)
      .border_1().border_color(solid ? t.solid : t.border).hover((s) => s.opacity(0.85))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => onClick(cx)).child(label);
  }
}
