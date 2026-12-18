// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/ui/settings.js
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { iconButton, providerIcon, rule } from "./kit.js";
import { panelShell } from "./panel.js";
import { settingsRows } from "../lib/settings.js";

const DATA_NOTE = "数据来源：MiniMax 官方接口（token_plan/remains_percent，兜底 coding_plan/remains；积分走 credit/details）。取不到就显示数据不可用，不显示假数字。";

function checkBox(on, t) {
  return div().size(13).rounded(3).border(1).border_color(on ? t.accent : t.input).bg(on ? t.accent : t.popover)
    .flex().items_center().justify_center().text_size(9).text_color(t.accent_foreground).child(on ? "✓" : "");
}

function toggling(onToggle) {
  return (_e, cx) => {
    onToggle();
    cx.notify();
  };
}

function withBox(row, { on, label, extra, onToggle }, t) {
  return row.gap(8).items_center().py(3).cursor_pointer()
    .on_click(toggling(onToggle))
    .child(checkBox(on, t))
    .children(label)
    .when(extra != null, (e) => e.child(div().text_color(t.dim).truncate().child(extra)));
}

function check({ id, indent = 0 }, box, t) {
  return h_flex().id(id).pl(indent).rounded(4).hover((s) => s.bg(t.hover)).child(withBox(h_flex().flex_1().min_w(0), box, t));
}

const text = (content, color) => div().text_color(color).child(content);

function providerChecks(row, act, t) {
  const p = row.provider;
  const color = row.dim ? t.dim : t.foreground;
  const head = check({ id: `p-${p.id}` }, {
    on: row.on,
    label: [providerIcon(p.id, p.icon, color), text(p.name, color)],
    onToggle: () => act.toggleProvider(p.id),
    extra: row.reason,
  }, t);
  const windows = row.windows.map((w) => check({ id: `w-${p.id}-${w.id}`, indent: 21 }, {
    on: w.on,
    label: [text(w.long, row.on ? t.muted : t.dim)],
    onToggle: () => act.toggleWindow(p.id, w.id, w.offBarByDefault),
  }, t));
  return [head, ...windows];
}

function header(canGoBack, act, t) {
  return h_flex().gap(6).items_center().h(24)
    .when(canGoBack, (e) => e.child(iconButton({ id: "ul-back", icon: "back", label: "回到额度", enabled: true, onClick: (cx) => act.show("limits", cx) }, t)))
    .child(div().font_semibold().child("设置"));
}

export function settingsPanel(canGoBack, states, panel) {
  const { t, act, prefs } = panel;
  return panelShell(panel)
    .child(header(canGoBack, act, t))
    .child(v_flex().gap(1).children(settingsRows(prefs, states, panel.providers).flatMap((row) => providerChecks(row, act, t))))
    .child(rule(t))
    .child(check({ id: "opt-reset-time" }, { on: prefs.showResetTime, label: [text("始终显示重置倒计时", t.foreground)], onToggle: act.toggleResetTime }, t))
    .child(check({ id: "opt-bars" }, { on: prefs.showBars, label: [text("显示进度条", t.foreground)], onToggle: act.toggleBars }, t))
    .child(rule(t))
    .child(div().text_size(10.5).text_color(t.dim).child(DATA_NOTE));
}
