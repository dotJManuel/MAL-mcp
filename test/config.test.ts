import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from '../src/config.js';

const valid = {
  PUBLIC_URL: 'https://tracker.example.com',
  ALLOWED_ORIGINS: ' App.example.com, other.example ,,',
  SERVER_VERSION: '1.2.3',
  MAL_CLIENT_ID: '0123456789abcdef0123456789abcdef',
  MAL_CLIENT_SECRET: 'a'.repeat(64),
  CRON_SECRET: 'long-enough-secret',
  CONTACT_EMAIL: 'hello@example.com',
  ALLOWED_USERS: '7, 12',
  DATABASE_URL: 'postgresql://user:pass@db.example.com/main',
};

describe('loadConfig', () => {
  it('derives every address from the public URL', () => {
    expect(loadConfig(valid)).toEqual({
      publicUrl: 'https://tracker.example.com',
      mcpUrl: 'https://tracker.example.com/mcp',
      allowedHosts: ['tracker.example.com'],
      allowedOrigins: ['app.example.com', 'other.example'],
      serverVersion: '1.2.3',
      cronSecret: 'long-enough-secret',
      contactEmail: 'hello@example.com',
      allowedUsers: new Set(['7', '12']),
      malApp: {
        clientId: '0123456789abcdef0123456789abcdef',
        clientSecret: 'a'.repeat(64),
        redirectUri: 'https://tracker.example.com/callback',
      },
      databaseUrl: 'postgresql://user:pass@db.example.com/main',
    });
  });

  it('allows plain HTTP only on this computer', () => {
    expect(loadConfig({ ...valid, PUBLIC_URL: 'http://localhost:8787' }).publicUrl).toBe(
      'http://localhost:8787',
    );
    expect(() => loadConfig({ ...valid, PUBLIC_URL: 'http://example.com' })).toThrow(ConfigError);
  });

  it.each([
    ['PUBLIC_URL', 'https://example.com/path'],
    ['PUBLIC_URL', 'https://user:pass@example.com'],
    ['PUBLIC_URL', 'nope'],
    ['SERVER_VERSION', 'latest'],
    ['MAL_CLIENT_ID', ''],
    ['MAL_CLIENT_ID', 'my-client-id'],
    ['MAL_CLIENT_SECRET', ''],
    ['MAL_CLIENT_SECRET', 'too-short'],
    ['CRON_SECRET', undefined],
    ['CRON_SECRET', 'short'],
    ['ALLOWED_USERS', undefined],
    ['ALLOWED_USERS', ''],
    ['ALLOWED_USERS', '7,'],
    ['ALLOWED_USERS', 'alice'],
    ['CONTACT_EMAIL', undefined],
    ['CONTACT_EMAIL', 'not-an-email'],
    ['DATABASE_URL', undefined],
    ['DATABASE_URL', 'https://db.example.com/main'],
  ])('fails closed on %s=%j', (key, value) => {
    expect(() => loadConfig({ ...valid, [key]: value })).toThrow(ConfigError);
  });

  it('is open to everyone only when told so', () => {
    expect(loadConfig({ ...valid, ALLOWED_USERS: 'everyone' }).allowedUsers).toBeUndefined();
  });

  it('rejects missing variables', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });
});
