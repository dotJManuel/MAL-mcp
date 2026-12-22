import * as z from 'zod/v4';

import type { KeyValue } from '../platform/store.js';
import { CredentialStore } from './credentials.js';
import { sessionSchema } from './session.js';

export const MAX_API_KEYS = 10;

/** Encrypted, so nobody can widen a key by editing what is stored. */
const apiKeyDataSchema = sessionSchema.extend({ allowChanges: z.boolean() });

const apiKeyMetadataSchema = z.object({
  name: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  /** Only for display: the encrypted value decides. */
  allowChanges: z.boolean(),
  /** Finds the key's MyAnimeList tokens in the vault, but does not open them. */
  connectionId: z.string(),
});
export type ApiKeyMetadata = z.output<typeof apiKeyMetadataSchema>;

export type ApiKeyStore = CredentialStore<z.output<typeof apiKeyDataSchema>, ApiKeyMetadata>;

/**
 * For MCP clients that cannot open a browser to sign in. Each key has its own
 * MyAnimeList sign-in, so renewing or ending one never affects another.
 */
export function createApiKeyStore(records: KeyValue): ApiKeyStore {
  return new CredentialStore(records, 'atmcp', apiKeyDataSchema, apiKeyMetadataSchema);
}
