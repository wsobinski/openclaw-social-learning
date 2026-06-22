# Changelog

## 0.1.2

- **Fix:** include the required `id` field on each transcript message. The
  shipped Social Learning contract (`svc-social-learning` on `humalike-v1` main)
  requires `{ id, speaker, text }`; sending `{ speaker, text }` was rejected with
  a 422.
- **Parity:** align behaviour with the Hermes plugin — refresh purely on the turn
  cadence and skip-and-retry on failure. Removed the exponential backoff and the
  `cacheTtlSeconds` TTL refresh (neither exists in Hermes; they were not forced by
  OpenClaw). Per-thread caching, non-blocking background refresh, and in-flight
  dedupe remain — those are forced by OpenClaw's multi-thread, hot-path setup.
- Added `activation.onStartup: true` to the manifest so the hook plugin loads at
  gateway startup; added `compat.minGatewayVersion` + `build` metadata.

## 0.1.0

- Initial release: observe the conversation via the `before_prompt_build` hook,
  extract a voice card from the Humalike Social Learning API
  (`POST /v1/social-learning/actions/extract`, `Authorization: Bearer`), cache it
  per thread, and inject it into the agent's turn. OpenClaw counterpart of the
  Hermes Social Learning plugin.
