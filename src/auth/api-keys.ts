import * as z from 'zod/v4';

import type { KeyValue } from '../platform/store.js';
import { CredentialStore } from './credentials.js';
import { sessionSchema, type Session } from './session.js';

export const MAX_API_KEYS = 10;

const apiKeyMetadataSchema = z.object({
  name: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  /** Finds the key's MyAnimeList tokens in the vault, but does not open them. */
  connectionId: z.string(),
});
export type ApiKeyMetadata = z.output<typeof apiKeyMetadataSchema>;

export type ApiKeyStore = CredentialStore<Session, ApiKeyMetadata>;

/**
 * For MCP clients that cannot open a browser to sign in. Each key has its own
 * MyAnimeList sign-in, so renewing or ending one never affects another.
 */
export function createApiKeyStore(records: KeyValue): ApiKeyStore {
  return new CredentialStore(records, 'atmcp', sessionSchema, apiKeyMetadataSchema);
}
