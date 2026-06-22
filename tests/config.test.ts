import { test } from "node:test";
import assert from "node:assert/strict";

import { resolveConfig, ConfigError, DEFAULTS, API_KEY_ENV_VAR } from "../src/config.js";

test("applies defaults and takes the API key from config", () => {
  const config = resolveConfig({ apiKey: "ak_live" });
  assert.equal(config.apiKey, "ak_live");
  assert.equal(config.serviceUrl, DEFAULTS.serviceUrl);
  assert.equal(config.refreshEveryTurns, DEFAULTS.refreshEveryTurns);
  assert.equal(config.injectInto, "user");
});

test("falls back to the environment variable for the API key", () => {
  const config = resolveConfig({}, { [API_KEY_ENV_VAR]: "ak_env" });
  assert.equal(config.apiKey, "ak_env");
});

test("throws ConfigError when no API key is available", () => {
  assert.throws(() => resolveConfig({}, {}), ConfigError);
});

test("normalizes the service URL and rejects non-http URLs", () => {
  assert.equal(
    resolveConfig({ apiKey: "ak", serviceUrl: "https://example.com/" }).serviceUrl,
    "https://example.com",
  );
  assert.throws(() => resolveConfig({ apiKey: "ak", serviceUrl: "ftp://x" }), ConfigError);
});

test("clamps maxMessages to be at least minMessages", () => {
  const config = resolveConfig({ apiKey: "ak", minMessages: 10, maxMessages: 2 });
  assert.equal(config.minMessages, 10);
  assert.equal(config.maxMessages, 10);
});

test("ignores out-of-range numeric overrides and keeps defaults", () => {
  const config = resolveConfig({ apiKey: "ak", refreshEveryTurns: 0, requestTimeoutMs: -5 });
  assert.equal(config.refreshEveryTurns, DEFAULTS.refreshEveryTurns);
  assert.equal(config.requestTimeoutMs, DEFAULTS.requestTimeoutMs);
});

test("accepts the system injection target", () => {
  assert.equal(resolveConfig({ apiKey: "ak", injectInto: "system" }).injectInto, "system");
  assert.equal(resolveConfig({ apiKey: "ak", injectInto: "nonsense" }).injectInto, "user");
});
