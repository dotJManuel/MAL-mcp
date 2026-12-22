import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const health = 'https://tracker.example.com/health';

async function answer(): Promise<Response> {
  const { default: entry } = await import('../src/vercel.js');
  return entry.fetch(new Request(health, { headers: { host: 'tracker.example.com' } }));
}

describe('Vercel entry point', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('MAL_CLIENT_ID', '0'.repeat(32));
    vi.stubEnv('MAL_CLIENT_SECRET', '0'.repeat(64));
    vi.stubEnv('CONTACT_EMAIL', 'hello@example.com');
    vi.stubEnv('ALLOWED_USERS', '7');
    vi.stubEnv('CRON_SECRET', '0'.repeat(16));
    vi.stubEnv('DATABASE_URL', 'postgresql://user:pass@db.example.com/main');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('serves with a valid configuration', async () => {
    vi.stubEnv('PUBLIC_URL', 'https://tracker.example.com');
    expect((await answer()).status).toBe(200);
  });

  it('refuses everything with an invalid one, without saying why to the caller', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('PUBLIC_URL', 'https://tracker.example.com/path');
    const response = await answer();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'server_misconfigured' });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('config_error'));
  });
});
