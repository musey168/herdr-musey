// 来源：pi-roam-plugins/pi-roam-monitor/disk-breakdown.ts（MIT © 2026 musey）
// 启动磁盘的储存空间构成（macOS「储存空间」样式）：容量取自 diskutil apfs list，
// 文稿 / 应用程序 / 开发者 / 废纸篓用 du 量，系统数据是已用减掉这些之后的余量。
const DISKUTIL_TIMEOUT_MS = 20000;
const DU_TIMEOUT_MS = 180000;

export function parseDiskutilVolumeName(text) {
  const match = /^\s*Volume Name:\s*(.+?)\s*$/m.exec(String(text));
  return match === null ? null : match[1];
}

function bytesAfter(text, pattern) {
  const match = pattern.exec(text);
  if (match === null) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

export function parseApfsContainer(text, volumeName) {
  const blocks = String(text).split(/\n(?=\+-- Container )/);
  const withSystem = blocks.filter((block) => /APFS Volume Disk \(Role\):\s+\S+\s+\(System\)/.test(block));
  const block =
    (volumeName === undefined ? undefined : withSystem.find((candidate) => candidate.includes(volumeName))) ??
    withSystem[0];
  if (block === undefined) return null;
  const totalBytes = bytesAfter(block, /Size \(Capacity Ceiling\):\s+(\d+)\s+B/);
  const usedBytes = bytesAfter(block, /Capacity In Use By Volumes:\s+(\d+)\s+B/);
  const freeBytes = bytesAfter(block, /Capacity Not Allocated:\s+(\d+)\s+B/);
  if (totalBytes === null || usedBytes === null || freeBytes === null) return null;
  let macosBytes = 0;
  const volumes = /APFS Volume Disk \(Role\):\s+\S+\s+\((\w+)\)[\s\S]*?Capacity Consumed:\s+(\d+)\s+B/g;
  for (const match of block.matchAll(volumes)) {
    const role = match[1];
    const bytes = Number(match[2]);
    if ((role === "System" || role === "Preboot" || role === "Recovery") && Number.isFinite(bytes)) macosBytes += bytes;
  }
  return { totalBytes, usedBytes, freeBytes, macosBytes };
}

export function parseDuBytes(output) {
  let blocks = 0;
  for (const line of String(output).split(/\r?\n/)) {
    const token = line.trim().split(/\s+/)[0];
    const value = Number(token);
    if (token !== undefined && token !== "" && Number.isFinite(value)) blocks += value;
  }
  return blocks * 1024;
}

export function buildDiskCategories(input) {
  const systemData = Math.max(
    0,
    input.usedBytes - input.macosBytes - input.documentsBytes - input.applicationsBytes - input.developerBytes - input.trashBytes,
  );
  return [
    { key: "documents", bytes: input.documentsBytes },
    { key: "applications", bytes: input.applicationsBytes },
    { key: "developer", bytes: input.developerBytes },
    { key: "trash", bytes: input.trashBytes },
    { key: "systemData", bytes: systemData },
    { key: "macos", bytes: input.macosBytes },
  ];
}

async function duBytes(exec, paths) {
  if (paths.length === 0) return 0;
  const r = await exec("/usr/bin/du", ["-sk", ...paths], { timeout: DU_TIMEOUT_MS });
  return parseDuBytes(r.stdout ?? "");
}

/** 量一次启动磁盘的储存空间构成。exec 由调用方给（herdr 的 exec），homeDir 是本机主目录。 */
export async function collectDiskBreakdown(exec, homeDir) {
  const [info, apfs] = await Promise.all([
    exec("/usr/sbin/diskutil", ["info", "/"], { timeout: DISKUTIL_TIMEOUT_MS }),
    exec("/usr/sbin/diskutil", ["apfs", "list"], { timeout: DISKUTIL_TIMEOUT_MS }),
  ]);
  if (info.code !== 0 && (info.stdout ?? "").trim() === "") throw new Error((info.stderr ?? "").trim() || "diskutil info 失败");
  if (apfs.code !== 0 && (apfs.stdout ?? "").trim() === "") throw new Error((apfs.stderr ?? "").trim() || "diskutil apfs list 失败");
  const name = parseDiskutilVolumeName(info.stdout) ?? "Macintosh HD";
  const container = parseApfsContainer(apfs.stdout, name);
  if (container === null) throw new Error("无法解析启动磁盘的容量（diskutil apfs list）");
  const listed = await exec("/bin/ls", ["-A", homeDir], { timeout: 5000 });
  const skip = new Set(["Library", "Applications", ".Trash"]);
  const documentsPaths = (listed.stdout ?? "")
    .split(/\r?\n/)
    .filter((entry) => entry !== "" && !skip.has(entry))
    .map((entry) => `${homeDir}/${entry}`);
  const [documentsBytes, applicationsBytes, developerBytes, trashBytes] = await Promise.all([
    duBytes(exec, documentsPaths),
    duBytes(exec, ["/Applications", `${homeDir}/Applications`]),
    duBytes(exec, [`${homeDir}/Library/Developer`]),
    duBytes(exec, [`${homeDir}/.Trash`]),
  ]);
  return {
    name,
    totalBytes: container.totalBytes,
    usedBytes: container.usedBytes,
    freeBytes: container.freeBytes,
    categories: buildDiskCategories({
      usedBytes: container.usedBytes,
      macosBytes: container.macosBytes,
      documentsBytes,
      applicationsBytes,
      developerBytes,
      trashBytes,
    }),
  };
}
