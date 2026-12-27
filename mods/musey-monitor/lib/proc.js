// 来源：pi-roam-plugins/pi-roam-monitor/proc.ts（MIT © 2026 musey）
// 本机程序的输出清洗、会话过期判断与一次自动续期。

function isNodeWarning(line) {
  return /^\(node:\d+\)\s/.test(line) || line.startsWith("(Use `node ");
}

export function isExpiredConsoleSession(message) {
  return /Console session is not logged in or has expired/i.test(message);
}

export async function withConsoleRenewal(sample) {
  try {
    return await sample();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!isExpiredConsoleSession(message)) throw error;
    return await sample();
  }
}

function jsonRecord(line) {
  if (!line.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(line);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function stderrDetail(stderr) {
  const lines = String(stderr ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  let jsonError = null;
  const rest = [];
  for (const line of lines) {
    const record = jsonRecord(line);
    if (record !== null) {
      const error = record.error;
      if (jsonError === null && typeof error === "object" && error !== null && !Array.isArray(error)) {
        const { message, hint } = error;
        if (typeof message === "string" && message !== "") {
          jsonError = typeof hint === "string" && hint !== "" ? `${message}（${hint}）` : message;
        }
      }
      continue;
    }
    if (!isNodeWarning(line)) rest.push(line);
  }
  return jsonError ?? rest[0] ?? null;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export async function runCommand(exec, file, args, options = {}) {
  const timeout = options.timeoutMs ?? 5000;
  let result;
  try {
    result = await exec(file, args, { timeout });
  } catch (error) {
    throw new Error(errorMessage(error));
  }
  if (result.code === 0) return result.stdout;
  throw new Error(stderrDetail(result.stderr) ?? `${file} 退出码 ${result.code}`);
}
