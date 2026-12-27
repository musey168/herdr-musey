// 审批收件箱：Codex 的 PermissionRequest hook 把待审批请求写进 data/musey-approvals/pending/，
// 这里列出来让你点「允许 / 拒绝」，决定写 to decisions/<id>.json，hook 读到就回给 Codex。
// 等不到回复（hook 默认等 120 秒）就自己删 pending，退回 Codex 自己的确认框。
// 当前是 YOLO（approval_policy = never）时 Codex 从不请求审批，这里会一直空着。
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, run, shared, theme, watchFolder } from "herdr";
import * as fs from "fs/promises";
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

    if (JSON.stringify(next) !== JSON.stringify(this.pending) || JSON.stringify(history) !== JSON.stringify(this.history)) {
      this.pending = next;
      this.history = history;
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

  render(cx) {
    const t = theme();
    const count = this.pending.length;
    return v_flex().id("musey-approvals").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background)
      .border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().font_semibold().child("审批"))
        .child(div().text_size(11).text_color(count > 0 ? t.working : t.dim).child(`${count} 条待审批`)))
      .child(v_flex().id("approval-body").flex_1().min_h(0).p(12).gap(8).overflow_y_scrollbar()
        .when(Boolean(this.error), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(this.error)))
        .when(count > 0, (el) => el.child(v_flex().gap(8).children(this.pending.map((item) => this.card(item, t)))))
        .when(count === 0, (el) => el.child(this.empty(t)))
        .when(this.history.length > 0, (el) => el.child(this.historyBlock(t))));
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
      .child(div().text_size(12).text_color(t.muted).child("没有待审批的请求。"))
      .child(div().text_size(11).text_color(t.dim).child(
        yolo
          ? "当前 Codex 是 YOLO 模式（approval_policy = never），不会请求审批，这里会一直空着。"
          : "Codex 请求确认时会出现在这里：点「允许」或「拒绝」；2 分钟内不点就退回 Codex 自己的确认框。",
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
