import { describe, expect, it } from 'vitest';

import { insecureRequestResponse } from '../../src/infra/https.js';

const PUBLIC = 'https://mcp.example.com';
const answer = (url: string, init?: RequestInit, publicUrl = PUBLIC) =>
  insecureRequestResponse(new Request(url, init), publicUrl);

describe('unencrypted requests', () => {
  it('lets https through, and http when the server is local', () => {
    expect(answer('https://mcp.example.com/mcp', { method: 'POST' })).toBeUndefined();
    expect(answer('http://localhost:8787/', {}, 'http://localhost:8787')).toBeUndefined();
  });

  it('sends browsers to the same page over https', () => {
    const response = answer('http://mcp.example.com/account?lang=es');
    expect(response?.status).toBe(308);
    expect(response?.headers.get('location')).toBe('https://mcp.example.com/account?lang=es');
  });

  it('never redirects outside this server', () => {
    const location = answer('http://mcp.example.com//evil.example/x')?.headers.get('location');
    expect(new URL(location ?? '').origin).toBe(PUBLIC);
  });

  it.each([
    ['data', { method: 'POST', body: '{}' }],
    ['credentials', { headers: { authorization: 'Bearer secret' } }],
  ])('refuses the ones with %s', (_name, init) => {
    expect(answer('http://mcp.example.com/mcp', init)?.status).toBe(403);
  });
});
