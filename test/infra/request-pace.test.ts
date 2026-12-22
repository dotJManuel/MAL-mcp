import { describe, expect, it } from 'vitest';

import { RequestPace } from '../../src/infra/request-pace.js';

const T0 = 1_000_000;

describe('RequestPace', () => {
  it('lets a short burst out, then one request per second, then refuses', () => {
    const pace = new RequestPace();
    const permits = Array.from({ length: 11 }, (_, i) => pace.acquire(T0, `user-${i.toString()}`));
    expect(permits.map((permit) => (permit.ok ? permit.delayMs : 'refused'))).toEqual([
      0,
      0,
      0,
      0,
      0,
      1000,
      2000,
      3000,
      4000,
      5000,
      'refused',
    ]);
    expect(permits[10]).toEqual({ ok: false, retryAfterSeconds: 6 });
  });

  it('never exceeds the pace over a minute, whatever the demand', () => {
    const pace = new RequestPace();
    const sentAt: number[] = [];
    for (let now = T0; now < T0 + 60_000; now += 100) {
      const permit = pace.acquire(now, `user-${now.toString()}`);
      if (permit.ok) sentAt.push(now + permit.delayMs);
    }
    // 5 at once, then one per second.
    expect(sentAt.filter((at) => at < T0 + 60_000)).toHaveLength(64);
  });

  it('leaves room for the rest when one user asks a lot', () => {
    const pace = new RequestPace();
    let granted = 0;
    while (pace.acquire(T0, 'busy').ok) granted += 1;
    expect(granted).toBe(7);
    expect(pace.acquire(T0, 'other').ok).toBe(true);
    expect(pace.acquire(T0 + 2000, 'busy').ok).toBe(true);
  });

  it('does not charge for a refused request', () => {
    const pace = new RequestPace();
    while (pace.acquire(T0, 'busy').ok);
    const before = pace.serialize();
    expect(pace.acquire(T0, 'busy').ok).toBe(false);
    expect(pace.serialize()).toBe(before);
  });

  it('stops everyone during a block, and a shorter one does not end it', () => {
    const pace = new RequestPace();
    pace.block(T0, 60);
    pace.block(T0, 5);
    expect(pace.acquire(T0 + 15_000, 'user')).toEqual({ ok: false, retryAfterSeconds: 45 });
    expect(pace.acquire(T0 + 60_000, 'user').ok).toBe(true);
  });

  it('continues from what was saved, forgetting users who are done', () => {
    const pace = new RequestPace();
    for (let i = 0; i < 5; i += 1) pace.acquire(T0, `user-${i.toString()}`);
    const restored = RequestPace.parse(pace.serialize());
    expect(restored.acquire(T0, 'other')).toEqual({ ok: true, delayMs: 1000 });
    restored.acquire(T0 + 60_000, 'late');
    expect(restored.serialize()).not.toContain('user-');
    expect(RequestPace.parse('{"other":1}').serialize()).toBe(new RequestPace().serialize());
  });
});
