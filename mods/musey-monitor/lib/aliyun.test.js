import test from "node:test";
import assert from "node:assert/strict";
import { friendlyAliyunError } from "./aliyun.js";

test("friendlyAliyunError 把 DNS / 网络错误收成一句人话", () => {
  assert.equal(
    friendlyAliyunError(new Error("Network request failed: ENOTFOUND bailian-cs.console.aliyun.com")),
    "连不上阿里云（网络或 DNS 暂时异常），稍后自动重试",
  );
  assert.equal(friendlyAliyunError(new Error("invalid config")), "invalid config");
});
