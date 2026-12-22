import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from '../src/config.js';

const valid = {
  PUBLIC_URL: 'https://tracker.example.com',
  ALLOWED_ORIGINS: ' App.example.com, other.example ,,',
  SERVER_VERSION: '1.2.3',
  MAL_CLIENT_ID: '0123456789abcdef0123456789abcdef',
  KV_REST_API_URL: 'https://redis.example.com',
  KV_REST_API_TOKEN: 'redis-token',
};

describe('loadConfig', () => {
  it('derives every address from the public URL', () => {
    expect(loadConfig(valid)).toEqual({
      publicUrl: 'https://tracker.example.com',
      mcpUrl: 'https://tracker.example.com/mcp',
      allowedHosts: ['tracker.example.com'],
      allowedOrigins: ['app.example.com', 'other.example'],
      serverVersion: '1.2.3',
      malClientId: '0123456789abcdef0123456789abcdef',
      redis: { url: 'https://redis.example.com', token: 'redis-token' },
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
    ['KV_REST_API_URL', undefined],
    ['KV_REST_API_URL', 'http://redis.example.com'],
    ['KV_REST_API_TOKEN', undefined],
  ])('fails closed on %s=%j', (key, value) => {
    expect(() => loadConfig({ ...valid, [key]: value })).toThrow(ConfigError);
  });

  it('rejects missing variables', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
  });
});
