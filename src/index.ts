/**
 * Humalike Social Learning — OpenClaw plugin entry point.
 *
 * On every turn we read the loaded session history (the `before_prompt_build`
 * hook), map it to a Humalike transcript, and inject the cached "voice card"
 * so the agent's reply fits the room. The card is refreshed in the background
 * on a cadence — the turn itself never waits on the network.
 *
 * Mirrors the Hermes plugin (maksbilski/hermes-social-learning); the
 * observe→extract→cache→inject loop is identical, but OpenClaw's
 * `before_prompt_build` hook hands us the real session history, so we drop
 * Hermes' fragile message-buffering and add per-thread caching, async
 * non-blocking refresh, and in-flight dedupe (all forced by OpenClaw's setup).
 *
 * Wired against the public `openclaw/plugin-sdk` (v2026.6.9), per the official
 * plugin docs: typed hooks via `api.on(name, handler)`, plugin config via
 * `api.pluginConfig`, logging via `api.logger`. The `before_prompt_build` event
 * carries `{ prompt, messages }`; thread/session identity lives on the hook's
 * second `ctx` argument.
 */

import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";

import { ConfigError, resolveConfig, type PluginConfig } from "./config.js";
import { SocialLearningClient, type FetchLike } from "./client.js";
import { toTranscriptMessages } from "./transcript.js";
import { VoiceCardStore } from "./voice-card-store.js";

const PLUGIN_ID = "social-learning";

/** Adapt the host's global `fetch` to the client's narrow {@link FetchLike}. */
const fetchLike: FetchLike = (url, init) => fetch(url, init);

export default definePluginEntry({
  id: PLUGIN_ID,
  name: "Humalike Social Learning",
  description: "Inject a group's voice into the agent's replies via the Humalike Social Learning API.",
  register(api) {
    let config: PluginConfig;
    try {
      config = resolveConfig(api.pluginConfig, process.env);
    } catch (error) {
      if (error instanceof ConfigError) {
        // Misconfiguration must not take the gateway down — disable the plugin loudly.
        api.logger.error(`social-learning disabled: ${error.message}`);
        return;
      }
      throw error;
    }

    const client = new SocialLearningClient({
      fetch: fetchLike,
      serviceUrl: config.serviceUrl,
      apiKey: config.apiKey,
      timeoutMs: config.requestTimeoutMs,
    });

    const store = new VoiceCardStore({
      client,
      refreshEveryTurns: config.refreshEveryTurns,
      minMessages: config.minMessages,
      log: api.logger,
      logRequests: config.logRequests,
    });

    api.on("before_prompt_build", (event, ctx) => {
      const threadId =
        ctx.sessionKey ?? ctx.sessionId ?? ctx.chatId ?? ctx.channelId ?? "default";
      const transcript = toTranscriptMessages(event.messages, {
        agentSpeakerName: config.agentSpeakerName,
        maxMessages: config.maxMessages,
      });
      const card = store.onTurn(threadId, transcript);
      if (card === null) return undefined;
      return config.injectInto === "system"
        ? { appendSystemContext: card }
        : { appendContext: card };
    });

    api.on("gateway_stop", () => store.clear());

    api.logger.info(
      `social-learning ready (serviceUrl=${config.serviceUrl}, refreshEveryTurns=${config.refreshEveryTurns}, injectInto=${config.injectInto})`,
    );
  },
});
