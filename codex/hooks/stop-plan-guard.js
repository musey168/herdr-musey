#!/usr/bin/env node
// Stop hook: if the last update_plan still has unfinished steps, ask the agent to continue once.
const fs = require("fs");

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(""));
  });
}

function readTail(file, maxBytes) {
  const size = fs.statSync(file).size;
  const start = Math.max(0, size - maxBytes);
  const length = size - start;
  const buffer = Buffer.alloc(length);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, buffer, 0, length, start);
  } finally {
    fs.closeSync(fd);
  }
  return buffer.toString("utf8");
}

function lastPlan(transcriptPath) {
  let text;
  try {
    text = readTail(transcriptPath, 4 * 1024 * 1024);
  } catch {
    return null;
  }
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line || !line.includes("update_plan")) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    const payload = record.payload || {};
    if (
      record.type !== "response_item" ||
      payload.type !== "function_call" ||
      payload.name !== "update_plan"
    ) {
      continue;
    }
    let args;
    try {
      args = typeof payload.arguments === "string" ? JSON.parse(payload.arguments) : payload.arguments;
    } catch {
      continue;
    }
    if (args && Array.isArray(args.plan)) return args.plan;
  }
  return null;
}

(async () => {
  const raw = await readStdin();
  let input = {};
  try {
    input = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return;
  }
  if (input.stop_hook_active) return;

  const transcript = input.transcript_path;
  if (!transcript) return;
  const plan = lastPlan(transcript);
  if (!plan) return;

  const unfinished = plan.filter((step) => step && step.status !== "completed");
  if (unfinished.length === 0) return;

  const message = String(input.last_assistant_message || "");
  if (
    /[?？]\s*$/.test(message) ||
    /(需要你|请你|请确认|需要确认|卡住|卡在|阻塞|等你|需要用户)/.test(message)
  ) {
    return;
  }

  const steps = unfinished
    .map((step) => `- [${step.status || "pending"}] ${step.step || ""}`)
    .join("\n");
  const reason =
    `计划里还有未完成步骤：\n${steps}\n` +
    "如果还没做完就继续做；已经做完请先把计划更新为 completed；确实卡住或需要用户决定，说明卡点后再停。";
  process.stdout.write(JSON.stringify({ decision: "block", reason }));
})();
