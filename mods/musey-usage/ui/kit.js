// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/ui/kit.js
import { div, image, svg } from "gpui-kit";
import { PROVIDERS } from "../providers/index.js";
import { MOD } from "../lib/mod.js";
import { UNAVAILABLE } from "../lib/format.js";

export const NO_READING = "—";
export const DIMMED = 0.55;
export const LEFT_COLUMN_W = 66;
export const PERCENT_COLUMN_W = 36;
export const CREDITS_COLUMN_W = 96;
export const CREDITS_BAR_W = 60;
export const ICON_SIZE = 13;

export const modIcon = (name) => `mods/${MOD}/icons/${name}.svg`;

const ONE_COLOR_GLYPHS = new Set(PROVIDERS.filter((p) => p.oneColorGlyph).map((p) => p.id));

export function providerIcon(id, path, color) {
  return ONE_COLOR_GLYPHS.has(id) ? svg(path).size(ICON_SIZE).text_color(color) : image(path).size(ICON_SIZE);
}

export function levelColor(level, t) {
  if (level === "hot") return t.ansi1 ?? t.blocked;
  if (level === "warn") return t.ansi3 ?? t.done;
  return t.ansi2 ?? t.working;
}

export const limitNumberColor = (level, text, t) => (text === NO_READING || text === UNAVAILABLE ? t.dim : levelColor(level, t));

export function usageBar(width, fill, tick, color, t) {
  return div().relative().w(width).h(4).rounded(2).bg(t.border).flex_none()
    .child(div().absolute().left(0).top(0).h(4).rounded(2).w(Math.round(width * fill)).bg(color));
}

export const divider = (t) => div().w(1).h(14).bg(t.border).flex_none();

export const rule = (t) => div().h(1).bg(t.border).flex_none();

export function iconButton({ id, icon, label, enabled, onClick }, t) {
  return div().id(id).size(24).rounded(5).flex().items_center().justify_center().tooltip(label)
    .when(enabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx)))
    .child(svg(modIcon(icon)).size(14).text_color(enabled ? t.muted : t.dim));
}

export function numberCell(width, text) {
  return div().w(width).flex_none().flex().justify_end().whitespace_nowrap().child(text);
}
