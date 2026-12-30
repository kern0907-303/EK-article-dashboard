import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { OPENING_ARMS, eligibleOpeningPost, openingLineIssue, selectOpeningArm } from "@/lib/opening-line-experiment";
import { nextCandidate } from "@/lib/calibration";
import { judgeExperiment } from "@/lib/experiment-arms";
import { buildThreadsWritingPrompt } from "@/data/skills/threads-method";

test("opening rounds follow legacy history and reuse winner", () => {
  const history = ["nas","abl","i8"].flatMap(brand => ["structure","genre","genre"].map(variable => ({
    brand, variable, status: "inconclusive", arm_a: "a", arm_b: "b", winner: null, concluded_at: null,
  })));
  const arms = { structure: ["a","b"], genre: ["a","b"], opening_line: ["reader_words","scene","question"] };
  for (const brand of ["nas","abl","i8"]) {
    assert.deepEqual(nextCandidate(brand, history, arms), {variable:"opening_line",armA:"reader_words",armB:"scene"});
    const first = { brand, variable:"opening_line", status:"concluded", arm_a:"reader_words",arm_b:"scene",winner:"scene",concluded_at:"2026-12-27" };
    assert.deepEqual(nextCandidate(brand,[...history,first],arms),{variable:"opening_line",armA:"scene",armB:"question"});
    assert.deepEqual(nextCandidate(brand,[...history,{...first,status:"inconclusive",winner:null}],arms),{variable:"opening_line",armA:"reader_words",armB:"question"});
    assert.equal(nextCandidate(brand,[...history,first,{...first,arm_a:"scene",arm_b:"question"}],arms),null);
  }
});
test("opening thresholds preserve other variables", () => {
  const input = { now:new Date("2026-12-27"),startedAt:new Date("2026-12-10"),armA:"a",armB:"b",rewardsA:[1,1,1,1],rewardsB:[9,9,9,9],variable:"opening_line" };
  assert.equal(judgeExperiment(input).recommendation,"continue");
  assert.equal(judgeExperiment({...input,rewardsA:[1,1,1,1,1],rewardsB:[9,9,9,9,9]}).recommendation,"conclude");
  assert.equal(judgeExperiment({...input,now:new Date("2027-01-07")}).recommendation,"inconclusive");
  assert.equal(judgeExperiment({...input,variable:"genre",rewardsA:[1,1,1],rewardsB:[9,9,9]}).recommendation,"conclude");
  assert.equal(judgeExperiment({...input,variable:"structure",now:new Date("2026-12-24"),rewardsA:[],rewardsB:[]}).recommendation,"inconclusive");
});
test("balance ignores cancelled and excluded, and validates revisions", () => {
  assert.equal(selectOpeningArm("reader_words","scene",[{arm:"reader_words",status:"cancelled"},{arm:"scene",status:"sent"}]),"reader_words");
  assert.equal(selectOpeningArm("reader_words","scene",[{arm:"reader_words",status:"pending",excluded:true}]),"reader_words");
  assert.equal(selectOpeningArm("reader_words","scene",[{arm:"reader_words",status:"sending"}]),"scene");
  assert.ok(openingLineIssue("你是不是很累？","question"));
  assert.ok(openingLineIssue(OPENING_ARMS.scene.examples[0],"scene"));
  assert.equal(eligibleOpeningPost("我今天先休息。",{arm:"reader_words",opening_line_text:"我之前先休息。"}),false);
  assert.equal(eligibleOpeningPost("我今天先休息。",{arm:"reader_words",opening_line_text:"我之前先休息。",revised_from_feedback:true}),true);
  assert.equal(eligibleOpeningPost("我今天先休息。",{arm:"reader_words",opening_line_text:"我今天先休息。",experiment_excluded:true}),false);
});
test("opening prompts replace hook rules only when assigned", () => {
  const input = {brand:"nas" as const,sceneSummary:"下班後仍在回覆訊息",structureType:"J1" as const,hookId:"you" as const};
  const original = buildThreadsWritingPrompt(input);
  assert.equal(createHash("sha256").update(original).digest("hex"),"ba0456bc45fbd177e70401b86822f07806a0779bef05d5773c8474fe40b5f9fc");
  assert.equal(original,buildThreadsWritingPrompt({...input,openingArm:undefined}));
  assert.ok(original.includes("本篇固定鉤子"));
  for (const arm of ["reader_words","scene","question"] as const) {
    const prompt = buildThreadsWritingPrompt({...input,openingArm:arm});
    assert.ok(prompt.includes(OPENING_ARMS[arm].rule));
    assert.ok(!prompt.includes("本篇固定鉤子"));
    assert.ok(!prompt.includes("固定用 challenge"));
  }
});
