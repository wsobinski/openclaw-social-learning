/**
 * Mapping from OpenClaw session messages to the Humalike transcript shape.
 *
 * The Social Learning API expects a transcript of messages where each carries
 * `speaker`, `text`, and a required `id` (see the monorepo `social_norms`
 * `Message`/`Transcript` schema — `id` has no default, so omitting it is a 422).
 * The `before_prompt_build` hook hands us `event.messages` typed as `unknown[]`,
 * so this module reads each element defensively. It is deliberately SDK-free and
 * pure so it can be unit-tested without the host.
 */

/** A single Humalike transcript message — the wire shape the API consumes. */
export interface TranscriptMessage {
  /** Required by the API; sourced from the host message id or a positional fallback. */
  id: string;
  speaker: string;
  text: string;
}

/** The fields we read off an OpenClaw session message, all best-effort. */
export interface InboundMessage {
  id?: string;
  messageId?: string;
  uuid?: string;
  role?: string;
  content?: unknown;
  senderName?: string;
  name?: string;
  senderId?: string;
}

export interface MapOptions {
  /** Label used for the agent's own messages (config.agentSpeakerName). */
  agentSpeakerName: string;
  /** Keep at most this many of the most recent messages. */
  maxMessages: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Flatten string-or-parts content into plain text. */
function extractText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => str(asRecord(part)["text"]) ?? "")
      .join("")
      .trim();
  }
  return "";
}

/** Resolve the speaker label for a message. */
function speakerFor(message: Record<string, unknown>, agentSpeakerName: string): string {
  if (message["role"] === "assistant") return agentSpeakerName;
  return (
    str(message["senderName"]) ?? str(message["name"]) ?? str(message["senderId"]) ?? "user"
  );
}

/**
 * Resolve the message id the API requires: prefer a stable host id, else fall
 * back to the message's position in the mapped transcript (unique per request).
 */
function idFor(message: Record<string, unknown>, fallbackIndex: number): string {
  for (const key of ["id", "messageId", "uuid"]) {
    const value = message[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return String(fallbackIndex);
}

/**
 * Convert loaded session messages into a Humalike transcript: system messages
 * are dropped, empty messages are skipped, every message gets `id`/`speaker`/
 * `text`, and only the most recent `maxMessages` are kept (the API reads recent
 * behaviour, not the full log).
 */
export function toTranscriptMessages(
  messages: readonly unknown[],
  { agentSpeakerName, maxMessages }: MapOptions,
): TranscriptMessage[] {
  const mapped: TranscriptMessage[] = [];
  for (const raw of messages) {
    const message = asRecord(raw);
    if (message["role"] === "system") continue;
    const text = extractText(message["content"]);
    if (text.length === 0) continue;
    mapped.push({
      id: idFor(message, mapped.length),
      speaker: speakerFor(message, agentSpeakerName),
      text,
    });
  }
  return maxMessages > 0 && mapped.length > maxMessages
    ? mapped.slice(mapped.length - maxMessages)
    : mapped;
}
