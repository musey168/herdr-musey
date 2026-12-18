// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/ui/panel.js
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { iconButton, rule } from "./kit.js";
import { limitsGroup } from "./card.js";

const PANEL_W = 340;

export function panelShell(panel) {
  const { t, act } = panel;
  return v_flex().id("ul-panel-body").w(PANEL_W).p(12).gap(10).rounded(8).border(1).border_color(t.border).bg(t.popover).shadow_lg()
    .text_size(12).text_color(t.foreground)
    .on_hover((on, cx) => act.hoverPanel(on, cx));
}

function footer(panel) {
  const { t, act, cooling } = panel;
  return h_flex().gap(2).justify_end().items_center()
    .child(iconButton({ id: "ul-refresh", icon: "refresh", label: cooling ? "正在刷新…" : "立即刷新", enabled: !cooling, onClick: act.refresh }, t))
    .child(iconButton({ id: "ul-settings", icon: "gear", label: "设置", enabled: true, onClick: (cx) => act.show("settings", cx) }, t));
}

export function limitsPanel(model, panel) {
  const body = panelShell(panel);
  model.groups.forEach((g, i) => {
    if (i > 0) body.child(rule(panel.t));
    body.child(limitsGroup(g, model.arrows, panel));
  });
  return body.child(rule(panel.t)).child(footer(panel));
}
