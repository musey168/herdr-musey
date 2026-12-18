// magpie 的分组输出解析：纯函数，不碰 herdr，方便单测。
// 输出样本见 test/parse.test.mjs（真机 `magpie groups` / `magpie group <id>` 的原文）。

const ID = /(?:group|auto)\/[^\s]+/;

// `magpie groups` 的一行：名字、group/<id>、路由方式、成员摘要。
export function parseGroups(text) {
  const groups = [];
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    const m = /^\s+(.*?)\s+((?:group|auto)\/[^\s]+)\s*(.*)$/.exec(line);
    if (!m) continue;
    const rest = (m[3] ?? "").trim();
    groups.push({ name: m[1].trim(), id: m[2], mode: rest.split(/\s+/)[0] ?? "", summary: rest });
  }
  return groups;
}

// `magpie group <id>` 的输出：第一行是名字与 id，之后是键值对，缩进更深的是续行。
export function parseGroup(text) {
  const out = { id: "", name: "", routing: "", stays: "", models: [], patterns: [], rules: 0, classifier: "", note: "", error: "" };
  const lines = String(text ?? "").split("\n").filter((l) => l.trim());
  let key = "";
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (i === 0) {
      const m = /^\s*(.*?)((?:group|auto)\/[^\s]+)(.*)$/.exec(raw);
      if (m) {
        out.name = m[1].trim();
        out.id = m[2];
      }
      continue;
    }
    const head = /^ {2}(\S+)\s+(.*)$/.exec(raw);
    if (head) {
      key = head[1];
      const value = head[2].trim();
      if (key === "routing") out.routing = value;
      else if (key === "stays") out.stays = value;
      else if (key === "classifier") out.classifier = value.split(/\s+/)[0] ?? "";
      else if (key === "note") out.note = value;
      else if (key === "error") out.error = value;
      else if (key === "models") { const m = entry(value); if (m) out.models.push(model(m)); }
      else if (key === "patterns") { const m = entry(value); if (m) out.patterns.push(m.ref); }
      else if (key === "rules") { const m = entry(value); if (m) out.rules = Number(m.index) || 1; }
      continue;
    }
    // 续行：models / rules 的下一条，或 patterns 的一行。
    const m = entry(raw.trim());
    if (!m) continue;
    if (key === "models") out.models.push(model(m));
    else if (key === "rules") out.rules = Math.max(out.rules, Number(m.index) || 0);
    else if (key === "patterns") out.patterns.push(m.ref);
  }
  return out;
}

// "1 group/mid  routing group mid · smart · group/inner" -> {index, ref, note}
function entry(text) {
  const m = /^(\d+)\s+(\S+)\s*(.*)$/.exec(String(text ?? "").trim());
  if (!m) return null;
  return { index: Number(m[1]) || 0, ref: m[2], note: (m[3] ?? "").trim() };
}

function model(e) {
  return {
    ref: e.ref,
    note: e.note,
    nested: /^group\//.test(e.ref),
    // magpie 把没服务商的成员写在备注里（not served: ... skipped）。
    ready: !/not served|skipped|offline|no provider/i.test(e.note),
  };
}

// 分组树：嵌套分组（成员是 group/<id>）逐层展开，环形引用就地截断。
export async function buildTree(groups, fetchDetail) {
  const cache = new Map();
  const nested = new Set();
  const building = new Set();
  async function build(id, name) {
    if (cache.has(id)) return cache.get(id);
    if (building.has(id)) return null;
    building.add(id);
    const detail = parseGroup(await fetchDetail(id));
    const node = {
      type: "group",
      id,
      name: name || detail.name || id,
      routing: detail.routing,
      stays: detail.stays,
      rules: detail.rules,
      classifier: detail.classifier,
      error: detail.error,
      children: [],
    };
    cache.set(id, node);
    for (const m of detail.models) {
      if (!m.nested) {
        node.children.push({ type: "model", ref: m.ref, note: m.note, ready: m.ready });
        continue;
      }
      nested.add(m.ref);
      const child = await build(m.ref, nestedName(m.note) || m.ref);
      if (child) node.children.push(child);
    }
    building.delete(id);
    return node;
  }
  await Promise.all(groups.map((g) => build(g.id, g.name)));
  // 出现在别人成员里的分组不再单列一层。
  return groups.filter((g) => !nested.has(g.id)).map((g) => cache.get(g.id)).filter(Boolean);
}

// 嵌套分组的备注写成 "routing group mid · smart · ..."，名字是 mid。
function nestedName(note) {
  const m = /routing group\s+([^·\s]+)/.exec(String(note ?? ""));
  return m ? m[1] : "";
}
