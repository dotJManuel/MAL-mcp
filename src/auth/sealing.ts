const IV_BYTES = 12;

/** A new secret key, in hex. */
export const createKey = (): string => randomHex(32);

export const randomHex = (bytes: number): string =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('hex');

/**
 * Encrypts with AES-GCM. The context is not secret, but the result only opens
 * with the same one: it ties the text to the record it is kept in.
 */
export async function seal(text: string, key: string, context: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: Buffer.from(context) },
    await importKey(key),
    Buffer.from(text),
  );
  return Buffer.concat([iv, Buffer.from(sealed)]).toString('base64');
}

/** Undefined if the key or the context is another, or the text was changed. */
export async function unseal(
  sealed: string,
  key: string,
  context: string,
): Promise<string | undefined> {
  const bytes = Buffer.from(sealed, 'base64');
  try {
    const text = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: bytes.subarray(0, IV_BYTES),
        additionalData: Buffer.from(context),
      },
      await importKey(key),
      bytes.subarray(IV_BYTES),
    );
    return Buffer.from(text).toString();
  } catch {
    return undefined;
  }
}

const importKey = (key: string) =>
  crypto.subtle.importKey('raw', Buffer.from(key, 'hex'), 'AES-GCM', false, ['encrypt', 'decrypt']);
