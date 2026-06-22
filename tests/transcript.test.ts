import { test } from "node:test";
import assert from "node:assert/strict";

import { toTranscriptMessages, type InboundMessage } from "../src/transcript.js";

const opts = { agentSpeakerName: "assistant", maxMessages: 100 };

test("maps user and assistant roles to speakers, with positional ids", () => {
  const messages: InboundMessage[] = [
    { role: "user", senderName: "ada", content: "hey" },
    { role: "assistant", content: "hi there" },
  ];
  assert.deepEqual(toTranscriptMessages(messages, opts), [
    { id: "0", speaker: "ada", text: "hey" },
    { id: "1", speaker: "assistant", text: "hi there" },
  ]);
});

test("uses a host message id when present, else the positional fallback", () => {
  const messages: InboundMessage[] = [
    { role: "user", id: "msg-abc", content: "a" },
    { role: "user", messageId: "msg-def", content: "b" },
    { role: "user", content: "c" }, // no id -> positional fallback ("2")
  ];
  assert.deepEqual(
    toTranscriptMessages(messages, opts).map((m) => m.id),
    ["msg-abc", "msg-def", "2"],
  );
});

test("prefers senderName, then name, then senderId, then 'user'", () => {
  const messages: InboundMessage[] = [
    { role: "user", senderName: "ada", name: "x", senderId: "u1", content: "a" },
    { role: "user", name: "grace", senderId: "u2", content: "b" },
    { role: "user", senderId: "u3", content: "c" },
    { role: "user", content: "d" },
  ];
  assert.deepEqual(
    toTranscriptMessages(messages, opts).map((m) => m.speaker),
    ["ada", "grace", "u3", "user"],
  );
});

test("drops system messages and empty content (ids follow output position)", () => {
  const messages: InboundMessage[] = [
    { role: "system", content: "you are an agent" },
    { role: "user", content: "   " },
    { role: "user", content: "real" },
  ];
  assert.deepEqual(toTranscriptMessages(messages, opts), [
    { id: "0", speaker: "user", text: "real" },
  ]);
});

test("flattens multi-part content into text", () => {
  const messages: InboundMessage[] = [
    {
      role: "user",
      senderName: "ada",
      content: [
        { type: "text", text: "hello " },
        { type: "image", text: undefined },
        { type: "text", text: "world" },
      ],
    },
  ];
  assert.deepEqual(toTranscriptMessages(messages, opts), [
    { id: "0", speaker: "ada", text: "hello world" },
  ]);
});

test("keeps only the most recent maxMessages", () => {
  const messages: InboundMessage[] = Array.from({ length: 10 }, (_, i) => ({
    role: "user",
    content: `m${i}`,
  }));
  const out = toTranscriptMessages(messages, { agentSpeakerName: "assistant", maxMessages: 3 });
  assert.deepEqual(
    out.map((m) => m.text),
    ["m7", "m8", "m9"],
  );
});
