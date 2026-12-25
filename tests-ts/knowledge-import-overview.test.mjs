import test from "node:test";
import assert from "node:assert/strict";
import { classifyKnowledgeImportFiles, commitKnowledgeImportBatch } from "../src/lib/knowledge-import-core.mjs";
import { contentMd5 } from "../src/lib/knowledge-note-core.mjs";

function note(i) {
  const content = "正文 " + i;
  return {
    id: "id-" + i, domain: "business-strategy", title: "Book " + i, author: "Author",
    domain_tags: ["test"], subdomain: "", source_file: "book-" + i + ".md",
    title_zh: "", title_zh_subtitle: "", author_zh: "", translator_zh: "", publisher_zh: "",
    zh_source_url: "", zh_status: "unverified", content, chars: [...content].length,
    content_md5: contentMd5(content), import_batch_id: null,
  };
}
const overview = ({ content, ...row }) => row;
const result = (rows) => rows.map(({ classification, matched_id, problems, warnings, preserve_title, title_to_fill }) =>
  ({ classification, matched_id, problems, warnings, preserve_title, title_to_fill }));

test("134 篇全文與摘要分類逐筆一致，涵蓋相同、變更、新書與重複書名", () => {
  const full = Array.from({ length: 134 }, (_, i) => note(i));
  const summaries = full.map(overview);
  for (const [i, original] of full.entries()) {
    const changed = { ...original, content: "新正文", chars: 3, content_md5: contentMd5("新正文") };
    const fresh = { ...original, title: "New " + i, source_file: "new-" + i + ".md" };
    const cases = [
      [[{ record: original }], ["skip"]],
      [[{ record: changed }], ["update"]],
      [[{ record: fresh }], ["insert"]],
      [[{ record: original }, { record: { ...original, source_file: "other-" + i + ".md" } }], ["problem", "problem"]],
    ];
    for (const [files, expected] of cases) {
      const oldRows = classifyKnowledgeImportFiles(files, full);
      const newRows = classifyKnowledgeImportFiles(files, summaries);
      assert.deepEqual(result(newRows), result(oldRows), "第 " + i + " 篇");
      assert.deepEqual(newRows.map((row) => row.problems.length ? "problem" : row.classification), expected);
    }
  }
});

test("匯入只為更新筆記讀取全文，並保留完整撤銷快照", async () => {
  const notes = [note(1), note(2), note(3)];
  const fetched = [];
  let saved;
  const store = {
    async getBatch() { return null; },
    async listNotes() { return notes.map(overview); },
    async getNote(id) { fetched.push(id); return notes.find((n) => n.id === id); },
    async insertBatch(batch) { saved = structuredClone(batch); },
    async updateNote() {},
    async insertNote() { return { id: "new" }; },
    async updateBatch() {},
  };
  const changed = { ...notes[1], content: "新", chars: 1, content_md5: contentMd5("新") };
  await commitKnowledgeImportBatch(store, {
    batchId: "test", files: [{ record: notes[0] }, { record: changed }],
    selectedRowKeys: ["0", "1"], warningsAcknowledged: true,
  });
  assert.deepEqual(fetched, ["id-2"]);
  assert.equal(saved.snapshot[0].content, notes[1].content);
});
