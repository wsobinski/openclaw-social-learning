# Verify the Humalike Social Learning plugin actually works

Five escalating levels — each is fast, has an **expected result**, and says what
it **proves** and how to read a failure. Levels 0–1 need no OpenClaw host; 2–4
exercise the real gateway. Stop at whatever level of confidence you need.

> **Node:** the OpenClaw host CLI needs Node ≥ 22.19. If `node -v` is lower, use
> nvm: `nvm install 22.23 && nvm use 22.23`. The plugin's own build/test runs on
> Node ≥ 22. All commands below run from the plugin directory
> (`openclaw-social-learning/`).

---

## Level 0 — Static: it compiles, types, and the logic is correct (~30s)

```bash
npm install
npm run typecheck     # strict tsc, no escape hatches
npm test              # 25 node:test cases, incl. the real-entry integration test
npm run build         # emits dist/index.js (what the host loads)
```

**Expect:** typecheck exits 0; `# pass 25  # fail 0`; `dist/index.js` exists.
**Proves:** transcript mapping (incl. the required `id`), config/validation, the
cache + turn-cadence refresh engine, and the full register→hook→inject path are
correct against fakes.
**If it fails:** read the failing test name — each module has its own suite
(`client` / `config` / `transcript` / `voice-card-store` / `integration`).

---

## Level 1 — Live API contract: your key + the real endpoint (~30s)

This is the single most important check — it confirms the endpoint, auth scheme,
and response shape the plugin targets are correct **for your account**.

```bash
export HUMALIKE_API_KEY="ak_...your real key..."

# 1a. No key -> must be rejected (proves the route + auth gate exist):
curl -s -o /dev/null -w "%{http_code}\n" \
  -X POST https://api.humalike.com/v1/social-learning/actions/extract \
  -H "Content-Type: application/json" \
  -d '{"transcript":{"messages":[{"id":"0","speaker":"a","text":"hi"}]}}'

# 1b. With your key -> must return 200 + a prompt_block.
# NOTE: every message needs a required "id" field, or the API returns 422.
curl -s -X POST https://api.humalike.com/v1/social-learning/actions/extract \
  -H "Authorization: Bearer ${HUMALIKE_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{"transcript":{"messages":[
        {"id":"0","speaker":"ada","text":"yo wassup"},
        {"id":"1","speaker":"jay","text":"lol nothin, just vibing fr"},
        {"id":"2","speaker":"ada","text":"same lmao"},
        {"id":"3","speaker":"jay","text":"we should link up later"}
      ]},"source":"verify:manual"}' | head -c 800; echo
```

**Expect:** 1a prints `401` (or `403`). 1b prints JSON containing
`"prompt_block": "..."` (a voice card) and a `profile`.
**Proves:** the plugin's exact wire contract — path `/v1/social-learning/actions/extract`,
`Authorization: Bearer`, body `{transcript:{messages:[{id,speaker,text}]}}` (with
the **required `id`** per message), and a string `prompt_block` in the response.
This contract is taken from the shipped `svc-social-learning` service on the
monorepo's `main` branch (auth is `Authorization: Bearer` — there is no
`X-API-Key`).
**If 1b returns 422:** a message is missing its required `id` field.
**If 1b returns 401/403 with a valid key:** the key is wrong/expired, or your
account lacks access — re-issue it.
**If 1b returns 200 but no `prompt_block`:** the response shape changed; the
plugin logs `extract response had no prompt_block` and keeps the previous card.

---

## Level 2 — Real host load: the gateway accepts and activates it (~1m)

```bash
npm run build
openclaw plugins install .                 # installs dist/ into ~/.openclaw/extensions
openclaw plugins enable social-learning
openclaw plugins inspect social-learning --runtime --json
```

**Expect** in the inspect JSON: `"status": "loaded"`, `"activated": true`,
`"shape": "hook-only"`, `"hookCount": 2`, and a parsed `configSchema`.
**Proves:** the manifest + `package.json` `openclaw` block are valid, the host
loads `dist/index.js`, runs `register(api)`, and the `before_prompt_build` +
`gateway_stop` hooks register.
**If `hookCount` is 0 or status isn't `loaded`:** check the gateway log for a
`social-learning disabled: …` line (usually a missing key — go to Level 3), and
confirm you ran `npm run build` (the host loads `dist/index.js`, not the `.ts`).

---

## Level 3 — Fail-safe: bad config disables, never crashes (~20s)

```bash
unset HUMALIKE_API_KEY                      # and ensure no apiKey in plugin config
openclaw gateway restart
openclaw gateway logs | grep -i social-learning | tail -5
```

**Expect:** a log line `social-learning disabled: no Humalike API key …`, and the
gateway otherwise starts normally (other plugins unaffected).
**Proves:** a misconfigured plugin disables itself loudly instead of taking the
gateway down — the key safety property.
**Then re-add the key** (env or `plugins.entries.social-learning.config.apiKey`)
and `openclaw gateway restart` before Level 4.

---

## Level 4 — End-to-end behaviour in a live conversation (~5–10m)

Turn on request logging so you can watch the loop, then actually talk to the agent
in a channel.

```jsonc
// plugins.entries.social-learning.config
{ "apiKey": "ak_...", "logRequests": true, "minMessages": 4, "refreshEveryTurns": 5 }
```
```bash
openclaw gateway restart
openclaw gateway logs -f | grep -i social-learning   # watch in one terminal
```

Now, in a target channel, hold a short conversation with a distinct style (slang,
short messages, emoji — at least `minMessages`, default 4).

**Expect, in order:**
1. After ~4 messages: `social-learning: extracting voice card (thread=…, messages=N)`
   then `voice card updated (thread=…)` — the background extraction fired.
2. The **next** agent reply starts matching the channel's tone/length/slang
   instead of sounding like a generic assistant. (Turn 1 won't change — the card
   lands on the following turn by design; the turn never waits on the network.)
3. Every ~5 turns: another `extracting…` / `voice card updated` pair.

**Proves:** the whole product loop in production — observe → extract → cache →
inject — and that latency is unaffected (replies don't stall on the API).
**How to confirm the inject specifically:** the plugin adds the card via
`appendContext` (user-turn). If you want to *see* the injected text, set
`logRequests: true` and check the `voice card updated` lines, or temporarily set
`"injectInto": "system"` and inspect the rendered system prompt via the gateway's
session/prompt debug surface.
**If replies don't change after many turns:**
- not enough signal → lower `minMessages` or add more messages;
- extraction failing → look for `extract failed (…); keeping previous card: <reason>`
  in the logs (the plugin backs off `2s,4s,8s…` and keeps the last card);
- `401/403` in the reason → bad/expired key (re-check Level 1).

---

## One-glance pass criteria

| Level | Pass signal |
|---|---|
| 0 Static | `# pass 26 # fail 0`, `dist/index.js` built |
| 1 Live API | no-key → `401`; with-key → JSON with `prompt_block` |
| 2 Host load | `status: loaded, activated: true, hookCount: 2` |
| 3 Fail-safe | `social-learning disabled: no Humalike API key`, gateway healthy |
| 4 E2E | `extracting…`/`voice card updated` logs, then replies match the room |

Levels 0–2 are the "it's wired correctly" bar. Level 4 is the "it actually makes
the agent human-like" bar.

## Clean up (optional)

```bash
openclaw plugins disable social-learning
openclaw plugins uninstall social-learning --force
```
