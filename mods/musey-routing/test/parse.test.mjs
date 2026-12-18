// magpie 分组解析的单测：node mods/musey-routing/test/parse.test.mjs
// 样本是 magpie 命令行的真机输出（隔离的 magpie 家目录里造的三层嵌套分组）。
import assert from "node:assert/strict";
import { parseGroups, parseGroup, buildTree } from "../parse.js";

const GROUPS = `  inner  group/inner  smart  demo/demo/m1
  mid    group/mid    smart  group/inner · demo/demo/m2
  outer  group/outer  smart  group/mid
`;

const OUTER = `  outer  group/outer
  routing   smart
  stays     auto
  models    1 group/mid  routing group mid · smart · group/inner, demo/demo/m2
`;

const MID = `  mid  group/mid
  routing   smart
  stays     auto
  models    1 group/inner  routing group inner · smart · demo/demo/m1
            2 demo/demo/m2  demo · demo/m2
`;

const INNER = `  inner  group/inner
  routing   smart
  stays     auto
  models    1 demo/demo/m1  demo · demo/m1
`;

// 真机上另一个分组的输出：没服务商的成员，备注里写着 not served。
const REAL = `  智能分组                        group/group              smart · 9 rules no member ready  workbuddy/deepseek-v4.1-flash (not served: no provider workbuddy)
  hindsight                       group/hindsight          smart · stays off                minimax-code/DeepSeek-Flash · minimax-code/MiniMax-M4
  DeepSeek V4.1 Flash 1214 found  auto/deepseek-flash      smart                            minimax-code/DeepSeek-Flash · qwenwork/deepseek-flash
`;

const REAL_GROUP = `  智能分组  group/group
  routing   smart
  stays     auto
  models    1 workbuddy/deepseek-v4.1-flash  not served: no provider workbuddy now, skipped
  rules     1 compacting → workbuddy/deepseek-v4.1-flash
            2 intent "查资料" → workbuddy/deepseek-v4.1-flash at high
  classifier workbuddy/deepseek-v4.1-flash  tells which intent a message is
`;

const groups = parseGroups(GROUPS);
assert.equal(groups.length, 3);
assert.deepEqual(groups.map((g) => g.id), ["group/inner", "group/mid", "group/outer"]);
assert.equal(groups[2].name, "outer");
assert.equal(groups[2].mode, "smart");

const mid = parseGroup(MID);
assert.equal(mid.name, "mid");
assert.equal(mid.id, "group/mid");
assert.equal(mid.routing, "smart");
assert.equal(mid.models.length, 2);
assert.equal(mid.models[0].ref, "group/inner");
assert.equal(mid.models[0].nested, true);
assert.equal(mid.models[1].ref, "demo/demo/m2");
assert.equal(mid.models[1].nested, false);
assert.equal(mid.models[1].ready, true);

const real = parseGroups(REAL);
assert.equal(real.length, 3);
assert.equal(real[0].name, "智能分组");
assert.equal(real[2].name, "DeepSeek V4.1 Flash 1214 found");
assert.equal(real[2].id, "auto/deepseek-flash");

const realGroup = parseGroup(REAL_GROUP);
assert.equal(realGroup.models.length, 1);
assert.equal(realGroup.models[0].ready, false);
assert.equal(realGroup.rules, 2);
assert.equal(realGroup.classifier, "workbuddy/deepseek-v4.1-flash");

const details = { "group/outer": OUTER, "group/mid": MID, "group/inner": INNER };
const tree = await buildTree(groups, async (id) => details[id]);

// 嵌套在别人里的分组不再单列一层。
assert.equal(tree.length, 1);
assert.equal(tree[0].id, "group/outer");

// 三层嵌套：outer -> mid -> inner -> 成员。
const midNode = tree[0].children[0];
assert.equal(midNode.type, "group");
assert.equal(midNode.id, "group/mid");
assert.equal(midNode.name, "mid");
const innerNode = midNode.children.find((c) => c.type === "group");
assert.equal(innerNode.id, "group/inner");
assert.equal(innerNode.children.length, 1);
assert.equal(innerNode.children[0].ref, "demo/demo/m1");
assert.equal(midNode.children.find((c) => c.type === "model").ref, "demo/demo/m2");

// 环形引用不把程序挂死。
const loop = { "group/a": `  a  group/a\n  routing   smart\n  models    1 group/b  routing group b\n`,
  "group/b": `  b  group/b\n  routing   smart\n  models    1 group/a  routing group a\n` };
const loopTree = await buildTree(parseGroups("  a  group/a  smart\n  b  group/b  smart\n"), async (id) => loop[id]);
assert.equal(loopTree.length, 0);

// 一个分组读不出来时，只标它自己出错，别把整棵树拖垮。
const broken = await buildTree(parseGroups("  a  group/a  smart\n  b  group/b  smart\n"), async (id) =>
  id === "group/b" ? `  b  group/b\n  error  magpie: no group "b"\n` : `  a  group/a\n  routing   smart\n  models    1 demo/demo/m1  demo · demo/m1\n`);
assert.equal(broken.length, 2);
assert.equal(broken.find((g) => g.id === "group/b").error, 'magpie: no group "b"');
assert.equal(broken.find((g) => g.id === "group/a").children.length, 1);

console.log("parse.test.mjs：全部通过");
