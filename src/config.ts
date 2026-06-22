/**
 * Plugin configuration: defaults, env merge, and validation.
 *
 * OpenClaw validates the raw config against the manifest's `configSchema`
 * before it reaches us, so this layer only does what the host can't: apply
 * our defaults, merge the API key from the environment, and fail loudly if no
 * key is available.
 */

export type InjectInto = "user" | "system";

/** Fully-resolved config with all defaults applied. */
export interface PluginConfig {
  apiKey: string;
  serviceUrl: string;
  refreshEveryTurns: number;
  maxMessages: number;
  minMessages: number;
  injectInto: InjectInto;
  agentSpeakerName: string;
  requestTimeoutMs: number;
  logRequests: boolean;
}

export const DEFAULTS = {
  serviceUrl: "https://api.humalike.com",
  refreshEveryTurns: 5,
  maxMessages: 100,
  minMessages: 4,
  injectInto: "user" as InjectInto,
  agentSpeakerName: "assistant",
  requestTimeoutMs: 8000,
  logRequests: false,
} as const;

/** Environment variable consulted when `config.apiKey` is not set. */
export const API_KEY_ENV_VAR = "HUMALIKE_API_KEY";

export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function int(value: unknown, fallback: number, { min }: { min: number }): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const rounded = Math.trunc(value);
  return rounded < min ? fallback : rounded;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function injectInto(value: unknown): InjectInto {
  return value === "system" ? "system" : DEFAULTS.injectInto;
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Resolve raw plugin config (and the process environment) into a validated
 * {@link PluginConfig}. Throws {@link ConfigError} when no API key can be found.
 */
export function resolveConfig(
  raw: unknown,
  env: Record<string, string | undefined> = {},
): PluginConfig {
  const c = asRecord(raw);

  const apiKey = str(c["apiKey"]) ?? str(env[API_KEY_ENV_VAR]);
  if (apiKey === undefined) {
    throw new ConfigError(
      `no Humalike API key: set plugins.entries.social-learning.config.apiKey or the ${API_KEY_ENV_VAR} environment variable`,
    );
  }

  const serviceUrl = trimTrailingSlash(str(c["serviceUrl"]) ?? DEFAULTS.serviceUrl);
  if (!/^https?:\/\//.test(serviceUrl)) {
    throw new ConfigError(`serviceUrl must be an http(s) URL, got: ${serviceUrl}`);
  }

  const minMessages = int(c["minMessages"], DEFAULTS.minMessages, { min: 1 });
  const maxMessages = Math.max(
    minMessages,
    int(c["maxMessages"], DEFAULTS.maxMessages, { min: 1 }),
  );

  return {
    apiKey,
    serviceUrl,
    refreshEveryTurns: int(c["refreshEveryTurns"], DEFAULTS.refreshEveryTurns, { min: 1 }),
    maxMessages,
    minMessages,
    injectInto: injectInto(c["injectInto"]),
    agentSpeakerName: str(c["agentSpeakerName"]) ?? DEFAULTS.agentSpeakerName,
    requestTimeoutMs: int(c["requestTimeoutMs"], DEFAULTS.requestTimeoutMs, { min: 1 }),
    logRequests: bool(c["logRequests"], DEFAULTS.logRequests),
  };
}
