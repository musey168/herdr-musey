// 文件右键菜单的纯逻辑：菜单项、路径拆分与名称校验，node --test 可直接跑。

export function baseName(path) {
  const text = String(path ?? "");
  const cut = text.lastIndexOf("/");
  return cut < 0 ? text : text.slice(cut + 1);
}

export function parentDir(path) {
  const text = String(path ?? "");
  const cut = text.lastIndexOf("/");
  return cut <= 0 ? "/" : text.slice(0, cut);
}

export function relDir(path) {
  const text = String(path ?? "");
  const cut = text.lastIndexOf("/");
  return cut < 0 ? "" : text.slice(0, cut + 1);
}

export function joinPath(root, rel) {
  const base = String(root ?? "").replace(/\/+$/, "");
  return rel ? `${base}/${rel}` : base || "/";
}

export function validateName(raw) {
  const name = String(raw ?? "").trim();
  if (!name) return "名称不能为空";
  if (/[\\/]/.test(name)) return "名称里不能有 /";
  if (name === "." || name === "..") return "这个名称不能用";
  return null;
}

export function renameTarget(path, name) {
  return `${relDir(path)}${String(name ?? "").trim()}`;
}

export function menuItems({ path, dir, open } = {}, platform = "macos") {
  const mac = platform === "macos";
  if (!path) {
    return [
      ["newFile", "新建文件…"],
      ["newDir", "新建文件夹…"],
      ["reveal", mac ? "在访达中打开" : "打开文件夹"],
      ["refresh", "刷新"],
    ];
  }
  const items = [dir ? ["expand", open ? "折叠" : "展开"] : ["open", "打开"]];
  if (!dir) items.push(["default", "用默认程序打开"]);
  items.push(["reveal", mac ? "在访达中显示" : "在文件管理器中显示"]);
  items.push(["copy", "复制路径"]);
  items.push(["rename", "重命名…"]);
  items.push(["trash", "移到废纸篓"]);
  return items;
}
