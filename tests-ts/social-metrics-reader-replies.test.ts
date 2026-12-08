import assert from "node:assert/strict";
import { readerReplyCount } from "../src/lib/social-metrics-server";

assert.equal(readerReplyCount({ platform: "threads", reader_replies: 4, comments: 9 }), 4);
assert.equal(readerReplyCount({ platform: "threads", comments: 9 }), null);
assert.equal(readerReplyCount({ platform: "facebook", comments: 7 }), 7);
assert.equal(readerReplyCount({ platform: "facebook", reader_replies: 3, comments: 7 }), 3);
assert.equal(readerReplyCount({ platform: "instagram", comments: 8 }), null);
console.log("Reader-only comment mapping checks passed");
