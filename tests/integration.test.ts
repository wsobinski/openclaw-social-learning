/**
 * End-to-end test of the real plugin entry.
 *
 * This imports the actual default export from `src/index.ts` — which is built
 * with the real `openclaw/plugin-sdk` `definePluginEntry` — drives its
 * `register(api)` with a minimal fake host API, then invokes the captured
 * `before_prompt_build` hook across two turns with a stubbed global `fetch`.
 * It proves the whole runtime path (register → hook → transcript → client →
 * cache → inject) without a live gateway or the live Humalike API.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import entry from "../src/index.js";

type Hook = (...args: unknown[]) => unknown;

interface CapturedRequest {
  url: string;
  init: { method: string; headers: Record<string, string>; body: string };
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test("real entry registers hooks and injects the voice card across turns", async () => {
  process.env["HUMALIKE_API_KEY"] = "ak_int_test";

  const realFetch = globalThis.fetch;
  const calls: CapturedRequest[] = [];
  // Replacing the global fetch is a legitimate integration seam (no module mocking).
  (globalThis as unknown as { fetch: unknown }).fetch = async (
    url: string,
    init: CapturedRequest["init"],
  ) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ profile: { summary: "terse crew" }, prompt_block: "VOICE-CARD-XYZ" }),
    };
  };

  try {
    const hooks: Record<string, Hook> = {};
    const fakeApi = {
      pluginConfig: { refreshEveryTurns: 5, minMessages: 1 } as Record<string, unknown>,
      logger: {
        info: (_m: string) => {},
        warn: (_m: string) => {},
        error: (_m: string) => {},
        debug: (_m: string) => {},
      },
      on: (name: string, handler: Hook) => {
        hooks[name] = handler;
      },
    };

    // Drive the real definePluginEntry result.
    entry.register(fakeApi as unknown as Parameters<typeof entry.register>[0]);

    const onPrompt = hooks["before_prompt_build"];
    const onStop = hooks["gateway_stop"];
    assert.ok(onPrompt, "before_prompt_build registered");
    assert.ok(onStop, "gateway_stop registered");

    const event = {
      prompt: "keep it short",
      messages: [
        { role: "user", senderName: "ada", content: "yo wassup" },
        { role: "assistant", content: "Hello! How may I assist you today?" },
        { role: "user", senderName: "ada", content: "lol just vibe" },
      ],
    };
    const ctx = { sessionKey: "thread-int-1" };

    // Turn 1: nothing cached yet -> no injection, but a background refresh is kicked.
    const first = await onPrompt(event, ctx);
    assert.equal(first, undefined);
    await flush();

    // The client called the real extract endpoint with bearer auth + transcript.
    const call = calls[0];
    assert.ok(call, "fetch was called");
    assert.match(call.url, /\/v1\/social-learning\/actions\/extract$/);
    assert.equal(call.init.method, "POST");
    assert.equal(call.init.headers["Authorization"], "Bearer ak_int_test");
    const sentBody = JSON.parse(call.init.body) as {
      transcript: { messages: { id: string; speaker: string; text: string }[] };
    };
    assert.deepEqual(sentBody.transcript.messages, [
      { id: "0", speaker: "ada", text: "yo wassup" },
      { id: "1", speaker: "assistant", text: "Hello! How may I assist you today?" },
      { id: "2", speaker: "ada", text: "lol just vibe" },
    ]);

    // Turn 2: the cached voice card is injected as appendContext (injectInto default "user").
    const second = await onPrompt(event, ctx);
    assert.deepEqual(second, { appendContext: "VOICE-CARD-XYZ" });

    // Lifecycle teardown does not throw.
    await onStop({});
  } finally {
    globalThis.fetch = realFetch;
    delete process.env["HUMALIKE_API_KEY"];
  }
});
