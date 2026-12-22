import { afterEach, describe, expect, it, vi } from 'vitest';

import { createConfirmations } from '../../src/tools/confirmation.js';

describe('confirmations', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const mine = createConfirmations('token-of-alice');

  it('accepts a code only for the change it was issued for', () => {
    const code = mine.issue('delete 1');
    expect(mine.accepts(code, 'delete 1')).toBe(true);
    expect(mine.accepts(code, 'delete 2')).toBe(false);
  });

  it('rejects codes of other users, altered or made up', () => {
    const code = mine.issue('delete 1');
    expect(createConfirmations('token-of-bob').accepts(code, 'delete 1')).toBe(false);
    const [expiresAt = '', signature = ''] = code.split('-');
    const extended = `${(Number(expiresAt) + 1).toString()}-${signature}`;
    for (const wrong of [extended, `${expiresAt}-${'0'.repeat(32)}`, `${code}0`, 'yes', '']) {
      expect(mine.accepts(wrong, 'delete 1')).toBe(false);
    }
  });

  it('expires after ten minutes', () => {
    vi.useFakeTimers();
    const code = mine.issue('delete 1');
    vi.advanceTimersByTime(9 * 60_000);
    expect(mine.accepts(code, 'delete 1')).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(mine.accepts(code, 'delete 1')).toBe(false);
  });
});
