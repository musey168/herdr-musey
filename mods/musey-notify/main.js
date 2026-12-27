// 通知中心。任何 notify()（Herdr 自己的 agent 提醒、Codex hooks、各个 mod）都先经过
// toast 槽位的副本：它把通知记进共享队列，关掉 app 画的右下角提示条，改由布局里悬浮在
// 右上角的 stack 副本绘制；Herdr 窗口不在前台时，同时发一条 macOS 系统通知。

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { checking, closeOverlay, exec, hc, home, props, run, setShared, shared, settings, theme, window } from "herdr";
import { isNeedsYou, questionOf } from "./lib/alerts.js";
import {
  QUEUE_KEY,
  addItem,
  dismissItem,
  itemFromProps,
  isHidden,
  notifierArgs,
  osascriptArgs,
  parseQueue,
  pruneItems,
  settleSys,
} from "./lib/notify.js";

const DOT = { error: "blocked", warning: "working", success: "done", info: "accent" };
const TICK_MS = 400;

const notifierBin = () => `${home()}/Applications/Herdr Notify.app/Contents/MacOS/terminal-notifier`;
const herdrApp = () => `${home()}/.local/bin/herdr-app`;

const readQueue = () => parseQueue(shared(QUEUE_KEY));
const soundOn = () => settings()?.sounds?.enabled === true;

export default class Notify extends View {
  init(_props, cx) {
    this.copied = "";
    this.sendingSys = new Set();
    if (checking()) return;
    const p = props() ?? {};
    if (p.role === "stack") {
      cx.timer.every(TICK_MS, (cx) => {
        this.expire(cx);
        this.sendPendingSys(cx);
      });
      return;
    }
    if (!p.overlay) return;
    let deferred = false;
    try {
      deferred = this.publish(p, cx);
    } catch (error) {
      console.log(`musey-notify: 处理通知失败：${error?.message ?? error}`);
    }
    if (!deferred) closeOverlay(p.overlay);
  }

  // toast 槽位：入队 + 不在前台时发系统通知。需要异步补正文时返回 true，由异步任务收尾后再关 overlay。
  publish(p, cx) {
    if (isHidden(p)) return false;
    const now = Date.now();
    const item = itemFromProps(p, now);
    if (!item.id) return false;
    const terminal =
      item.action?.name === "agent.focus" && typeof item.action.args?.terminal === "string" ? item.action.args.terminal : null;
    // Herdr 自己发的「needs you」提醒正文只有 space / tab 名：读终端屏幕，把它正在问的那句补进 body。
    if (isNeedsYou(item.title) && terminal && !checking()) {
      cx.spawn(async () => {
        let body = "";
        try {
          // hc 可能慢，但 overlay 关掉后本 copy 的任务会被取消，所以等它（最多 1.5 秒）再关。
          const r = await Promise.race([hc(["read", terminal, "--lines", "60"]), cx.sleep(1500).then(() => null)]);
          if (r?.code === 0) body = questionOf(r.stdout) ?? "";
        } catch {
          body = "";
        }
        this.commit({ ...item, body: body || item.body }, now);
        closeOverlay(p.overlay);
      });
      return true;
    }
    this.commit(item, now);
    return false;
  }

  commit(item, now) {
    const w = window();
    if (!w || !w.active || !w.visible) item = { ...item, sysPending: true };
    setShared(QUEUE_KEY, addItem(pruneItems(readQueue(), now), item));
  }

  // 常驻的 stack 副本负责发系统通知：toast overlay 会立刻关闭，挂在它上面的任务活不到 exec 返回。
  sendPendingSys(cx) {
    for (const item of readQueue()) {
      if (!item.sysPending || this.sendingSys.has(item.id)) continue;
      this.sendingSys.add(item.id);
      cx.spawn(async () => {
        if (!readQueue().some((q) => q.id === item.id && q.sysPending)) {
          this.sendingSys.delete(item.id);
          return;
        }
        let sent = false;
        try {
          await exec(notifierBin(), notifierArgs(item, { herdrApp: herdrApp(), sound: soundOn() }), { timeout: 10000 });
          sent = true;
        } catch (error) {
          console.log(`musey-notify: terminal-notifier 失败：${error?.message ?? error}`);
        }
        if (!sent) {
          try {
            await exec("/usr/bin/osascript", osascriptArgs(item), { timeout: 10000 });
            sent = true;
          } catch (error) {
            console.log(`musey-notify: osascript 失败：${error?.message ?? error}`);
          }
        }
        this.sendingSys.delete(item.id);
        setShared(QUEUE_KEY, settleSys(readQueue(), item.id, sent));
      });
    }
  }

  activate(item, cx) {
    if (item.action?.name) run(item.action.name, item.action.args ?? {});
    setShared(QUEUE_KEY, dismissItem(readQueue(), item.id));
    if (item.sys) {
      cx.spawn(async () => {
        try {
          await exec(notifierBin(), ["-remove", item.group], { timeout: 5000 });
        } catch {
          // 系统通知本身已经在别处被点掉或清掉了
        }
      });
    }
    cx.notify();
  }

  card(t, item, cx) {
    const login = /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(item.body);
    const command = login ? `hc machine login ${login[1]}` : null;
    const title = login ? `${login[1]} 需要登录，请运行` : item.title;
    const body = login ? "" : item.body;
    return h_flex()
      .id(`musey-notify-${item.id}`)
      .w_full()
      .px(12)
      .py(9)
      .gap(10)
      .items_center()
      .rounded(8)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.activate(item, cx))
      .child(
        item.icon
          ? image(item.icon).w(18).h(18).flex_none()
          : div().size(8).rounded(4).flex_none().bg(t[DOT[item.level] ?? "accent"]),
      )
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(div().truncate().font_semibold().text_size(13).text_color(t.foreground).child(title))
          .when(Boolean(body), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(body)))
          .when(Boolean(login), (el) =>
            el.child(
              h_flex()
                .gap(8)
                .items_center()
                .child(div().flex_1().min_w(0).truncate().tooltip(command).text_size(12).text_color(t.muted).child(command))
                .child(
                  div()
                    .id(`musey-notify-copy-${item.id}`)
                    .flex_none()
                    .px(6)
                    .py(3)
                    .rounded(4)
                    .bg(t.raised)
                    .text_size(12)
                    .text_color(t.foreground)
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover))
                    .on_click((_e, cx) => {
                      cx.stop_propagation();
                      cx.write_to_clipboard(command);
                      this.copied = item.id;
                      cx.notify();
                    })
                    .child(this.copied === item.id ? "已复制" : "复制"),
                ),
            ),
          ),
      );
  }

  // stack 副本：到期的条目从共享队列里清掉（setShared 会触发重绘）
  expire(cx) {
    const queue = readQueue();
    if (!queue.length) return;
    const next = pruneItems(queue, Date.now());
    if (next.length === queue.length) return;
    setShared(QUEUE_KEY, next);
    cx.notify();
  }

  render(cx) {
    const p = props() ?? {};
    if (p.role !== "stack") return div();
    const t = theme();
    const queue = pruneItems(readQueue(), Date.now());
    if (!queue.length) return div();
    return v_flex()
      .id("musey-notify-stack")
      .w(340)
      .p(4)
      .gap(2)
      .children(queue.slice().reverse().map((item) => this.card(t, item, cx)));
  }
}
