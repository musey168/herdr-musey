// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/main.js
// 本仓库版：只保留 MiniMax，额度直连 MiniMax 官方接口，不读任何本地会话文件。
import { View } from "gpui-kit";
import { checking, theme, props, shared, setShared } from "herdr";
import { providersFor } from "./providers/index.js";
import { KEY_PREFS, KEY_REFRESH, KEY_STATE, nowS, refreshCooling, states, viewActions } from "./actions.js";
import { runProviderHelper } from "./io/helpers.js";
import { PANEL, barModel, cardModel, chooseDensity, wanted } from "./lib/view.js";
import { effectivePrefs } from "./lib/prefs.js";
import { NEVER_FETCHED, crashedState, fetchedState } from "./lib/fetch-state.js";
import { statusBar } from "./ui/bar.js";
import { limitsPanel } from "./ui/panel.js";
import { settingsPanel } from "./ui/settings.js";

const FETCH_EVERY_S = 5 * 60;
const TICK_MS = 60 * 1000;
const BAR_PADDING_W = 24;

export default class MuseyUsage extends View {
  init(_props, cx) {
    Object.assign(this, {
      width: 0, panel: PANEL.LIMITS, leftAtMs: null, hovered: null,
      providers: providersFor(props()),
      lastFetchAtS: {}, fetching: {}, forcedNext: {}, unwanted: {},
    });
    this.act = viewActions(this);
    this.seenRefresh = shared(KEY_REFRESH) ?? 0;
    this.tick(cx, true);
    cx.timer.every(TICK_MS, (next) => this.tick(next, false));
  }

  prefs() {
    return effectivePrefs(shared(KEY_PREFS));
  }

  tick(cx, force) {
    if (checking()) return;
    const st = states();
    const prefs = this.prefs();
    for (const p of this.providers) {
      if (!wanted(prefs, p)) continue;
      if (force || nowS() - (this.lastFetchAtS[p.id] ?? 0) >= FETCH_EVERY_S) this.fetch(p, cx, force);
    }
    cx.notify();
  }

  fetch(p, cx, forced = false) {
    if (this.fetching[p.id]) {
      this.forcedNext[p.id] ||= forced;
      return;
    }
    this.fetching[p.id] = true;
    this.lastFetchAtS[p.id] = nowS();
    cx.spawn(async (later) => {
      const prev = states()[p.id] ?? NEVER_FETCHED;
      const next = await runProviderHelper(p)
        .then((r) => fetchedState(prev, p, r, nowS()))
        .catch((e) => crashedState(prev, p, e, nowS()));
      this.fetching[p.id] = false;
      setShared(KEY_STATE, { ...states(), [p.id]: next });
      if (this.forcedNext[p.id]) {
        this.forcedNext[p.id] = false;
        this.fetch(p, later, true);
      }
      later.notify();
    });
  }

  fetchNewlyWanted(cx) {
    const prefs = this.prefs();
    const want = this.providers.filter((p) => wanted(prefs, p));
    for (const p of want) if (this.unwanted[p.id]) this.fetch(p, cx);
    this.unwanted = Object.fromEntries(this.providers.filter((p) => !want.includes(p)).map((p) => [p.id, true]));
    const asked = shared(KEY_REFRESH) ?? 0;
    if (asked === this.seenRefresh) return;
    this.seenRefresh = asked;
    for (const p of want) this.fetch(p, cx, true);
  }

  drawPanel(prefs) {
    const st = states();
    const panel = cardModel(st, nowS(), this.providers, prefs);
    const draw = { t: theme(), act: this.act, prefs, providers: this.providers, hovered: this.hovered, cooling: refreshCooling() };
    return this.panel === PANEL.SETTINGS ? settingsPanel(panel.groups.length > 0, st, draw) : limitsPanel(panel, draw);
  }

  render(cx) {
    const prefs = this.prefs();
    this.fetchNewlyWanted(cx);
    const t = theme();
    const model = barModel(states(), prefs, nowS(), this.providers);
    const room = this.width ? this.width - BAR_PADDING_W : Infinity;
    return statusBar({
      model, density: chooseDensity(model, room, prefs.showBars), border: props()?.border,
      panel: this.drawPanel(prefs), onResize: this.act.resize, onHover: this.act.hover,
    }, t);
  }
}
