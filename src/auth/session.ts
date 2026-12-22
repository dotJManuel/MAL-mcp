import * as z from 'zod/v4';

/**
 * What an authorization carries: stored encrypted by the OAuth library with a
 * key only the holder of the MCP token can unwrap, and handed back on every
 * request made with that token. MyAnimeList's own tokens change with time, so
 * they live in the token vault; this has the key to them.
 */
export const sessionSchema = z.object({
  /** MyAnimeList user ID. */
  userId: z.string().min(1),
  /** Ties the session to its grant and to its tokens in the vault. */
  connectionId: z.string().min(1),
  /** Base64. Kept nowhere else, so stored tokens are useless on their own. */
  vaultKey: z.string().min(1),
});
export type Session = z.output<typeof sessionSchema>;

/** Stored unencrypted next to the grant. Must not contain anything sensitive. */
export const grantMetadataSchema = z.object({
  connectionId: z.string(),
  /** What the user saw when approving, to recognise the connection later. */
  clientName: z.string().optional(),
  destination: z.string().optional(),
});
export type GrantMetadata = z.output<typeof grantMetadataSchema>;
