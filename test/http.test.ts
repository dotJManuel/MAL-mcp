import { describe, expect, it } from 'vitest';

import { BASE, appFetch } from './helpers.js';

function call(path: string, init?: RequestInit): Promise<Response> {
  return appFetch(`${BASE}${path}`, init);
}

describe('HTTP routing and protections', () => {
  it('GET /health reports status and version', async () => {
    const res = await call('/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ status: 'ok', version: '0.1.0' });
  });

  it('rejects non-GET methods on /health', async () => {
    const res = await call('/health', { method: 'POST' });
    expect(res.status).toBe(405);
  });

  it('returns 404 for unknown paths', async () => {
    const res = await call('/nope');
    expect(res.status).toBe(404);
  });

  it('rejects a Host header outside the allowlist (DNS rebinding)', async () => {
    const res = await appFetch(`${BASE}/health`, { headers: { host: 'evil.example' } });
    expect(res.status).toBe(403);
  });

  it('rejects a browser Origin outside the allowlist on /mcp', async () => {
    const res = await call('/mcp', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    expect(res.status).toBe(403);
  });

  it('runs the clean-up only for the scheduler', async () => {
    const cleanUp = (authorization?: string) =>
      call('/internal/cleanup', { headers: authorization ? { authorization } : {} });
    expect((await cleanUp()).status).toBe(401);
    expect((await cleanUp('Bearer wrong')).status).toBe(401);
    const allowed = await cleanUp('Bearer test-cron-secret');
    expect(await allowed.json()).toEqual({ done: true });
  });

  it('slows down one address without affecting the rest', async () => {
    const visit = (ip: string) => call('/callback', { headers: { 'x-real-ip': ip } });
    for (let i = 0; i < 60; i += 1) expect((await visit('203.0.113.1')).status).toBe(400);
    const refused = await visit('203.0.113.1');
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('60');
    expect((await visit('203.0.113.2')).status).toBe(400);
  });
});
