import test from "node:test";
import assert from "node:assert/strict";
import {
  codexHealthLevel,
  formatAppServerSummary,
  formatAuthSummary,
  formatRolloutSummary,
  formatThreadsDetail,
  formatThreadsSummary,
  parseCodexDoctor,
  sampleCodexHealth,
} from "./codex-health.js";

function doctorFixture() {
  return {
    schemaVersion: 1,
    generatedAt: "1798395108s since unix epoch",
    overallStatus: "warning",
    codexVersion: "0.180.0",
    checks: {
      "state.paths": {
        id: "state.paths",
        category: "state",
        status: "ok",
        summary: "state paths and databases are inspectable",
        details: {
          "active rollout files": "3670 files, 3912415582 total bytes, 1066053 average bytes",
          "archived rollout files": "1 files, 24724 total bytes, 24724 average bytes",
        },
      },
      "state.rollout_db_parity": {
        id: "state.rollout_db_parity",
        category: "threads",
        status: "warning",
        summary: "rollout files and state DB thread inventory differ",
        details: {
          "rollout DB missing active rows": "142",
          "rollout DB stale rows": "453",
          "rollout DB scan errors": "720",
        },
        issues: [{ severity: "warning" }, { severity: "warning" }, { severity: "warning" }],
      },
      "app_server.status": {
        id: "app_server.status",
        category: "app-server",
        status: "ok",
        details: { status: "running", "app-server version": "0.180.0" },
      },
      "auth.credentials": {
        id: "auth.credentials",
        category: "auth",
        status: "ok",
        details: { "stored auth mode": "api_key", "auth storage mode": "File" },
      },
    },
  };
}

test("parseCodexDoctor 读取真实结构的关键字段", () => {
  const parsed = parseCodexDoctor(JSON.stringify(doctorFixture()));
  assert.deepEqual(parsed, {
    overallStatus: "warning",
    codexVersion: "0.180.0",
    rollouts: { files: 3670, bytes: 3912415582 },
    threads: { status: "warning", issueCount: 3, missingActiveRows: 142, staleRows: 453, scanErrors: 720 },
    appServer: { status: "ok", detail: "running" },
    auth: { status: "ok", mode: "api_key" },
  });
});

test("parseCodexDoctor 容忍前后噪音，坏输入或缺 checks 返回 null", () => {
  const noisy = `warning: something\n${JSON.stringify(doctorFixture())}\n`;
  assert.equal(parseCodexDoctor(noisy).overallStatus, "warning");
  assert.equal(parseCodexDoctor("not json"), null);
  assert.equal(parseCodexDoctor(""), null);
  assert.equal(parseCodexDoctor(JSON.stringify({ overallStatus: "ok" })), null);
  assert.equal(parseCodexDoctor(JSON.stringify([1, 2, 3])), null);
});

test("parseCodexDoctor 缺字段时不炸，返回 null 值", () => {
  const parsed = parseCodexDoctor(
    JSON.stringify({ schemaVersion: 1, overallStatus: "ok", codexVersion: "0.180.0", checks: {} }),
  );
  assert.deepEqual(parsed, {
    overallStatus: "ok",
    codexVersion: "0.180.0",
    rollouts: { files: null, bytes: null },
    threads: { status: null, issueCount: null, missingActiveRows: null, staleRows: null, scanErrors: null },
    appServer: { status: null, detail: null },
    auth: { status: null, mode: null },
  });
});

test("codexHealthLevel 映射 doctor 状态", () => {
  assert.equal(codexHealthLevel("ok"), "ok");
  assert.equal(codexHealthLevel("warning"), "warn");
  assert.equal(codexHealthLevel("warn"), "warn");
  assert.equal(codexHealthLevel("fail"), "critical");
  assert.equal(codexHealthLevel("error"), "critical");
  assert.equal(codexHealthLevel("something-new"), "warn");
  assert.equal(codexHealthLevel(null), "warn");
});

test("格式化 rollout、thread、app-server 与 auth", () => {
  const parsed = parseCodexDoctor(JSON.stringify(doctorFixture()));
  assert.equal(formatRolloutSummary(parsed.rollouts), "3,670 个文件 · 3.6 GB");
  assert.equal(formatRolloutSummary({ files: null, bytes: null }), "—");
  assert.equal(formatThreadsSummary(parsed.threads), "3 项问题");
  assert.equal(formatThreadsSummary({ status: "ok", issueCount: 0 }), "正常");
  assert.equal(formatThreadsSummary({ status: "ok", issueCount: null }), "正常");
  assert.equal(formatThreadsSummary({ status: "warning", issueCount: null }), "警告");
  assert.equal(formatThreadsSummary(null), "—");
  assert.equal(formatThreadsDetail(parsed.threads), "缺失 142 · 陈旧 453 · 扫描错误 720");
  assert.equal(formatThreadsDetail({ missingActiveRows: 0, staleRows: 0, scanErrors: 0 }), null);
  assert.equal(formatAppServerSummary(parsed.appServer), "运行中");
  assert.equal(formatAppServerSummary({ status: "ok", detail: "stopped" }), "未运行");
  assert.equal(formatAppServerSummary({ status: "ok", detail: null }), "正常");
  assert.equal(formatAppServerSummary({ status: "fail", detail: null }), "异常");
  assert.equal(formatAppServerSummary(null), "—");
  assert.equal(formatAuthSummary(parsed.auth), "已配置（API key）");
  assert.equal(formatAuthSummary({ status: "ok", mode: null }), "已配置");
  assert.equal(formatAuthSummary({ status: "fail", mode: null }), "异常");
  assert.equal(formatAuthSummary(null), "—");
});

test("sampleCodexHealth 优先用 PATH 里的 codex，并解析 doctor 输出", async () => {
  const calls = [];
  const exec = async (file, args) => {
    calls.push([file, args]);
    if (args[0] === "--version") return { code: 0, stdout: "codex-cli 0.180.0\n", stderr: "" };
    return { code: 0, stdout: JSON.stringify(doctorFixture()), stderr: "" };
  };
  const reading = await sampleCodexHealth(exec, "/Users/csb");
  assert.equal(reading.error, null);
  assert.ok(reading.updatedAt > 0);
  assert.equal(reading.overallStatus, "warning");
  assert.equal(reading.rollouts.files, 3670);
  assert.deepEqual(calls, [
    ["codex", ["--version"]],
    ["codex", ["doctor", "--json"]],
  ]);
});

test("sampleCodexHealth 找不到 PATH 的 codex 时回退到 ~/.local/bin/codex", async () => {
  const calls = [];
  const exec = async (file, args) => {
    calls.push([file, args]);
    if (file === "codex") throw new Error("spawn codex ENOENT");
    if (args[0] === "--version") return { code: 0, stdout: "", stderr: "" };
    return { code: 0, stdout: JSON.stringify(doctorFixture()), stderr: "" };
  };
  const reading = await sampleCodexHealth(exec, "/Users/csb");
  assert.equal(reading.overallStatus, "warning");
  assert.deepEqual(calls, [
    ["codex", ["--version"]],
    ["/Users/csb/.local/bin/codex", ["--version"]],
    ["/Users/csb/.local/bin/codex", ["doctor", "--json"]],
  ]);
});

test("sampleCodexHealth 即使 doctor 退出码非 0，只要有 JSON 也当读数", async () => {
  const exec = async (_file, args) => {
    if (args[0] === "--version") return { code: 0, stdout: "", stderr: "" };
    return { code: 1, stdout: JSON.stringify(doctorFixture()), stderr: "" };
  };
  const reading = await sampleCodexHealth(exec, "/Users/csb");
  assert.equal(reading.overallStatus, "warning");
});

test("sampleCodexHealth 对非 JSON 输出抛错并带出 stderr", async () => {
  const exec = async (_file, args) => {
    if (args[0] === "--version") return { code: 0, stdout: "", stderr: "" };
    return { code: 2, stdout: "", stderr: "noise\nboom\n" };
  };
  await assert.rejects(() => sampleCodexHealth(exec, "/Users/csb"), /boom/);
});

test("sampleCodexHealth 没有 codex 命令时报错", async () => {
  const exec = async () => {
    throw new Error("spawn codex ENOENT");
  };
  await assert.rejects(() => sampleCodexHealth(exec, "/Users/csb"), /找不到可用的 codex 命令/);
});
