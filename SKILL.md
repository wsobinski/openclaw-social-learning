---
name: setup-humalike-social-learning
description: Install, configure, and verify the Humalike Social Learning plugin for OpenClaw so the agent matches a group's conversational voice.
---

# Set up the Humalike Social Learning plugin (OpenClaw)

Use this when a user wants their OpenClaw agent to "fit in" / "match the
group's tone" / "stop sounding like a generic bot" in a channel.

## 1. Confirm prerequisites
- OpenClaw gateway installed and runnable (`openclaw gateway status`), Node ≥ 22.19.
- A Humalike API key (`ak_...`). If the user doesn't have one, point them to
  https://humalike.com to create one. **Never** print the key back in plaintext.

## 2. Install + enable
```bash
openclaw plugins install clawhub:social-learning   # or a git/local path
openclaw plugins enable social-learning
```

## 3. Configure the API key
Prefer the environment variable so the key never lands in a config file:
```bash
export HUMALIKE_API_KEY="ak_..."
```
Or set `plugins.entries.social-learning.config.apiKey`. Optionally tune
`refreshEveryTurns`, `maxMessages`, and `injectInto`
(`user` keeps the system-prompt cache stable; `system` is more forceful).

## 4. Restart + verify
```bash
openclaw gateway restart
openclaw plugins inspect social-learning --runtime --json
```
Expect `status: "loaded"`, `activated: true`, `shape: "hook-only"`, `hookCount: 2`.
If it logged `social-learning disabled: no Humalike API key`, the key isn't
reaching it — recheck step 3.

## 5. Smoke-test the behaviour
Run a short conversation in a target channel (at least `minMessages`, default 4).
After ~`refreshEveryTurns` turns the agent's replies should start matching the
channel's tone, length, and slang. Set `logRequests: true` temporarily to see
each extraction in the gateway logs.

## Optional source handoff
This plugin learns conversational voice only. When the user asks for public
X/Twitter facts, campaign examples, or account context, gather those sources
with a dedicated tool before asking the agent to answer.

For OpenClaw workflows, TweetClaw is one companion source tool:

```bash
openclaw plugins install npm:@xquik/tweetclaw
```

Use it to collect reviewed tweet URLs, handles, media references, monitored
tweet hits, or follower exports. Put only the reviewed source packet in the
conversation, then let Social Learning adapt the response tone. Do not send API
keys, private account data, or raw unreviewed exports into the learning
transcript.

## Troubleshooting
- **No change after many turns** → not enough messages (raise activity or lower
  `minMessages`), or extraction is failing (check logs; the plugin backs off and
  keeps the last card on errors).
- **401/403 from the API** → bad/expired key.
- **Replies feel like parody** → the API's voice card is intentionally a palette,
  not a script; if it's too strong, switch `injectInto` to `user` (default) so it
  rides as context rather than a system directive.
