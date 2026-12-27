import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  FLOW_LABEL,
  ageLabel,
  flowOf,
  groupIssues,
  issuePrompt,
  matchesQuery,
  normalizeIssue,
  normalizeIssues,
  parseRepoUrl,
  priorityOf,
  searchIssues,
} from "./issues.js";

test("parseRepoUrl 认 github.com 和非 github host", () => {
  assert.equal(parseRepoUrl("https://github.com/musey168/musey-workbench"), "musey168/musey-workbench");
  assert.equal(parseRepoUrl("https://github.com/musey168/musey-workbench/"), "musey168/musey-workbench");
  assert.equal(parseRepoUrl("https://git.example.com/a/b"), "git.example.com/a/b");
  assert.equal(parseRepoUrl("nope"), null);
  assert.equal(parseRepoUrl(""), null);
});

test("priorityOf 认常见写法，不把 p5.js 当优先级", () => {
  assert.equal(priorityOf("P0"), 0);
  assert.equal(priorityOf("p1: High"), 1);
  assert.equal(priorityOf("priority:P2"), 2);
  assert.equal(priorityOf("priority/high"), 1);
  assert.equal(priorityOf("high priority"), 1);
  assert.equal(priorityOf("priority: critical"), 0);
  assert.equal(priorityOf("low"), 3);
  assert.equal(priorityOf("p5.js"), null);
  assert.equal(priorityOf("bug"), null);
  assert.equal(priorityOf(""), null);
});

test("flowOf 按 label 判断被阻塞 / 进行中 / 可开始", () => {
  assert.equal(flowOf({ labels: [{ name: "blocked" }] }), "blocked");
  assert.equal(flowOf({ labels: ["status: waiting"] }), "blocked");
  assert.equal(flowOf({ labels: ["in-progress"] }), "progress");
  assert.equal(flowOf({ labels: ["wip"] }), "progress");
  assert.equal(flowOf({ labels: ["bug"] }), "ready");
  assert.equal(flowOf({}), "ready");
});

test("normalizeIssue 取最小字段集并挑最高优先级", () => {
  const issue = normalizeIssue({
    number: 12,
    title: " 修登录 ",
    body: "正文",
    url: "https://github.com/o/r/issues/12",
    labels: [{ name: "priority: low" }, { name: "P1" }, { name: "bug" }],
    assignees: [{ login: "csb" }],
    comments: [{}, {}],
    updatedAt: "2026-12-27T10:00:00Z",
  });
  assert.equal(issue.number, 12);
  assert.equal(issue.title, "修登录");
  assert.equal(issue.priority, 1);
  assert.equal(issue.flow, "ready");
  assert.deepEqual(issue.labels, ["priority: low", "P1", "bug"]);
  assert.deepEqual(issue.assignees, ["csb"]);
  assert.equal(issue.comments, 2);
  assert.equal(issue.updatedAt, Date.parse("2026-12-27T10:00:00Z"));
  assert.equal(normalizeIssues([{ number: 0 }, null, { number: 3, title: "x" }]).length, 1);
});

test("searchIssues 按标题、label、编号和 assignee 搜", () => {
  const a = normalizeIssue({ number: 12, title: "修登录", labels: [{ name: "bug" }], assignees: [{ login: "csb" }] });
  const b = normalizeIssue({ number: 7, title: "加缓存", labels: [{ name: "feature" }] });
  assert.equal(searchIssues([a, b], "").length, 2);
  assert.deepEqual(searchIssues([a, b], "登录").map((i) => i.number), [12]);
  assert.deepEqual(searchIssues([a, b], "feature").map((i) => i.number), [7]);
  assert.deepEqual(searchIssues([a, b], "#12").map((i) => i.number), [12]);
  assert.deepEqual(searchIssues([a, b], "@csb").map((i) => i.number), [12]);
  assert.deepEqual(searchIssues([a, b], "登录 feature").map((i) => i.number), []);
  assert.equal(matchesQuery(a, "x"), false);
});

test("groupIssues 按 进行中 → 可开始 → 被阻塞，组内按优先级再按更新时间", () => {
  const issues = normalizeIssues([
    { number: 1, title: "a", labels: [{ name: "P2" }, { name: "bug" }], updatedAt: "2026-12-01T00:00:00Z" },
    { number: 2, title: "b", labels: [{ name: "P0" }, { name: "bug" }], updatedAt: "2026-12-02T00:00:00Z" },
    { number: 3, title: "c", labels: [{ name: "wip" }] },
    { number: 4, title: "d", labels: [{ name: "blocked" }] },
    { number: 5, title: "e", labels: [{ name: "bug" }], updatedAt: "2026-12-03T00:00:00Z" },
  ]);
  const groups = groupIssues(issues);
  assert.deepEqual(groups.map((g) => g.label), [FLOW_LABEL.progress, FLOW_LABEL.ready, FLOW_LABEL.blocked]);
  assert.deepEqual(groups[1].items.map((i) => i.number), [2, 1, 5]);
});

test("issuePrompt 带标题、URL、正文和 repo，并写明不要关 issue", () => {
  const p = issuePrompt("o/r", { number: 12, title: "修登录", url: "https://github.com/o/r/issues/12", body: "正文" });
  assert.match(p, /#12/);
  assert.match(p, /修登录/);
  assert.match(p, /https:\/\/github\.com\/o\/r\/issues\/12/);
  assert.match(p, /正文/);
  assert.match(p, /repo：o\/r/);
  assert.match(p, /不要替我关闭 issue/);
});

test("ageLabel 输出中文时间", () => {
  const now = 1_800_000_000_000;
  assert.equal(ageLabel(now - 30_000, now), "刚刚");
  assert.equal(ageLabel(now - 5 * 60_000, now), "5 分钟前");
  assert.equal(ageLabel(now - 3 * 3600_000, now), "3 小时前");
  assert.equal(ageLabel(now - 2 * 86_400_000, now), "2 天前");
  assert.equal(ageLabel(0, now), "");
});

test("复制/打开链接的点击处理拿事件里新鲜的 cx，不捕获 render 时的 cx", () => {
  const code = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(code, /\(cx\) =>\s*\n\s*this\.copy\(issue, cx\)/);
  assert.match(code, /\(cx\) => \{\s*\n\s*if \(issue\.url\) cx\.open_url\(issue\.url\)/);
  assert.doesNotMatch(code, /\(\) =>\s*\n\s*this\.copy\(issue, cx\)/);
});
