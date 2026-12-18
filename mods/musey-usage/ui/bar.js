// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/ui/bar.js
import { div, svg } from "gpui-kit";
import { HoverCard, h_flex } from "gpui-base";
import { DIMMED, ICON_SIZE, divider, levelColor, limitNumberColor, modIcon, providerIcon, usageBar } from "./kit.js";
import { DENSITY } from "../lib/view.js";
import { PANEL_CLOSE_DELAY_MS } from "../lib/mod.js";

const BAR_W = 30;
const PANEL_OPEN_DELAY_MS = 350;

const label = (text, t) => div().text_size(10.5).text_color(t.dim).child(text);

function segment(s, density, t) {
  return h_flex().gap(5).items_center().flex_none()
    // 积分这一段永远带标签：它显示的是「剩余 / 总额」，没有标签看不出是积分。
    .when(density < DENSITY.NO_LABELS || s.unit === "credits", (e) => e.child(label(s.short, t)))
    .when(density === DENSITY.FULL, (e) => e.child(usageBar(BAR_W, s.fill, null, levelColor(s.level, t), t)))
    .child(div().whitespace_nowrap().text_color(limitNumberColor(s.level, s.text, t)).child(density === DENSITY.BRIEF ? s.brief : s.text));
}

function providerGroup(g, density, t) {
  return h_flex().id(`ul-${g.providerId}`).gap(density === DENSITY.FULL ? 10 : 8).items_center().flex_none()
    .opacity(g.dim ? DIMMED : 1)
    .child(providerIcon(g.providerId, g.icon, t.foreground))
    .when(g.mark != null, (e) => e.child(div().text_color(t.dim).child(g.mark)))
    .children(g.segments.map((s) => segment(s, density, t)));
}

function limitsTrigger({ model, density, onHover }, t) {
  const content = h_flex().id("ul-content").gap(14).items_center().flex_none().on_hover(onHover);
  if (model.empty) content.child(div().id("ul-empty").child(svg(modIcon("gauge")).size(14)));
  model.groups.forEach((g, i) => {
    if (i > 0) content.child(divider(t));
    content.child(providerGroup(g, density, t));
  });
  return content;
}

export function statusBar(bar, t) {
  return h_flex().id("root").size_full().px(12).items_center().justify_start().overflow_hidden()
    .bg(t.chrome).when(bar.border !== false, (e) => e.border_t(1).border_color(t.border)).text_size(11.8).text_color(t.muted)
    .on_size_change(bar.onResize)
    .child(HoverCard.new("ul-panel").anchor("bottom_left").open_delay(PANEL_OPEN_DELAY_MS).close_delay(PANEL_CLOSE_DELAY_MS)
      .trigger(limitsTrigger(bar, t))
      .content(bar.panel));
}
