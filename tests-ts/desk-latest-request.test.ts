import assert from "node:assert/strict";
import { test } from "node:test";
import { createDeskRequestGate, runLatestDeskRequest } from "@/lib/desk-latest-request";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function harness() {
  const gate = createDeskRequestGate();
  const state = { cards: [] as string[], counts: {} as Record<string, number>, error: "", loading: false };
  const load = (tab: string, promise: Promise<string[]>) => runLatestDeskRequest(gate, () => promise, {
    start: () => { state.loading = true; state.error = ""; },
    success: rows => { state.cards = rows; state.counts[tab] = rows.length; },
    error: e => { state.error = (e as Error).message; },
    finish: () => { state.loading = false; },
  });
  return { gate, state, load };
}

test("late draft response cannot replace scheduled cards or counts", async () => {
  const { state, load } = harness();
  const draft = deferred<string[]>(), scheduled = deferred<string[]>();
  const first = load("draft", draft.promise);
  const second = load("scheduled", scheduled.promise);
  scheduled.resolve(["scheduled"]);
  await second;
  draft.resolve(["draft"]);
  await first;
  assert.deepEqual(state, { cards: ["scheduled"], counts: { scheduled: 1 }, error: "", loading: false });
});

test("stale failure and cleanup cannot change the current request", async () => {
  const { state, load } = harness();
  const old = deferred<string[]>(), current = deferred<string[]>();
  const first = load("draft", old.promise);
  const second = load("scheduled", current.promise);
  old.reject(new Error("old failure"));
  await first;
  assert.equal(state.error, "");
  assert.equal(state.loading, true);
  current.resolve(["scheduled"]);
  await second;
  assert.deepEqual(state.cards, ["scheduled"]);
  assert.equal(state.loading, false);
});

test("switching away invalidates an outstanding request without starting another", async () => {
  const { gate, state, load } = harness();
  const old = deferred<string[]>();
  const first = load("draft", old.promise);
  gate.invalidate();
  state.loading = false;
  old.resolve(["draft"]);
  await first;
  assert.deepEqual(state.cards, []);
  assert.deepEqual(state.counts, {});
});
