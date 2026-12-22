import * as z from 'zod/v4';

import type { KeyValue } from '../platform/store.js';
import { createKey, randomHex, seal, unseal } from './sealing.js';

const recordSchema = z.object({ sealed: z.string(), expiresAt: z.number() });

export interface OpenCredential<Data> {
  readonly id: string;
  readonly userId: string;
  readonly expiresAt: number;
  readonly data: Data;
}

export interface CredentialSummary<Metadata> {
  readonly id: string;
  readonly metadata: Metadata;
}

export interface NewCredential<Data, Metadata> {
  readonly userId: string;
  readonly data: Data;
  /** Stored in the clear, to list credentials without their secrets. */
  readonly metadata: Metadata;
  /** Epoch seconds. */
  readonly expiresAt: number;
}

/**
 * Secrets handed to users (web sessions, API keys), each carrying encrypted
 * data. A secret reads `<prefix>_<user>_<id>_<key>`: the first parts locate the
 * record and the key, which is never stored, decrypts it. Reading the storage
 * therefore reveals neither the secrets nor what is behind them.
 */
export class CredentialStore<Data, Metadata> {
  private readonly pattern: RegExp;

  constructor(
    private readonly records: KeyValue,
    private readonly prefix: string,
    private readonly dataSchema: z.ZodType<Data>,
    private readonly metadataSchema: z.ZodType<Metadata>,
  ) {
    this.pattern = new RegExp(`^${prefix}_(\\d{1,20})_([0-9a-f]{16})_([0-9a-f]{64})$`);
  }

  /** Whether a token is of this kind, valid or not. */
  recognizes(secret: string): boolean {
    return secret.startsWith(`${this.prefix}_`);
  }

  async issue(credential: NewCredential<Data, Metadata>): Promise<{ id: string; secret: string }> {
    const { userId, data, metadata, expiresAt } = credential;
    const id = randomHex(8);
    const key = createKey();
    const name = this.recordName(userId, id);
    const record: z.output<typeof recordSchema> = {
      sealed: await seal(JSON.stringify(data), key, context(name, expiresAt)),
      expiresAt,
    };
    await this.records.put(name, JSON.stringify(record), { expiration: expiresAt, metadata });
    return { id, secret: `${this.prefix}_${userId}_${id}_${key}` };
  }

  /** The data behind a secret, or null if it is wrong, expired or revoked. */
  async open(secret: string): Promise<OpenCredential<Data> | null> {
    const [, userId, id, key] = this.pattern.exec(secret) ?? [];
    if (userId === undefined || id === undefined || key === undefined) return null;
    const name = this.recordName(userId, id);
    const record = recordSchema.safeParse(await this.records.get(name, 'json'));
    if (!record.success || record.data.expiresAt <= Math.floor(Date.now() / 1000)) return null;

    const { sealed, expiresAt } = record.data;
    const text = await unseal(sealed, key, context(name, expiresAt));
    if (text === undefined) return null;
    const data = this.dataSchema.safeParse(JSON.parse(text));
    return data.success ? { id, userId, expiresAt, data: data.data } : null;
  }

  async list(userId: string): Promise<CredentialSummary<Metadata>[]> {
    const prefix = this.recordName(userId, '');
    const found: CredentialSummary<Metadata>[] = [];
    let cursor: string | null = null;
    do {
      const page = await this.records.list({ prefix, cursor });
      for (const { name, metadata } of page.keys) {
        const parsed = this.metadataSchema.safeParse(metadata);
        if (parsed.success) found.push({ id: name.slice(prefix.length), metadata: parsed.data });
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor !== null);
    return found;
  }

  /** Only ever reaches the given user's records. */
  async revoke(userId: string, id: string): Promise<void> {
    await this.records.delete(this.recordName(userId, id));
  }

  private recordName(userId: string, id: string): string {
    return `${this.prefix}:${userId}:${id}`;
  }
}

/** Ties the data to its record, so neither can be swapped or extended. */
const context = (name: string, expiresAt: number) => `${name}|${expiresAt.toString()}`;
