// musey-routing：quiet 标签栏的副本 + 「路由」按钮，路由视图抄 magpie 的 Routing 界面。
// 布局里放的是标签栏那份；按钮开的浮层里放路由那份（props.part = "routing"）。
import { View } from "gpui-kit";
import { props } from "herdr";
import QuietTabs from "./tabs.js";
import RoutingView from "./routing.js";

export default class MuseyRouting extends View {
  init(_props, cx) {
    const p = props() ?? {};
    // 布局里放的是标签栏那份；浮层（按钮开的，或命令面板 mod.open 开的）放路由那份。
    const routing = p.part === "routing" || (p.overlay && p.part !== "tabs");
    this.view = routing ? cx.new(RoutingView) : cx.new(QuietTabs);
  }

  render(cx) {
    return this.view;
  }
}
