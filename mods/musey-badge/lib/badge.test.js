import test from "node:test";
import assert from "node:assert/strict";
import { badgeText } from "./badge.js";

test("没有需要处理的 agent 时清空角标", () => {
  assert.equal(badgeText([]), null);
  assert.equal(badgeText(null), null);
  assert.equal(badgeText([{ status: "working" }, { status: "idle" }]), null);
  assert.equal(badgeText([null, {}, { status: "unknown" }]), null);
});

test("blocked 优先：有 blocked 就只数 blocked", () => {
  assert.equal(badgeText([{ status: "blocked" }]), "1");
  assert.equal(
    badgeText([{ status: "blocked" }, { status: "blocked" }, { status: "done" }, { status: "working" }]),
    "2",
  );
});

test("没有 blocked 时数 done（跑完但你还没看）", () => {
  assert.equal(badgeText([{ status: "done" }, { status: "working" }, { status: "idle" }]), "1");
  assert.equal(badgeText([{ status: "done" }, { status: "done" }]), "2");
});
