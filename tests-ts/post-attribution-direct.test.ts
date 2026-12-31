import assert from "node:assert/strict";
import { attributeDirectRun } from "../src/lib/post-attribution";

const result = attributeDirectRun({
  queue_id: "queue-1", brand: "nas", structure_type: "story_open",
  qa_json: { hook_id: "challenge", threads_method_version: "threads-direct-v2.5" },
});
assert.equal(result.genre, "Threads 直發");
assert.equal(result.group, "直發");
assert.equal(result.structureTag, "story_open");
assert.equal(result.structureUsed, "story_open");
assert.equal(result.hookType, "challenge");
assert.equal(result.methodVersion, "threads-direct-v2.5");
const missing = attributeDirectRun(undefined);
assert.equal(missing.group, "未記錄");
assert.equal(missing.structureTag, "未記錄");
console.log("post-attribution direct tests passed");
