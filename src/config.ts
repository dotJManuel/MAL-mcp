import * as z from 'zod/v4';

import type { RedisCredentials } from './platform/redis-store.js';
import { CALLBACK_PATH, MCP_PATH } from './routes.js';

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
  CONTACT_EMAIL: z.union([z.literal(''), z.email()]).default(''),
  MAL_CLIENT_ID: z.string().regex(/^[0-9a-f]{32}$/, 'MAL_CLIENT_ID must be 32 hex digits'),
  MAL_CLIENT_SECRET: z.string().regex(/^[0-9a-z]{64}$/i, 'MAL_CLIENT_SECRET must be 64 characters'),
  // The names Vercel gives them when an Upstash database is connected.
  KV_REST_API_URL: z.url({ protocol: /^https$/ }).optional(),
  KV_REST_API_TOKEN: z.string().min(1).optional(),
  CRON_SECRET: z.string().min(16).optional(),
});

export interface Config {
  /** Origin the world reaches this server at. Also the OAuth issuer. */
  readonly publicUrl: string;
  /** Canonical MCP endpoint; access tokens are only valid for it. */
  readonly mcpUrl: string;
  /** Hostnames accepted in the Host header (DNS-rebinding protection). */
  readonly allowedHosts: readonly string[];
  /** Browser origin hostnames accepted on /mcp. Requests without Origin always pass. */
  readonly allowedOrigins: readonly string[];
  readonly serverVersion: string;
  /** Absent only in local development, which then keeps data in memory. */
  /** Shown in the privacy policy, to ask questions and to report abuse. */
  readonly contactEmail: string;
  readonly redis: RedisCredentials | undefined;
  /** Proves that a clean-up request comes from the scheduler. */
  readonly cronSecret: string | undefined;
  /** Identifies this server to MyAnimeList. */
  readonly malApp: {
    readonly clientId: string;
    readonly clientSecret: string;
    readonly redirectUri: string;
  };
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
  if (publicUrl.protocol === 'https:') {
    const missing = [
      data.CONTACT_EMAIL === '' && 'CONTACT_EMAIL',
      !redis && 'KV_REST_API_URL and KV_REST_API_TOKEN',
      data.CRON_SECRET === undefined && 'CRON_SECRET',
    ].filter((name) => name !== false);
    if (missing.length > 0) {
      throw new ConfigError(`Invalid configuration: a public server needs ${missing.join(', ')}`);
    }
  }
  return {
    publicUrl: publicUrl.origin,
    mcpUrl: publicUrl.origin + MCP_PATH,
    allowedHosts: [publicUrl.hostname],
    allowedOrigins: data.ALLOWED_ORIGINS,
    serverVersion: data.SERVER_VERSION,
    contactEmail: data.CONTACT_EMAIL,
    redis,
    cronSecret: data.CRON_SECRET,
    malApp: {
      clientId: data.MAL_CLIENT_ID,
      clientSecret: data.MAL_CLIENT_SECRET,
      redirectUri: publicUrl.origin + CALLBACK_PATH,
    },
  };
}
