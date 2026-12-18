// 路由视图：magpie 的分组树，成员与嵌套分组逐层显示。
// 动画抄 magpie 界面（yetone/magpie internal/gui/assets/plugins/routing/routing.css）：
// rppulse（50% 透明度 .3）用在活跃成员上，rtin（淡入上移）用在展开上。
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, window, closeOverlay, shared, setShared, checking } from "herdr";
import { loadRouting } from "./magpie.js";

const REFRESH_MS = 4000;
export const KEY_OVERLAY = "musey-routing.overlay";

export default class RoutingView extends View {
  init(_props, cx) {
    this.roots = [];
    this.expanded = new Set();
    this.active = new Set();
    this.inflight = 0;
    this.error = "";
    this.updatedAt = null;
    this.loading = false;
    // herdr-app check 只把 mod 加载一次，不该去跑 magpie。
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(REFRESH_MS, (next) => this.refresh(next));
  }

  refresh(cx) {
    if (this.loading) return;
    // 窗口不在前面时不跑 magpie（省电）；但最多落后 30 秒，
    // 免得窗口刚回到前面时看到的还是旧状态。
    if (window() && window().visible === false && Date.now() - (this.updatedAt?.getTime() ?? 0) < 30_000) return;
    this.loading = true;
    cx.spawn(async (later) => {
      try {
        const data = await loadRouting();
        this.roots = data.roots;
        this.active = data.active;
        this.inflight = data.inflight;
        this.error = "";
        this.updatedAt = new Date();
        // 嵌套分组默认全展开：路由树一眼看到底，点一下再收起。
        this.expanded = new Set(allGroups(this.roots).map((g) => g.id));
      } catch (e) {
        this.error = String(e?.message ?? e);
      } finally {
        this.loading = false;
        later.notify();
      }
    });
  }

  statusText() {
    if (this.error) return `读取失败：${this.error}`;
    if (!this.updatedAt) return "正在读取 magpie 的分组…";
    const at = clock(this.updatedAt);
    const live = this.inflight ? ` · ${this.inflight} 个请求在跑` : "";
    return `${at} 更新${live}`;
  }

  group(node, depth) {
    const t = theme();
    const open = this.expanded.has(node.id);
    const models = modelsOf(node);
    const ready = models.filter((c) => c.ready).length;
    const row = h_flex().id(`group-${node.id}`).h(26).px(6).pl(6 + depth * 14).gap(6).items_center().rounded(6)
      .hover((s) => s.bg(t.hover)).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => { if (open) this.expanded.delete(node.id); else this.expanded.add(node.id); })
      .child(div().w(14).flex_none().child(svg(open ? "mods/musey-routing/chevron-down.svg" : "mods/musey-routing/chevron-right.svg").size(12).text_color(t.dim)))
      .child(div().text_size(12.5).text_color(t.foreground).child(node.name))
      .child(div().text_size(11).text_color(t.dim).child(node.id))
      .child(div().text_size(11).text_color(t.muted).child(node.routing))
      .child(div().text_size(11).text_color(t.dim).child(models.length ? `${ready}/${models.length} 就绪` : `${groupsOf(node).length} 个子分组`))
      .when(node.rules > 0, (el) => el.child(div().text_size(11).text_color(t.dim).child(`${node.rules} 条规则`)));
    const kids = open
      ? (node.error
        ? [div().px(6 + (depth + 1) * 14).text_size(11).text_color(t.blocked).child(`读取失败：${node.error}`)]
        : node.children.map((c) => (c.type === "group" ? this.group(c, depth + 1) : this.model(c, depth + 1))))
      : [];
    return v_flex().id(`group-wrap-${node.id}`).child(row).children(kids);
  }

  model(node, depth) {
    const t = theme();
    const live = this.active.has(node.ref);
    return h_flex().id(`model-${node.ref}`).h(22).px(6).pl(6 + depth * 14).gap(6).items_center()
      .child(div().w(14).flex_none())
      .child(div().size(6).flex_none().rounded_full().bg(live ? t.working : node.ready ? t.muted : t.dim)
        .when(live, (el) => el.loop("opacity", { from: 1, to: .3, period: 1200 })))
      .child(div().text_size(12).text_color(node.ready ? t.foreground : t.dim).child(node.ref))
      .when(!node.ready && node.note, (el) => el.child(div().text_size(10.5).text_color(t.dim).child(node.note)))
      .when(live, (el) => el.child(div().text_size(10.5).text_color(t.working).child("活跃")));
  }

  render(cx) {
    const t = theme();
    const header = h_flex().h(34).px(10).gap(8).items_center().border_b(1).border_color(t.border).flex_none()
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child("路由"))
      .child(div().text_size(11).text_color(this.error ? t.blocked : t.dim).child(this.statusText()))
      .child(h_flex().flex_1())
      .child(div().id("routing-refresh").h(24).px(8).rounded(6).text_size(11.5).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => this.refresh(cx)).child("刷新"))
      .child(div().id("routing-close").size(24).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => { closeOverlay(props()?.overlay); setShared(KEY_OVERLAY, null); })
        .child(svg("mods/musey-routing/x.svg").size(12)));
    const body = v_flex().flex_1().min_h(0).overflow_y_scrollbar().px(6).py(6).gap(1);
    if (this.error) {
      body.child(v_flex().px(8).py(6).rounded(6).bg(t.chrome).child(div().text_size(12).text_color(t.blocked).child(`读取 magpie 分组失败：${this.error}`)));
    } else if (!this.roots.length) {
      body.child(div().px(8).py(6).text_size(12).text_color(t.dim).child(this.updatedAt ? "magpie 没有可用的分组" : "正在读取 magpie 的分组…"));
    } else {
      for (const g of this.roots) body.child(this.group(g, 0));
    }
    return v_flex().w(520).h(460).bg(t.chrome).text_size(12.5).child(header).child(body);
  }
}

// 分组树里的成员（含嵌套分组里的），用来算「就绪」的比例。
function modelsOf(node) {
  const out = [];
  for (const c of node.children ?? []) {
    if (c.type === "model") out.push(c);
    else out.push(...modelsOf(c));
  }
  return out;
}

function groupsOf(node) {
  return (node.children ?? []).filter((c) => c.type === "group");
}

function allGroups(nodes, out = []) {
  for (const n of nodes ?? []) {
    if (n.type !== "group") continue;
    out.push(n);
    allGroups(n.children, out);
  }
  return out;
}

// 24 小时制的中文时刻：QuickJS 的 toLocaleTimeString 不认 hour12:false。
function clock(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}
