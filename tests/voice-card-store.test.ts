import { test } from "node:test";
import assert from "node:assert/strict";

import { VoiceCardStore } from "../src/voice-card-store.js";
import type { TranscriptMessage } from "../src/transcript.js";

/** Run queued microtasks so a fire-and-forget refresh settles. */
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function transcript(n: number): TranscriptMessage[] {
  return Array.from({ length: n }, (_, i) => ({ id: String(i), speaker: "u", text: `m${i}` }));
}

class FakeClient {
  calls: TranscriptMessage[][] = [];
  impl: (n: number) => Promise<{ promptBlock: string; profile: unknown }> = async (n) => ({
    promptBlock: `CARD${n}`,
    profile: null,
  });
  async extract(messages: TranscriptMessage[]): Promise<{ promptBlock: string; profile: unknown }> {
    const n = this.calls.length;
    this.calls.push(messages);
    return this.impl(n);
  }
}

test("first eligible turn refreshes in the background; card lands for the next turn", async () => {
  const client = new FakeClient();
  const store = new VoiceCardStore({ client, refreshEveryTurns: 5, minMessages: 2 });

  assert.equal(store.onTurn("t", transcript(3)), null); // nothing cached yet
  await tick();
  assert.equal(client.calls.length, 1);
  assert.equal(store.card("t"), "CARD0");

  assert.equal(store.onTurn("t", transcript(3)), "CARD0"); // injects on the next turn
  await tick();
  assert.equal(client.calls.length, 1); // not due again yet
});

test("does not call the API until minMessages is reached", async () => {
  const client = new FakeClient();
  const store = new VoiceCardStore({ client, refreshEveryTurns: 5, minMessages: 4 });

  store.onTurn("t", transcript(2));
  await tick();
  assert.equal(client.calls.length, 0);
  assert.equal(store.card("t"), null);

  store.onTurn("t", transcript(4));
  await tick();
  assert.equal(client.calls.length, 1);
});

test("refreshes again after refreshEveryTurns turns", async () => {
  const client = new FakeClient();
  const store = new VoiceCardStore({ client, refreshEveryTurns: 3, minMessages: 1 });

  for (let i = 0; i < 4; i++) {
    store.onTurn("t", transcript(5));
    await tick();
  }
  assert.equal(client.calls.length, 2); // turn 1 (initial) + turn 4 (cadence)
  assert.equal(store.card("t"), "CARD1");
});

test("dedupes concurrent refreshes (one in flight per thread)", async () => {
  const client = new FakeClient();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  client.impl = async (n) => {
    await gate;
    return { promptBlock: `CARD${n}`, profile: null };
  };
  const store = new VoiceCardStore({ client, refreshEveryTurns: 1, minMessages: 1 });

  store.onTurn("t", transcript(5));
  store.onTurn("t", transcript(5)); // second turn while the first refresh is in flight
  await tick();
  assert.equal(client.calls.length, 1);

  release();
  await tick();
  assert.equal(store.card("t"), "CARD0");
});

test("keeps the previous card on failure and retries next cycle (no backoff)", async () => {
  const client = new FakeClient();
  const store = new VoiceCardStore({ client, refreshEveryTurns: 1, minMessages: 1 });

  store.onTurn("t", transcript(5));
  await tick();
  assert.equal(store.card("t"), "CARD0");

  client.impl = async () => {
    throw new Error("boom");
  };
  store.onTurn("t", transcript(5));
  await tick();
  assert.equal(client.calls.length, 2);
  assert.equal(store.card("t"), "CARD0"); // previous card preserved

  // No backoff: the very next eligible cycle retries immediately (refreshEveryTurns=1).
  store.onTurn("t", transcript(5));
  await tick();
  assert.equal(client.calls.length, 3);
  assert.equal(store.card("t"), "CARD0"); // still the old card while failing

  // A healthy API on the next cycle updates the card.
  client.impl = async (n) => ({ promptBlock: `CARD${n}`, profile: null });
  store.onTurn("t", transcript(5));
  await tick();
  assert.equal(client.calls.length, 4);
  assert.equal(store.card("t"), "CARD3");
});

test("isolates cache state per thread", async () => {
  const client = new FakeClient();
  const store = new VoiceCardStore({ client, refreshEveryTurns: 5, minMessages: 1 });

  store.onTurn("a", transcript(5));
  await tick();
  store.onTurn("b", transcript(5));
  await tick();

  assert.equal(store.card("a"), "CARD0");
  assert.equal(store.card("b"), "CARD1");
  store.clear();
  assert.equal(store.card("a"), null);
});
