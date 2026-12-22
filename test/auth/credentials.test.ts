import { describe, expect, it } from 'vitest';
import * as z from 'zod/v4';

import { CredentialStore } from '../../src/auth/credentials.js';
import { createKeyValue, createMemoryStore } from '../../src/platform/store.js';

const records = createKeyValue(createMemoryStore(), 'account');
const store = new CredentialStore(
  records,
  'test',
  z.object({ value: z.string() }),
  z.object({ label: z.string() }),
);
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;
const issue = (userId: string, value: string) =>
  store.issue({ userId, data: { value }, metadata: { label: value }, expiresAt: inAnHour() });

describe('CredentialStore', () => {
  it('opens only the exact secret', async () => {
    const { id, secret } = await issue('7', 'private');
    expect(await store.open(secret)).toMatchObject({ id, userId: '7', data: { value: 'private' } });

    const flipped = secret.slice(0, -1) + (secret.endsWith('0') ? '1' : '0');
    for (const wrong of [flipped, secret.replace('_7_', '_8_'), `${secret}0`, 'test_7', '']) {
      expect(await store.open(wrong)).toBeNull();
    }
  });

  it('stores neither the data nor the key', async () => {
    const { id, secret } = await issue('7', 'private-value');
    const stored = await records.get(`test:7:${id}`);
    expect(stored).toBeTruthy();
    expect(stored).not.toContain('private-value');
    expect(stored).not.toContain(secret.split('_')[3]);
  });

  it('rejects a record that was moved to another user or had its expiry changed', async () => {
    const { id, secret } = await issue('7', 'private');
    const name = `test:7:${id}`;
    const record = (await records.get(name, 'json')) as { sealed: string; expiresAt: number };

    await records.put(`test:8:${id}`, JSON.stringify(record));
    expect(await store.open(secret.replace('_7_', '_8_'))).toBeNull();

    const extended = { ...record, expiresAt: record.expiresAt + 1000 };
    await records.put(name, JSON.stringify(extended));
    expect(await store.open(secret)).toBeNull();
  });

  it('rejects an expired record even if storage still has it', async () => {
    const { secret } = await store.issue({
      userId: '7',
      data: { value: 'x' },
      metadata: { label: 'x' },
      expiresAt: Math.floor(Date.now() / 1000) - 1,
    });
    expect(await store.open(secret)).toBeNull();
  });

  it('lists and revokes within one user', async () => {
    const mine = await issue('70', 'mine');
    const other = await issue('701', 'other');
    expect(await store.list('70')).toEqual([{ id: mine.id, metadata: { label: 'mine' } }]);

    await store.revoke('70', other.id);
    expect(await store.open(other.secret)).not.toBeNull();
    await store.revoke('70', mine.id);
    expect(await store.open(mine.secret)).toBeNull();
  });
});
