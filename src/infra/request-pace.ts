import * as z from 'zod/v4';

/** `delayMs`: how long to wait before sending the request. */
export type Permit =
  | { readonly ok: true; readonly delayMs: number }
  | { readonly ok: false; readonly retryAfterSeconds: number };

const stateSchema = z.object({
  next: z.number(),
  nextByUser: z.record(z.string(), z.number()),
  blockedUntil: z.number(),
});

/** MyAnimeList publishes no limit. One per second is what its community advises. */
const INTERVAL_MS = 1000;
/** Half the pace, so that nobody can take all of it. */
const USER_INTERVAL_MS = 2 * INTERVAL_MS;
/** Requests that may go out at once after a quiet moment. */
const BURST = 5;
/** Waiting longer than this is left to the caller. */
const MAX_DELAY_MS = 5000;

/**
 * Spaces out requests to MyAnimeList. Each one books the next free moment, and
 * unused moments add up to a small burst. All times are epochs in ms.
 */
export class RequestPace {
  private next = 0;
  private readonly nextByUser = new Map<string, number>();
  /** Set when MyAnimeList refuses requests. */
  blockedUntil = 0;

  /** Continues from a serialized state, or starts anew without a valid one. */
  static parse(serialized: string | null): RequestPace {
    const pace = new RequestPace();
    const state = stateSchema.safeParse(serialized === null ? null : JSON.parse(serialized));
    if (!state.success) return pace;
    pace.next = state.data.next;
    pace.blockedUntil = state.data.blockedUntil;
    for (const [user, next] of Object.entries(state.data.nextByUser)) {
      pace.nextByUser.set(user, next);
    }
    return pace;
  }

  serialize(): string {
    const { next, blockedUntil } = this;
    const state: z.output<typeof stateSchema> = {
      next,
      nextByUser: Object.fromEntries(this.nextByUser),
      blockedUntil,
    };
    return JSON.stringify(state);
  }

  acquire(now: number, userId: string): Permit {
    if (now < this.blockedUntil) return deny(this.blockedUntil - now);
    for (const [user, next] of this.nextByUser) {
      if (next <= now) this.nextByUser.delete(user);
    }

    const shared = book(this.next, INTERVAL_MS, now);
    const own = book(this.nextByUser.get(userId) ?? 0, USER_INTERVAL_MS, now);
    const delayMs = Math.max(shared.delayMs, own.delayMs);
    if (delayMs > MAX_DELAY_MS) return deny(delayMs);
    this.next = shared.next;
    this.nextByUser.set(userId, own.next);
    return { ok: true, delayMs };
  }

  block(now: number, seconds: number): void {
    this.blockedUntil = Math.max(this.blockedUntil, now + seconds * 1000);
  }
}

function book(next: number, interval: number, now: number) {
  const slot = Math.max(next, now);
  return { next: slot + interval, delayMs: Math.max(0, slot - (BURST - 1) * interval - now) };
}

function deny(ms: number): Permit {
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(ms / 1000)) };
}
