import { describe, expect, it } from 'vitest';

import { createLogger } from '../../src/infra/logger.js';

describe('logger', () => {
  it('writes one JSON line and masks credentials by key and by value', () => {
    const lines: string[] = [];
    const logger = createLogger((_level, line) => lines.push(line));
    logger.error('boom', {
      operation: 'GetMedia',
      accessToken: 'abc123',
      nested: [{ Authorization: 'x-secret' }],
      message: 'failed with Bearer abc123 and eyJhbGci.eyJzdWIi.c2ln',
    });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toEqual({
      level: 'error',
      event: 'boom',
      operation: 'GetMedia',
      accessToken: '[redacted]',
      nested: [{ Authorization: '[redacted]' }],
      message: 'failed with [redacted] and [redacted]',
    });
  });
});
