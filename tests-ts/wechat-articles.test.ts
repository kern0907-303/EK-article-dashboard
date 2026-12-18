import assert from "node:assert/strict";
import { buildWechatArticlePatch } from "../src/lib/wechat-article-patch";

const current = { status: "draft", draft_media_id: null };
const forged = buildWechatArticlePatch({ status: "in_draft_box", draft_media_id: "FORGED_MEDIA" }, current);
assert.equal(forged.ok, false, "前端不可伪造已进草稿箱状态或 media_id");
if (!forged.ok) assert.equal(forged.status, 409);

const badTime = buildWechatArticlePatch({ planned_at: "不是时间" }, current);
assert.equal(badTime.ok, false);
if (!badTime.ok) assert.equal(badTime.status, 400);

const saveAsNew = buildWechatArticlePatch({ status: "draft", draft_media_id: null }, { status: "failed", draft_media_id: "OLD_MEDIA" });
assert.equal(saveAsNew.ok, true);
if (saveAsNew.ok) assert.equal(saveAsNew.patch.draft_media_id, null);

const brief = buildWechatArticlePatch({ brief: { title: "系列标题", readerQuestion: "问题", physics: "现象", psychology: "落点", unitTitle: "单元", unitQuestion: "单元问题" } }, current);
assert.equal(brief.ok, true, "四栏资料可保存");

console.log("wechat-articles 測試通過");
