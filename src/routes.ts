/** Public HTTP paths served. */
export const HOME_PATH = '/';
export const PRIVACY_PATH = '/privacy';
/** Where users manage their connections, API keys and data. */
export const ACCOUNT_PATH = '/account';
export const LOGIN_PATH = '/login';
export const MCP_PATH = '/mcp';
export const HEALTH_PATH = '/health';
/** This server's consent page, where MCP clients send the user. */
export const AUTHORIZE_PATH = '/authorize';
/** Where MyAnimeList sends the user back. Registered in its settings. */
export const CALLBACK_PATH = '/callback';
export const TOKEN_PATH = '/oauth/token';
export const REGISTER_PATH = '/oauth/register';
export const RESOURCE_METADATA_PREFIX = '/.well-known/oauth-protected-resource';
/** Daily clean-up, called by the scheduler alone. */
export const CLEANUP_PATH = '/internal/cleanup';
