import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SocialLearningClient,
  SocialLearningError,
  EXTRACT_PATH,
  type FetchLike,
  type FetchResponse,
} from "../src/client.js";
import type { TranscriptMessage } from "../src/transcript.js";

interface Captured {
  url: string;
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal };
}

function fakeFetch(response: FetchResponse): { fetch: FetchLike; captured: Captured[] } {
  const captured: Captured[] = [];
  const fetch: FetchLike = async (url, init) => {
    captured.push({ url, init });
    return response;
  };
  return { fetch, captured };
}

function ok(body: unknown): FetchResponse {
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
}

const messages: TranscriptMessage[] = [
  { id: "0", speaker: "ada", text: "yo" },
  { id: "1", speaker: "assistant", text: "hi" },
];

test("POSTs the transcript to the extract endpoint with bearer auth", async () => {
  const { fetch, captured } = fakeFetch(ok({ profile: {}, prompt_block: "CARD" }));
  const client = new SocialLearningClient({
    fetch,
    serviceUrl: "https://api.humalike.com",
    apiKey: "ak_test",
    timeoutMs: 1000,
  });

  const result = await client.extract(messages, "openclaw:t1");

  assert.equal(result.promptBlock, "CARD");
  assert.equal(captured.length, 1);
  const call = captured[0]!;
  assert.equal(call.url, `https://api.humalike.com${EXTRACT_PATH}`);
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers["Authorization"], "Bearer ak_test");
  assert.equal(call.init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(call.init.body), {
    transcript: { messages, source: "openclaw:t1" },
  });
});

test("omits source when not provided", async () => {
  const { fetch, captured } = fakeFetch(ok({ prompt_block: "CARD" }));
  const client = new SocialLearningClient({
    fetch,
    serviceUrl: "https://api.humalike.com",
    apiKey: "ak_test",
    timeoutMs: 1000,
  });
  await client.extract(messages);
  assert.deepEqual(JSON.parse(captured[0]!.init.body), { transcript: { messages } });
});

test("throws with the status on a non-2xx response", async () => {
  const { fetch } = fakeFetch({ ok: false, status: 502, text: async () => "upstream boom" });
  const client = new SocialLearningClient({
    fetch,
    serviceUrl: "https://api.humalike.com",
    apiKey: "ak_test",
    timeoutMs: 1000,
  });
  await assert.rejects(client.extract(messages), (error: unknown) => {
    assert.ok(error instanceof SocialLearningError);
    assert.equal(error.status, 502);
    return true;
  });
});

test("throws when prompt_block is missing", async () => {
  const { fetch } = fakeFetch(ok({ profile: {} }));
  const client = new SocialLearningClient({
    fetch,
    serviceUrl: "https://api.humalike.com",
    apiKey: "ak_test",
    timeoutMs: 1000,
  });
  await assert.rejects(client.extract(messages), SocialLearningError);
});

test("wraps a transport failure in SocialLearningError", async () => {
  const fetch: FetchLike = async () => {
    throw new Error("ECONNREFUSED");
  };
  const client = new SocialLearningClient({
    fetch,
    serviceUrl: "https://api.humalike.com",
    apiKey: "ak_test",
    timeoutMs: 1000,
  });
  await assert.rejects(client.extract(messages), SocialLearningError);
});
