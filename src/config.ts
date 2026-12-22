import * as z from 'zod/v4';

import type { RedisCredentials } from './platform/redis-store.js';
import { MCP_PATH } from './routes.js';

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

const hostnameList = z.string().transform((value) =>
  value
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0),
);

/** Only an origin, over HTTPS unless it is this computer. */
const publicOrigin = z.url().transform((value, ctx) => {
  const url = new URL(value);
  const secure =
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && LOOPBACK_HOSTS.includes(url.hostname));
  if (!secure || url.href !== `${url.origin}/`) {
    ctx.addIssue({ code: 'custom', message: 'must be an https origin without a path' });
    return z.NEVER;
  }
  return url;
});

const ConfigSchema = z.object({
  PUBLIC_URL: publicOrigin,
  ALLOWED_ORIGINS: hostnameList.default([]),
  SERVER_VERSION: z.string().regex(/^\d+\.\d+\.\d+(?:-[\w.]+)?$/, 'SERVER_VERSION must be semver'),
  MAL_CLIENT_ID: z.string().regex(/^[0-9a-f]{32}$/, 'MAL_CLIENT_ID must be 32 hex digits'),
  // The names Vercel gives them when an Upstash database is connected.
  KV_REST_API_URL: z.url({ protocol: /^https$/ }).optional(),
  KV_REST_API_TOKEN: z.string().min(1).optional(),
});

export interface Config {
  /** Origin the world reaches this server at. */
  readonly publicUrl: string;
  readonly mcpUrl: string;
  /** Hostnames accepted in the Host header (DNS-rebinding protection). */
  readonly allowedHosts: readonly string[];
  /** Browser origin hostnames accepted on /mcp. Requests without Origin always pass. */
  readonly allowedOrigins: readonly string[];
  readonly serverVersion: string;
  /** Identifies this server to MyAnimeList. */
  readonly malClientId: string;
  /** Absent only in local development, which then keeps data in memory. */
  readonly redis: RedisCredentials | undefined;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/**
 * Parses and validates the environment. Fails closed: a misconfigured
 * deployment refuses traffic instead of running with permissive defaults.
 */
export function loadConfig(env: Record<string, unknown>): Config {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(`Invalid configuration: ${z.prettifyError(parsed.error)}`);
  }
  const { PUBLIC_URL: publicUrl, ...data } = parsed.data;
  const { KV_REST_API_URL: url, KV_REST_API_TOKEN: token } = data;
  const redis = url !== undefined && token !== undefined ? { url, token } : undefined;
  if (publicUrl.protocol === 'https:' && !redis) {
    throw new ConfigError(
      'Invalid configuration: a public server needs KV_REST_API_URL and KV_REST_API_TOKEN',
    );
  }
  return {
    publicUrl: publicUrl.origin,
    mcpUrl: publicUrl.origin + MCP_PATH,
    allowedHosts: [publicUrl.hostname],
    allowedOrigins: data.ALLOWED_ORIGINS,
    serverVersion: data.SERVER_VERSION,
    malClientId: data.MAL_CLIENT_ID,
    redis,
  };
}
