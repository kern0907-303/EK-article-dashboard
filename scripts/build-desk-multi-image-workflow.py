"""Build a private n8n draft from a fresh Publish Queue Runner export.
Usage: python3 scripts/build-desk-multi-image-workflow.py INPUT.json OUTPUT.json
The output retains credential references. Keep it outside the public repository.
"""
import argparse
import copy
import json
import uuid
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("input")
parser.add_argument("output")
parser.add_argument("--production-template", action="store_true",
                    help="Preserve the source workflow ID and webhook path for an offline replacement template")
args = parser.parse_args()
source = json.loads(Path(args.input).read_text())
nodes = {n["name"]: n for n in source["nodes"]}
connections = source["connections"]

def code(name, js):
    node = {"id": str(uuid.uuid4()), "name": name, "type": "n8n-nodes-base.code",
            "typeVersion": 2, "position": [0, 0], "parameters": {"jsCode": js}}
    source["nodes"].append(node)
    return node

def edge(a, b, output=0, index=0):
    arr = connections.setdefault(a, {}).setdefault("main", [])
    while len(arr) <= output:
        arr.append([])
    arr[output].append({"node": b, "type": "main", "index": index})

def branch(name, expression):
    node = {"id": str(uuid.uuid4()), "name": name, "type": "n8n-nodes-base.if",
            "typeVersion": 2.2, "position": [0, 0], "parameters": {
              "conditions": {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "strict", "version": 2},
              "conditions": [{"id": str(uuid.uuid4()), "leftValue": expression, "rightValue": True,
              "operator": {"type": "boolean", "operation": "true", "singleValue": True}}], "combinator": "and"},
              "options": {}}}
    source["nodes"].append(node)

def http(name, url, fields):
    node = copy.deepcopy(nodes["Post Photo"])
    node.update(id=str(uuid.uuid4()), name=name, position=[0, 0], onError="continueRegularOutput")
    node["parameters"]["url"] = url
    node["parameters"]["headerParameters"]["parameters"][0]["value"] = "=Bearer {{ $json.job.accessToken }}"
    node["parameters"]["bodyParameters"] = {"parameters": [{"name": k, "value": v} for k,v in fields]}
    source["nodes"].append(node)

prep = nodes["Prepare Claim"]["parameters"]["jsCode"]
nodes["Prepare Claim"]["parameters"]["jsCode"] = prep.replace("image_url,test_mode", "image_url,extra_image_urls,test_mode")
build = nodes["Build Jobs"]["parameters"]["jsCode"]
build = build.replace("out.push({ json: { rowId:", r"""const extra = row.extra_image_urls == null ? [] : row.extra_image_urls;
    const valid = Array.isArray(extra) && extra.length <= 3 &&
      extra.every(u => typeof u === 'string' && /^https:\/\/[^\s/]+\/[^\s]+$/.test(u));
    if (!valid) credError = '說明圖網址或數量不正確，未發送';
    out.push({ json: { jobIndex: out.length, imageUrls: [imageUrl, ...(valid ? extra : [])], rowId:""")
assert "jobIndex: out.length" in build
nodes["Build Jobs"]["parameters"]["jsCode"] = build
photo = nodes["Photo Result"]["parameters"]["jsCode"]
start = photo.index("const responses = new Map();")
end = photo.index("  const ok = ", start)
photo = photo[:start] + """const responses = new Map();
for (const [position, item] of $input.all().entries()) {
  const r = item.json;
  if (!Number.isInteger(r.jobIndex)) continue;
  responses.set(r.jobIndex, responses.has(r.jobIndex) ? null : { position, value: r.response || {}, error: r.error });
}
return $('Build Jobs').all().map(function (item) {
  const job = item.json;
  const response = responses.get(job.jobIndex);
  const r = response && response.value || {};
""" + photo[end:]
photo = photo.replace("result.error = String(job.credError ||", "result.error = String(job.credError || (response && response.error) ||")
photo = photo.replace("if (r.error && r.error.is_transient === true)", "if (!(response && response.error) && r.error && r.error.is_transient === true)")
nodes["Photo Result"]["parameters"]["jsCode"] = photo
# Run one job at a time. The loop's done output contains normalized results keyed by jobIndex.
source["nodes"].append({"id":str(uuid.uuid4()),"name":"Loop Jobs","type":"n8n-nodes-base.splitInBatches",
    "typeVersion":3,"position":[0,0],"parameters":{"batchSize":1,"options":{}}})
for name in ["Build Jobs", "Post Photo"]:
    connections.pop(name, None)
edge("Build Jobs","Loop Jobs")
edge("Loop Jobs","Photo Result",0)
edge("Loop Jobs","Multiple images?",1)
branch("Multiple images?", "={{ $json.imageUrls.length > 1 && !$json.credError }}")
edge("Multiple images?","Multi State",0)
edge("Multiple images?","Post Photo",1)
# A missing credential or invalid image list must never reach Facebook.
branch("Valid single job?", "={{ !$json.credError }}")
connections["Multiple images?"]["main"][1] = []
edge("Multiple images?","Valid single job?",1)
edge("Valid single job?","Post Photo",0)
code("Rejected job", """const j = $input.first().json;
return [{json:{jobIndex:j.jobIndex, response:{}, error:j.credError || '未發送'}}];""")
edge("Valid single job?","Rejected job",1)
edge("Rejected job","Loop Jobs")
code("Single response", """const job = $('Loop Jobs').item.json;
return [{json:{jobIndex:job.jobIndex, response:$input.first().json}}];""")
edge("Post Photo","Single response")
edge("Single response","Loop Jobs")
nodes["Post Photo"]["onError"] = "continueRegularOutput"
code("Multi State", """return [{json:{job:$input.first().json, ids:[], error:''}}];""")
previous = "Multi State"
for i in range(1, 5):
    check = "Has Photo " + str(i)
    upload = "Upload Photo " + str(i)
    receive = "Receive Photo " + str(i)
    branch(check, "={{ !$json.error && $json.ids.length < $json.job.imageUrls.length }}")
    edge(previous, check)
    http(upload, "=https://graph.facebook.com/v22.0/{{ $json.job.pageId }}/photos",
         [("url","={{ $json.job.imageUrls[$json.ids.length] }}"),("published","false")])
    edge(check, upload, 0)
    edge(check, "Ready Feed?", 1)
    code(receive, """const state = $('""" + check + """').item.json;
const r = $input.first().json || {};
if (!r.id) {
  state.error = '第 ' + (state.ids.length+1) + ' 張上傳失敗：' +
    String(r.error?.message || r.message || '沒有照片編號').slice(0,200);
} else state.ids.push(String(r.id));
return [{json:state}];""")
    edge(upload, receive)
    previous = receive
edge(previous,"Ready Feed?")
branch("Ready Feed?", "={{ !$json.error && $json.ids.length === $json.job.imageUrls.length }}")
http("Publish Feed", "=https://graph.facebook.com/v22.0/{{ $json.job.pageId }}/feed",
     [("message","={{ $json.job.caption }}"),
      ("attached_media","={{ JSON.stringify($json.ids.map(id => ({media_fbid:id}))) }}"),
      ("published",'={{ $json.job.testMode ? "false" : "true" }}')])
edge("Ready Feed?","Publish Feed",0)
code("Feed response", r"""const state = $('Ready Feed?').item.json;
const r = $input.first().json || {};
let reason = typeof r.error?.message === 'string' ? r.error.message :
  typeof r.error === 'string' ? r.error : typeof r.message === 'string' ? r.message : '';
const token = String(state.job.accessToken || '');
if (token) reason = reason.split(token).join('[已遮蔽]');
reason = reason.replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [已遮蔽]')
  .replace(/(access_token[=:\s]+)[^\s&"',;]+/gi, '$1[已遮蔽]')
  .replace(/\bEA[A-Za-z0-9_-]{16,}\b/g, '[已遮蔽]').trim().slice(0,150);
const error = '發送結果不明：請先到粉專確認' + (reason ? '（Meta 回應：' + reason + '）' : '');
return [{json:{jobIndex:state.job.jobIndex,
  response: r.id ? {id:String(r.id),post_id:String(r.id)} : {},
  error: r.id ? '' : error}}];""")
edge("Publish Feed","Feed response")
code("Upload failed", """const state = $input.first().json;
return [{json:{jobIndex:state.job.jobIndex,response:{},error:state.error || '圖片未全部上傳'}}];""")
# A completed upload set goes to the feed; only an error is sent to the failure handler.
# Check the final stage explicitly before sending its state into Ready Feed.
edge("Ready Feed?","Upload failed",1)
edge("Feed response","Loop Jobs")
edge("Upload failed","Loop Jobs")
# Preserve existing single-photo comment behavior. For a feed response fbPhotoId
# already contains the feed id, so the existing comment URL targets the post.
if not args.production_template:
    source["name"] = "Publish Queue Runner 多圖審查用（停用）"
source["active"] = False
if not args.production_template:
    source.pop("id", None)
source.pop("versionId", None)
source.pop("pinData", None)
if not args.production_template:
    nodes["Queue Webhook"]["parameters"]["path"] = "desk-multi-image-review-disabled"
# Arrange new nodes for inspection.
for i,n in enumerate(source["nodes"]):
    if n["name"] not in nodes:
        n["position"] = [1200 + (i % 6)*240, 800 + (i//6)*180]
Path(args.output).write_text(json.dumps(source, ensure_ascii=False, indent=2))
