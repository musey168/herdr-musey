// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/actions.js
import { setShared, shared } from "herdr";
import { PANEL_CLOSE_DELAY_MS } from "./lib/mod.js";
import { closedSinceLeft, hoveredAfter, panelOnEnter } from "./lib/view.js";
import { toggleFolded, toggleProvider, toggleShowBars, toggleShowResetTime, toggleWindow } from "./lib/prefs.js";

export const KEY_STATE = "usage-limits.state";
export const KEY_PREFS = "usage-limits.prefs";
export const KEY_REFRESH = "usage-limits.refresh";
const REFRESH_COOLDOWN_S = 30;

export const nowS = () => Math.floor(Date.now() / 1000);
export const states = () => shared(KEY_STATE) ?? {};
export const refreshCooling = () => nowS() - Math.floor((shared(KEY_REFRESH) ?? 0) / 1000) < REFRESH_COOLDOWN_S;

function pointerActions(view) {
  const hover = (on, cx) => {
    if (!on) {
      view.leftAtMs = Date.now();
      return;
    }
    if (closedSinceLeft(view.leftAtMs, Date.now(), PANEL_CLOSE_DELAY_MS)) view.hovered = null;
    view.panel = panelOnEnter(view.panel, view.leftAtMs, Date.now(), PANEL_CLOSE_DELAY_MS);
    view.leftAtMs = null;
    cx.notify();
  };
  return {
    hover,
    hoverPanel(on, cx) {
      if (!on && view.hovered != null) {
        view.hovered = null;
        cx.notify();
      }
      hover(on, cx);
    },
    hoverHeader(id, on, cx) {
      view.hovered = hoveredAfter(view.hovered, id, on);
      cx.notify();
    },
    resize(size, cx) {
      view.width = size.width;
      cx.notify();
    },
  };
}

function panelActions(view) {
  return {
    show(panel, cx) {
      view.panel = panel;
      cx.notify();
    },
    refresh(cx) {
      if (!refreshCooling()) setShared(KEY_REFRESH, Date.now());
      cx.notify();
    },
    fold(id, cx) {
      setShared(KEY_PREFS, toggleFolded(view.prefs(), id));
      cx.notify();
    },
  };
}

function prefsActions(view) {
  const save = (change) => setShared(KEY_PREFS, change(view.prefs()));
  return {
    toggleProvider: (id) => save((p) => toggleProvider(p, id)),
    toggleWindow: (providerId, windowId, offBarByDefault) => save((p) => toggleWindow(p, providerId, windowId, offBarByDefault)),
    toggleResetTime: () => save(toggleShowResetTime),
    toggleBars: () => save(toggleShowBars),
  };
}

export function viewActions(view) {
  return { ...pointerActions(view), ...panelActions(view), ...prefsActions(view) };
}
