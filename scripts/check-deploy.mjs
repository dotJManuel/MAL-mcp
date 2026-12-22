// Checks a running server from the outside, without signing in or changing
// anything. Usage: npm run check:deploy -- https://example.com
const base = new URL(process.argv[2] ?? 'http://localhost:8788').origin;
let failures = 0;

async function check(name, run) {
  try {
    const problem = await run();
    if (problem) throw new Error(problem);
    console.log(`ok    ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${name}: ${error.message}`);
  }
}
const get = (path, init) =>
  fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(10_000), ...init });
const expect = (actual, wanted) =>
  actual === wanted ? undefined : `expected ${wanted}, got ${actual}`;

await check('is running with a valid configuration', async () =>
  expect((await get('/health')).status, 200),
);
await check('/mcp asks to sign in and says where', async () => {
  const response = await get('/mcp', { method: 'POST' });
  const challenge = response.headers.get('www-authenticate') ?? '';
  return (
    expect(response.status, 401) ??
    (challenge.includes(`${base}/.well-known/`) ? undefined : `challenge: ${challenge}`)
  );
});
await check('announces its own address', async () => {
  const resource = await (await get('/.well-known/oauth-protected-resource/mcp')).json();
  const issuer = await (await get('/.well-known/oauth-authorization-server')).json();
  return expect(resource.resource, `${base}/mcp`) ?? expect(issuer.issuer, base);
});
await check('/mcp refuses other websites', async () =>
  expect(
    (await get('/mcp', { method: 'POST', headers: { origin: 'https://evil.example' } })).status,
    403,
  ),
);
if (base.startsWith('https:')) {
  await check('unencrypted requests are not served', async () => {
    const plain = `http:${base.slice('https:'.length)}`;
    const page = await fetch(plain, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    // The host redirects before the server can refuse. Either way, no answer.
    const call = await fetch(`${plain}/mcp`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    return (
      expect(page.headers.get('location'), `${base}/`) ??
      ([308, 403].includes(call.status) ? undefined : `/mcp answered ${call.status}`)
    );
  });
}
await check('sign-in returns to this server', async () => {
  const login = await get('/login', { method: 'POST', headers: { origin: base } });
  const target = new URL(login.headers.get('location') ?? 'missing:');
  return (
    expect(target.origin, 'https://myanimelist.net') ??
    expect(target.searchParams.get('redirect_uri'), `${base}/callback`)
  );
});
await check('only the scheduler can run the clean-up', async () =>
  expect((await get('/internal/cleanup')).status, 401),
);
await check('the privacy policy has a contact', async () =>
  (await (await get('/privacy')).text()).includes('mailto:') ? undefined : 'no contact address',
);

process.exitCode = failures === 0 ? 0 : 1;
