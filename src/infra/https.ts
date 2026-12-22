/**
 * Answers a request that arrived unencrypted at a server published over https,
 * or returns undefined to let it through. Browsers are sent to the https
 * address. A request with data or credentials is refused rather than
 * redirected, so a client set up with http fails at once instead of exposing
 * its key on every call.
 */
export function insecureRequestResponse(request: Request, publicUrl: string): Response | undefined {
  const url = new URL(request.url);
  if (url.protocol === 'https:' || !publicUrl.startsWith('https:')) return undefined;

  const isPlainRead =
    (request.method === 'GET' || request.method === 'HEAD') &&
    !request.headers.has('authorization');
  if (isPlainRead) {
    return new Response(null, {
      status: 308,
      headers: { Location: publicUrl + url.pathname + url.search, 'Cache-Control': 'no-store' },
    });
  }
  return Response.json(
    { error: 'https_required', error_description: `Use ${publicUrl} instead.` },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}
