import { createHmac, timingSafeEqual } from 'node:crypto';

const LIFETIME_SECONDS = 10 * 60;

/** Proof that a change was announced before being made. */
export interface Confirmations {
  /** A code that is only good for `subject`, for ten minutes. */
  issue(subject: string): string;
  accepts(code: string, subject: string): boolean;
}

/**
 * Nothing is stored. The subject describes the change and what it replaces, so
 * a code stops working once used or if the data changes in between. The secret
 * belongs to one connection, so a code is useless to anyone else.
 */
export function createConfirmations(secret: string): Confirmations {
  const sign = (subject: string, expiresAt: string) =>
    createHmac('sha256', secret)
      .update(`list change confirmation\n${expiresAt}\n${subject}`)
      .digest('hex')
      .slice(0, 32);

  return {
    issue(subject) {
      const expiresAt = (now() + LIFETIME_SECONDS).toString();
      return `${expiresAt}-${sign(subject, expiresAt)}`;
    },
    accepts(code, subject) {
      const [, expiresAt, signature] = /^(\d{10})-([0-9a-f]{32})$/.exec(code) ?? [];
      if (expiresAt === undefined || signature === undefined) return false;
      if (Number(expiresAt) <= now()) return false;
      return timingSafeEqual(Buffer.from(signature), Buffer.from(sign(subject, expiresAt)));
    },
  };
}

const now = () => Math.floor(Date.now() / 1000);
