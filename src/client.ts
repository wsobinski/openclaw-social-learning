/**
 * Thin client for the Humalike Social Learning API.
 *
 * One call:  POST {serviceUrl}/v1/social-learning/actions/extract
 *   auth:    Authorization: Bearer ak_...
 *   body:    { "transcript": { "messages": [{ "speaker", "text" }], "source"? } }
 *   200:     { "profile": {...}, "prompt_block": "..." }
 *
 * We use only `prompt_block` — the voice card injected into the agent turn.
 * `fetch` is injected (not imported) so the client is testable with a fake and
 * carries no network dependency of its own.
 */

import type { TranscriptMessage } from "./transcript.js";

export const EXTRACT_PATH = "/v1/social-learning/actions/extract";

/** The subset of the Fetch API this client relies on — keeps fakes trivial. */
export interface FetchResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<FetchResponse>;

export interface SocialLearningClientOptions {
  fetch: FetchLike;
  serviceUrl: string;
  apiKey: string;
  timeoutMs: number;
}

export interface ExtractResult {
  promptBlock: string;
  profile: unknown;
}

export class SocialLearningError extends Error {
  override readonly name = "SocialLearningError";
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export class SocialLearningClient {
  readonly #fetch: FetchLike;
  readonly #endpoint: string;
  readonly #apiKey: string;
  readonly #timeoutMs: number;

  constructor(options: SocialLearningClientOptions) {
    this.#fetch = options.fetch;
    this.#endpoint = `${options.serviceUrl}${EXTRACT_PATH}`;
    this.#apiKey = options.apiKey;
    this.#timeoutMs = options.timeoutMs;
  }

  /** Extract a voice card for `messages`. Throws {@link SocialLearningError} on failure. */
  async extract(messages: TranscriptMessage[], source?: string): Promise<ExtractResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
    const body = JSON.stringify({
      transcript: source === undefined ? { messages } : { messages, source },
    });

    let response: FetchResponse;
    try {
      response = await this.#fetch(this.#endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          "Content-Type": "application/json",
        },
        body,
        signal: controller.signal,
      });
    } catch (cause) {
      throw new SocialLearningError(
        `request to ${this.#endpoint} failed: ${describe(cause)}`,
      );
    } finally {
      clearTimeout(timer);
    }

    const raw = await response.text();
    if (!response.ok) {
      throw new SocialLearningError(
        `extract returned ${response.status}: ${truncate(raw)}`,
        response.status,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new SocialLearningError("extract returned a non-JSON body");
    }

    const promptBlock = readPromptBlock(parsed);
    if (promptBlock === undefined) {
      throw new SocialLearningError("extract response had no prompt_block");
    }
    return { promptBlock, profile: readProfile(parsed) };
  }
}

function readPromptBlock(parsed: unknown): string | undefined {
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const value = (parsed as Record<string, unknown>)["prompt_block"];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readProfile(parsed: unknown): unknown {
  return typeof parsed === "object" && parsed !== null
    ? (parsed as Record<string, unknown>)["profile"]
    : undefined;
}

function describe(cause: unknown): string {
  if (cause instanceof Error) {
    return cause.name === "AbortError" ? "timed out" : cause.message;
  }
  return String(cause);
}

function truncate(text: string, max = 200): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
