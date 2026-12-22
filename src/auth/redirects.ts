/**
 * App callbacks accepted besides https and loopback http, the only two the MCP
 * spec allows. Any program can claim such a scheme on a computer, so each is an
 * exact address added on purpose. PKCE keeps an intercepted code useless.
 */
const APP_REDIRECT_URIS: ReadonlySet<string> = new Set([
  // Claude desktop app.
  'claude://claude.ai/mcp-auth-callback/sdk',
]);

/** True for `claude://…` and the like: a local app, whatever its host says. */
export function isAppRedirect(uri: string): boolean {
  return !/^https?:/i.test(uri);
}

/** The OAuth library checks web addresses; this narrows what it lets apps use. */
export function isAllowedRedirect(uri: string): boolean {
  return !isAppRedirect(uri) || APP_REDIRECT_URIS.has(uri);
}
