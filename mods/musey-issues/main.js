// Issues：当前 repo 的 GitHub open issues 面板。
// 抄用 stefanoginella/herdr-powertools 的 issues 面板（Apache-2.0，见 SOURCE.md）的最小切片：
// gh 读 open issues → 按状态分组 → 展开正文 → 起 agent / 复制给 agent / 在 GitHub 打开。
// 只读 GitHub：不改 label、标题、正文，也不关 issue。
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { checking, exec, focused, knownAgents, run, theme } from "herdr";
import {
  FLOW_LABEL,
  ageLabel,
  groupIssues,
  issuePrompt,
  normalizeIssues,
  parseRepoUrl,
  searchIssues,
} from "./lib/issues.js";

const CWD_POLL_MS = 2_000;
const REFRESH_MS = 60_000;
const GH_TIMEOUT = 20_000;
const FIELDS = "number,title,body,url,labels,assignees,comments,updatedAt";

export default class Issues extends View {
  init(_props, cx) {
    this.cwd = null; // 跟的终端目录
    this.root = null; // git 根
    this.repo = null; // owner/name
    this.issues = [];
    this.loading = false;
    this.loadedAt = 0;
    this.error = null;
    this.expanded = new Set();
    this.copied = null;
    this.agent = null; // 「起 agent」用的已知 agent
    this.search = InputState.new({ placeholder: "搜索 issue…" });
    this.search.on("change", (_e, cx) => cx.notify());
    if (checking()) return;

    cx.spawn(async () => {
      try {
        const list = await knownAgents();
        this.agent = list.find((a) => a.installed && a.key === "codex") ?? list.find((a) => a.installed) ?? null;
      } catch {
        this.agent = null;
      }
    });

    cx.timer.every(CWD_POLL_MS, (cx) => this.follow(cx));
    cx.timer.every(REFRESH_MS, (cx) => {
      if (this.repo && !this.loading) this.load(cx);
    });
  }

  // 跟当前聚焦终端的目录；换了目录就重新认 repo。
  follow(cx) {
    const cwd = focused()?.cwd ?? null;
    if (!cwd || cwd === this.cwd) return;
    this.cwd = cwd;
    this.root = null;
    this.repo = null;
    this.issues = [];
    this.error = null;
    this.expanded = new Set();
    this.loadedAt = 0;
    cx.notify();
    this.detect(cx);
  }

  detect(cx) {
    const cwd = this.cwd;
    cx.spawn(async (cx) => {
      let top;
      try {
        top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, timeout: 10_000 });
      } catch (e) {
        if (this.cwd === cwd) {
          this.error = `找不到 git：${e?.message ?? e}`;
          cx.notify();
        }
        return;
      }
      if (this.cwd !== cwd) return;
      if (top.code !== 0) {
        this.error = "当前目录不在 git 仓库里。";
        cx.notify();
        return;
      }
      const root = top.stdout.trim();
      let view;
      try {
        view = await exec("gh", ["repo", "view", "--json", "url", "-q", ".url"], { cwd: root, timeout: GH_TIMEOUT });
      } catch (e) {
        if (this.cwd === cwd) {
          this.error = `gh 启动失败：${e?.message ?? e}`;
          cx.notify();
        }
        return;
      }
      if (this.cwd !== cwd) return;
      this.root = root;
      if (view.code !== 0) {
        const msg = (view.stderr || view.stdout || "").trim();
        this.error = `gh 读取 repo 失败（确认 gh 已登录）：${msg || `退出码 ${view.code}`}`;
        cx.notify();
        return;
      }
      const repo = parseRepoUrl(view.stdout);
      if (!repo) {
        this.error = "这个 repo 不在 GitHub 上。";
        cx.notify();
        return;
      }
      this.repo = repo;
      this.error = null;
      cx.notify();
      this.load(cx);
    });
  }

  load(cx) {
    if (!this.repo || this.loading || checking()) return;
    const repo = this.repo;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let parsed = null;
      let error = null;
      try {
        const r = await exec(
          "gh",
          ["issue", "list", "--repo", repo, "--state", "open", "--limit", "100", "--json", FIELDS],
          { cwd: this.root ?? undefined, timeout: GH_TIMEOUT },
        );
        if (r.code !== 0) throw new Error((r.stderr || r.stdout || "").trim() || `gh 退出码 ${r.code}`);
        parsed = JSON.parse(r.stdout || "[]");
      } catch (e) {
        error = `读取 issue 失败：${e?.message ?? e}`;
      }
      this.loading = false;
      if (this.repo !== repo) return;
      if (error) {
        this.error = error;
      } else {
        this.issues = normalizeIssues(parsed);
        this.error = null;
        this.loadedAt = Date.now();
      }
      cx.notify();
    });
  }

  toggle(number, cx) {
    if (this.expanded.has(number)) this.expanded.delete(number);
    else this.expanded.add(number);
    cx.notify();
  }

  start(issue) {
    if (!this.agent) return;
    const args = {
      name: `#${issue.number} ${issue.title}`.slice(0, 60),
      argv: this.agent.run,
      task: issuePrompt(this.repo, issue),
    };
    if (this.root) args.folder = this.root;
    run("tab.new", args);
  }

  copy(issue, cx) {
    cx.write_to_clipboard(issuePrompt(this.repo, issue));
    this.copied = issue.number;
    cx.notify();
    const mark = this.copied;
    cx.timer.after(1500, (cx) => {
      if (this.copied === mark) {
        this.copied = null;
        cx.notify();
      }
    });
  }

  render(cx) {
    const t = theme();
    const query = this.search.value();
    const groups = groupIssues(searchIssues(this.issues, query));
    const shown = groups.reduce((n, g) => n + g.items.length, 0);
    return v_flex().id("musey-issues").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background)
      .border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(this.header(t, shown, cx))
      .child(this.searchRow(t))
      .child(v_flex().id("issues-body").flex_1().min_h(0).p(12).gap(8).overflow_y_scrollbar()
        .when(Boolean(this.error), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(this.error)))
        .when(!this.repo && !this.error, (el) =>
          el.child(div().text_size(12).text_color(t.muted).child("打开一个 git 仓库里的终端，这里会列出它的 GitHub open issues。")))
        .when(Boolean(this.repo) && this.issues.length === 0 && !this.loading && !this.error, (el) =>
          el.child(div().text_size(12).text_color(t.muted).child("这个 repo 没有 open issue。")))
        .when(Boolean(this.repo) && this.issues.length > 0 && shown === 0, (el) =>
          el.child(div().text_size(12).text_color(t.muted).child("没有匹配的 issue。")))
        .children(groups.map((g) => this.group(g, t, cx))));
  }

  header(t, shown, cx) {
    const repo = this.repo ?? "未识别 repo";
    const meta = this.repo ? `${shown}/${this.issues.length} 个 open` : "";
    return h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().font_semibold().child("Issues"))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(repo))
      .when(Boolean(meta), (el) => el.child(div().text_size(11).text_color(t.dim).child(meta)))
      .child(
        h_flex().id("issues-refresh").h(24).px(8).flex_none().items_center().gap(4).rounded(6).cursor_pointer()
          .bg(t.raised).text_color(t.muted).border_1().border_color(t.border).hover((s) => s.opacity(0.85))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .when(!this.loading, (el) => el.on_click((_e, cx) => this.load(cx)))
          .child(svg("mods/musey-issues/refresh.svg").size(12))
          .when(this.loading, (el) => el.child(div().text_size(11).child("刷新中…")))
          .when(!this.loading, (el) => el.child(div().text_size(11).child("刷新"))),
      );
  }

  searchRow(t) {
    return h_flex().px(12).pt(10).flex_none()
      .child(
        div().id("issues-search").h(28).flex_1().px(9).flex().items_center().rounded(7).border_1().border_color(t.input)
          .bg(t.background).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.search).h_full().w_full().text_size(12)),
      );
  }

  group(g, t, cx) {
    return v_flex().id(`issues-group-${g.flow}`).gap(4)
      .child(h_flex().gap(6).items_center().pt(2)
        .child(div().text_size(10.5).font_semibold().text_color(t.dim).child(g.label))
        .child(div().text_size(10.5).text_color(t.dim).child(String(g.items.length))))
      .children(g.items.map((issue) => this.issueCard(issue, t, cx)));
  }

  issueCard(issue, t, cx) {
    const open = this.expanded.has(issue.number);
    const meta = [
      issue.assignees.length ? issue.assignees.map((a) => `@${a}`).join(" ") : "",
      ageLabel(issue.updatedAt),
      issue.comments ? `${issue.comments} 条评论` : "",
    ].filter(Boolean).join(" · ");
    let title = h_flex().gap(6).items_center();
    if (issue.priority != null) {
      const color = issue.priority === 0 ? t.ansi1 : issue.priority === 1 ? t.working : t.dim;
      title = title.child(div().flex_none().text_size(10.5).font_semibold().text_color(color).child(`P${issue.priority}`));
    }
    title = title.child(div().flex_none().text_size(11).text_color(t.dim).child(`#${issue.number}`));
    title = title.child(div().flex_1().min_w(0).truncate().text_size(12).child(issue.title));

    const labels = issue.labels.slice(0, 6).map((name) =>
      div().px(5).h(17).flex().items_center().rounded(4).bg(t.background).text_size(10).text_color(t.muted).child(name));

    const body = issue.body.trim().slice(0, 1200);
    let actions = h_flex().gap(6).items_center();
    if (this.agent) {
      actions = actions.child(this.button(`issue-start-${issue.number}`, "起 agent", t, true, () => this.start(issue)));
    }
    actions = actions.child(this.button(`issue-copy-${issue.number}`, this.copied === issue.number ? "已复制" : "复制给 agent", t, false, (cx) =>
      this.copy(issue, cx)));
    actions = actions.child(this.button(`issue-open-${issue.number}`, "在 GitHub 打开", t, false, (cx) => {
      if (issue.url) cx.open_url(issue.url);
    }));

    let details = v_flex().gap(6).pt(4);
    if (body) details = details.child(div().text_size(11).text_color(t.muted).child(body));
    details = details.child(actions);

    return v_flex().id(`issue-${issue.number}`).p(9).gap(5).rounded(8).bg(t.raised).border_1().border_color(t.border)
      .cursor_pointer().on_click((_e, cx) => this.toggle(issue.number, cx))
      .child(title)
      .when(Boolean(meta), (el) => el.child(div().text_size(10.5).text_color(t.dim).child(meta)))
      .when(labels.length > 0, (el) => el.child(h_flex().gap(4).flex_wrap().children(labels)))
      .when(open, (el) => el.child(details));
  }

  button(id, label, t, solid, onClick) {
    return h_flex().id(id).h(26).px(10).flex_none().items_center().justify_center().rounded(7).text_size(11.5).cursor_pointer()
      .bg(solid ? t.solid : t.raised).text_color(solid ? t.solid_foreground : t.muted)
      .border_1().border_color(solid ? t.solid : t.border).hover((s) => s.opacity(0.85))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => onClick(cx)).child(label);
  }
}
