// Run with a private generated workflow and its original export. No network calls.
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { test } from "node:test";
const workflow = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const original = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const nodes = new Map(workflow.nodes.map(n => [n.name, n]));
const old = new Map(original.nodes.map(n => [n.name, n]));
const evaluate = (source, context) => vm.runInNewContext("(function(){\n" + source + "\n})()", context);
function runCode(node, input, saved, jobs) {
  const context = {
    $input: { first: () => ({json:input}), all: () => input, item: {json:input} },
    $: name => ({ item: {json:saved[name]}, all: () => jobs.map(json => ({json})) }),
  };
  return evaluate(node.parameters.jsCode, context)[0].json;
}
function simulate(job, scenario) {
  const saved = { "Loop Jobs": job };
  let name = "Multiple images?", value = job, uploads = 0, feeds = 0;
  for (let steps = 0; steps < 40; steps++) {
    const node = nodes.get(name);
    assert(node, name);
    saved[name] = value;
    if (name === "Loop Jobs") return {value, uploads, feeds};
    let output = 0;
    if (node.type.endsWith(".if")) {
      const expression = node.parameters.conditions.conditions[0].leftValue;
      const pass = vm.runInNewContext(expression.slice(3,-2), {$json:value});
      output = pass ? 0 : 1;
    } else if (node.type.endsWith(".httpRequest")) {
      if (name.startsWith("Upload Photo")) {
        uploads++;
        value = scenario.failUpload === uploads ? {error:{message:"假上傳失敗"}} : {id:"photo-"+uploads};
      } else if (name === "Publish Feed") {
        feeds++;
        value = scenario.feed === "timeout" ? {error:{message:"timeout"}} :
          scenario.feed === "explicit" ? {error:{message:"Meta rejected synthetic Bearer synthetic"}} :
          scenario.feed === "string" ? {error:"拒絕 access_token=synthetic"} :
          scenario.feed === "message" ? {message:"錯誤 " + "字".repeat(200)} :
          scenario.feed === "no-id" ? {} : {id:"feed-"+job.jobIndex};
      } else if (name === "Post Photo") {
        value = {id:"single-photo",post_id:"single-post"};
      } else throw Error(name);
    } else value = runCode(node, value, saved, [job]);
    const next = workflow.connections[name]?.main?.[output];
    assert.equal(next?.length,1,name);
    name = next[0].node;
  }
  throw Error("loop did not terminate");
}
const job = (i, n) => ({jobIndex:i,rowId:"row-"+i,pageKey:i ? "fb_nas":"fb_abl",
  pageId:"fake-"+i,brand:i ? "NAS":"ABL",caption:"假稿",imageUrl:"https://example.test/1",
  imageUrls:Array.from({length:n},(_,j)=>"https://example.test/"+(j+1)),
  accessToken:"synthetic",credError:"",testMode:false,articleId:"fake",customComment:"假留言"});
test("single, three images, upload failure, timeout and missing feed id", () => {
  const single = simulate(job(0,1),{});
  assert.equal(single.feeds,0);
  assert.equal(single.value.response.post_id,"single-post");
  const multi = simulate(job(1,3),{});
  assert.equal(multi.uploads,3); assert.equal(multi.feeds,1);
  assert.equal(multi.value.response.post_id,"feed-1");
  const fail = simulate(job(1,3),{failUpload:2});
  assert.equal(fail.uploads,2); assert.equal(fail.feeds,0); assert.match(fail.value.error,/第 2 張/);
  for (const feed of ["timeout","no-id"]) {
    const result = simulate(job(1,3),{feed});
    assert.equal(result.feeds,1); assert.match(result.value.error,/發送結果不明/);
  }
});
test("mixed pages map by jobIndex and preserve single-photo result fields", () => {
  const jobs = [job(0,1),job(1,3)];
  const input = jobs.map(j => ({json:simulate(j,{}).value})).reverse();
  const context = { $input:{all:()=>input}, $:()=>({all:()=>jobs.map(json=>({json}))}) };
  const results = evaluate(nodes.get("Photo Result").parameters.jsCode,context);
  assert.equal(results[0].json.fbPostId,"single-post");
  assert.equal(results[0].json.fbPhotoId,"single-photo");
  assert.equal(results[1].json.fbPostId,"feed-1");
  assert.equal(results[1].json.fbPhotoId,"feed-1");
  assert.equal(results[1].json.needComment,true);
  const oldContext = { $input:{all:()=>[{json:{id:"single-photo",post_id:"single-post"},pairedItem:{item:0}}]},
    $:()=>({all:()=>[{json:jobs[0]}]}) };
  const legacy = evaluate(old.get("Photo Result").parameters.jsCode,oldContext)[0].json;
  assert.equal(JSON.stringify(results[0].json),JSON.stringify(legacy));
});
test("comment failure keeps successful post and records comment error", () => {
  const result = { ...job(1,3), photoOk:true,fbPostId:"feed-1",needComment:true };
  const context = { $input:{item:{json:{error:{message:"假留言失敗"}}}},
    $:()=>({item:{json:result}}) };
  const comment = evaluate(nodes.get("Comment Result").parameters.jsCode,context).json;
  assert.equal(comment.photoOk,true); assert.equal(comment.commentOk,false);
  assert.equal(comment.commentError,"假留言失敗");
});

test("feed errors retain safe Meta reasons and never retry", () => {
  for (const [feed, expected] of [["explicit","Meta rejected"],["string","拒絕"],["message","錯誤"],["timeout","timeout"],["no-id",""]]) {
    const result = simulate(job(1,3), {feed});
    assert.equal(result.feeds,1);
    assert.match(result.value.error,/^發送結果不明：請先到粉專確認/);
    assert(!result.value.error.includes("synthetic"));
    if (expected) {
      assert(result.value.error.includes(expected));
      const reason = result.value.error.match(/（Meta 回應：(.*)）$/)[1];
      assert(reason.length <= 150);
    } else assert.equal(result.value.error,"發送結果不明：請先到粉專確認");
  }
});
