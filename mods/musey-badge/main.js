// Dock 角标（常驻 headless）：Herdr 的 live 数据（agents）变化时重算，
// 只在文案变了才调 setBadge，不每帧调。布局 floating 里挂一份。
import { View, div } from "gpui-kit";
import { agents, setBadge } from "herdr";
import { badgeText } from "./lib/badge.js";

export default class Badge extends View {
  init() {
    this.shown = undefined; // 上次设给 Dock 的值；undefined = 还没设过
  }

  render() {
    const next = badgeText(agents());
    if (next !== this.shown) {
      this.shown = next;
      setBadge(next);
    }
    return div();
  }
}
