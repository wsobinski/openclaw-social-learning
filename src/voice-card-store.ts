/**
 * The voice-card cache + refresh engine, keyed per thread.
 *
 * This mirrors the Hermes plugin's behaviour: inject the currently-cached card,
 * and re-extract every `refreshEveryTurns` turns from the most recent messages.
 * A failed extraction is skipped silently (the previous card stays) and retried
 * on the next cycle — no backoff, no TTL, exactly like Hermes.
 *
 * The differences from Hermes are forced by OpenClaw's setup, not by choice:
 *  - **Per-thread keying.** One gateway serves many independent channels/DMs;
 *    a single shared card would bleed one room's voice into another. The
 *    `before_prompt_build` hook hands us a per-session id to key on.
 *  - **Non-blocking refresh + in-flight dedupe.** The hook runs on the live turn
 *    path and OpenClaw can fire overlapping turns on one thread, so the refresh
 *    runs in the background (the turn never waits on the network) and at most one
 *    runs per thread at a time. The observable behaviour — cached card injected,
 *    refreshed on the turn cadence — is the same as Hermes.
 */

import type { SocialLearningClient } from "./client.js";
import type { TranscriptMessage } from "./transcript.js";

/** The slice of the host `PluginLogger` we use (single-string messages; `debug` optional). */
export interface PluginLoggerLike {
  debug?: (message: string) => void;
  warn: (message: string) => void;
}

export interface VoiceCardStoreOptions {
  client: Pick<SocialLearningClient, "extract">;
  refreshEveryTurns: number;
  minMessages: number;
  log?: PluginLoggerLike;
  logRequests?: boolean;
}

interface ThreadState {
  card: string | null;
  turnsSinceRefresh: number;
  inFlight: boolean;
}

function newThreadState(): ThreadState {
  return {
    card: null,
    turnsSinceRefresh: Number.POSITIVE_INFINITY, // force a refresh attempt on the first eligible turn
    inFlight: false,
  };
}

export class VoiceCardStore {
  readonly #client: Pick<SocialLearningClient, "extract">;
  readonly #refreshEveryTurns: number;
  readonly #minMessages: number;
  readonly #log: PluginLoggerLike | undefined;
  readonly #logRequests: boolean;
  readonly #threads = new Map<string, ThreadState>();

  constructor(options: VoiceCardStoreOptions) {
    this.#client = options.client;
    this.#refreshEveryTurns = options.refreshEveryTurns;
    this.#minMessages = options.minMessages;
    this.#log = options.log;
    this.#logRequests = options.logRequests ?? false;
  }

  /** The card currently cached for a thread, if any. */
  card(threadId: string): string | null {
    return this.#threads.get(threadId)?.card ?? null;
  }

  /**
   * Record a turn for `threadId`, kick off a background refresh if one is due,
   * and return the card to inject right now (may be `null` early on). Never
   * awaits the network.
   */
  onTurn(threadId: string, messages: TranscriptMessage[]): string | null {
    const state = this.#threadState(threadId);
    state.turnsSinceRefresh += 1;
    if (this.#shouldRefresh(state, messages.length)) {
      void this.#refresh(threadId, state, messages);
    }
    return state.card;
  }

  /**
   * Refresh a thread's card now and await it. Exposed for tests and for any
   * caller that wants deterministic, awaited behaviour; `onTurn` calls the same
   * path fire-and-forget.
   */
  async refreshNow(threadId: string, messages: TranscriptMessage[]): Promise<void> {
    await this.#refresh(threadId, this.#threadState(threadId), messages);
  }

  /** Drop all cached state (e.g. on gateway stop). */
  clear(): void {
    this.#threads.clear();
  }

  #threadState(threadId: string): ThreadState {
    let state = this.#threads.get(threadId);
    if (state === undefined) {
      state = newThreadState();
      this.#threads.set(threadId, state);
    }
    return state;
  }

  #shouldRefresh(state: ThreadState, messageCount: number): boolean {
    if (state.inFlight) return false;
    if (messageCount < this.#minMessages) return false;
    return state.turnsSinceRefresh >= this.#refreshEveryTurns;
  }

  async #refresh(
    threadId: string,
    state: ThreadState,
    messages: TranscriptMessage[],
  ): Promise<void> {
    if (state.inFlight) return;
    state.inFlight = true;
    if (this.#logRequests) {
      this.#log?.debug?.(
        `social-learning: extracting voice card (thread=${threadId}, messages=${messages.length})`,
      );
    }
    try {
      const { promptBlock } = await this.#client.extract(messages, `openclaw:${threadId}`);
      state.card = promptBlock;
      if (this.#logRequests) {
        this.#log?.debug?.(`social-learning: voice card updated (thread=${threadId})`);
      }
    } catch (cause) {
      // Keep the previous card (if any) in place and retry on the next cycle — like Hermes.
      const reason = cause instanceof Error ? cause.message : String(cause);
      this.#log?.warn(
        `social-learning: extract failed (thread=${threadId}); keeping previous card, retrying next cycle: ${reason}`,
      );
    } finally {
      state.turnsSinceRefresh = 0;
      state.inFlight = false;
    }
  }
}
