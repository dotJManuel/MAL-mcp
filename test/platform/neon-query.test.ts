import { afterEach, describe, expect, it, vi } from 'vitest';

import { createNeonQuery } from '../../src/platform/postgres-store.js';

const query = () => createNeonQuery('postgresql://user:hidden-password@db.example.com/main');
const rows = {
  fields: [{ name: 'n', dataTypeID: 25 }],
  rows: [['1']],
  command: 'SELECT',
  rowCount: 1,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('query over HTTP', () => {
  it('tries again when the answer is lost', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(Response.json(rows));
    expect(await query()('select 1', [])).toEqual([{ n: '1' }]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('never repeats what must run only once', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    await expect(query()('update', [], { repeatable: false })).rejects.toThrow('fetch failed');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not insist when Postgres refuses, nor reveals the password', async () => {
    const refusal = { message: 'syntax error', code: '42601' };
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(Response.json(refusal, { status: 400 })));
    const error: unknown = await query()('selec 1', []).catch((reason: unknown) => reason);
    expect(String(error)).toContain('syntax error');
    expect(String(error)).not.toContain('hidden-password');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
