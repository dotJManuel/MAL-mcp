import * as z from 'zod/v4';

import { MalError } from './errors.js';
import { errorMessage, type Logger } from './logger.js';
import type { PublicCache } from './public-cache.js';
import type { RateLimiter } from './upstream-limiter.js';

const API = 'https://api.myanimelist.net/v2';
/** How long to stop after a refusal that does not say it. */
const DEFAULT_BLOCK_SECONDS = 60;

/** A read, with the schema its answer must match. */
export interface UserQuery<T> {
  /** Name for logs. The address is never logged: it tells what people look for. */
  readonly name: string;
  /** Below the API's address, one item per segment. */
  readonly path: readonly (string | number)[];
  readonly params?: Readonly<Record<string, string | number | boolean | undefined>>;
  readonly schema: z.ZodType<T>;
}

/** A read of public data, whose result is shared between users. */
export interface PublicQuery<T> extends UserQuery<T> {
  readonly ttlSeconds: number;
}

/** A change to the user's account. */
export interface UserChange<T> extends Pick<UserQuery<T>, 'name' | 'path' | 'schema'> {
  readonly method: 'PATCH' | 'DELETE';
  readonly form?: Readonly<Record<string, string>>;
}

export interface RequestOptions {
  readonly signal?: AbortSignal | undefined;
}

export interface MalUser {
  readonly id: string;
  /** `rejected` is a token MyAnimeList has just refused: it asks for another. */
  readonly getAccessToken: (rejected?: string) => Promise<string>;
}

/** MyAnimeList as seen by one user. Throws only `MalError`. */
export interface MalClient {
  /** Runs without the user's token, so the result is safe to share and cached. */
  getPublic<T>(query: PublicQuery<T>, options?: RequestOptions): Promise<T>;
  /** Runs as the user. The result is private to them and never cached. */
  getAsUser<T>(query: UserQuery<T>, options?: RequestOptions): Promise<T>;
  /** Never retried when it may have been made, whatever the answer was. */
  changeAsUser<T>(change: UserChange<T>, options?: RequestOptions): Promise<T>;
}

export interface MalGateway {
  forUser(user: MalUser): MalClient;
}

export interface MalClientDeps {
  /** Identifies this server to MyAnimeList. */
  readonly clientId: string;
  readonly limiter: RateLimiter;
  readonly cache: PublicCache;
  readonly logger: Logger;
  readonly userAgent: string;
  /** Keeps background work (cache writes) alive after the response is sent. */
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly backoffBaseMs?: number;
}

interface Outgoing {
  readonly name: string;
  readonly url: string;
  readonly userId: string;
  readonly accessToken?: string;
  readonly signal: AbortSignal | undefined;
  /** Absent for reads. */
  readonly change?: Pick<UserChange<unknown>, 'method' | 'form'>;
}

export function createMalGateway(deps: MalClientDeps): MalGateway {
  const { limiter, cache, logger } = deps;
  const doFetch = deps.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = deps.timeoutMs ?? 10_000;
  const maxRetries = deps.maxRetries ?? 2;
  const backoffBaseMs = deps.backoffBaseMs ?? 500;

  async function send({ url, userId, accessToken, signal, change }: Outgoing): Promise<unknown> {
    const permit = await limiter.acquire(userId);
    if (!permit.ok) throw rateLimited(permit.retryAfterSeconds);
    await sleep(permit.delayMs, signal);

    const timeout = AbortSignal.timeout(timeoutMs);
    let response: Response;
    let text: string;
    try {
      response = await doFetch(url, {
        method: change?.method ?? 'GET',
        ...(change?.form && { body: new URLSearchParams(change.form) }),
        headers: {
          Accept: 'application/json',
          'User-Agent': deps.userAgent,
          ...(accessToken === undefined
            ? { 'X-MAL-CLIENT-ID': deps.clientId }
            : { Authorization: `Bearer ${accessToken}` }),
        },
        redirect: 'manual',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      text = await response.text();
    } catch (error) {
      if (signal?.aborted) throw cancelled(error);
      if (timeout.aborted) {
        throw new MalError('timeout', 'MyAnimeList did not respond in time', { cause: error });
      }
      throw new MalError('unavailable', 'Could not reach MyAnimeList', {
        retryable: true,
        cause: error,
      });
    }

    const body = parseJson(text);
    if (response.ok) {
      if (body !== undefined) return body;
      if (change?.method === 'DELETE') return null;
      throw new MalError('invalid_response', 'MyAnimeList returned an unreadable response');
    }
    const error = toError(response, body, accessToken !== undefined);
    if (error.kind === 'rate_limited') {
      await limiter.block(error.retryAfterSeconds ?? DEFAULT_BLOCK_SECONDS);
    }
    throw error;
  }

  async function sendWithRetries(outgoing: Outgoing): Promise<unknown> {
    const { name, signal } = outgoing;
    for (let attempt = 0; ; attempt += 1) {
      if (signal?.aborted) throw cancelled(signal.reason);
      try {
        return await send(outgoing);
      } catch (error) {
        const known = error instanceof MalError;
        const canRetry =
          known && error.retryable && attempt < maxRetries && outgoing.change === undefined;
        // A missing title is a normal answer, not a problem to alert on.
        const expected = known && error.kind === 'not_found';
        logger[expected ? 'info' : 'warn']('mal_request_failed', {
          operation: name,
          attempt,
          kind: known ? error.kind : 'unknown',
          message: errorMessage(error),
          willRetry: canRetry,
        });
        if (!canRetry) throw error;
        // Exponential backoff with full jitter.
        await sleep(Math.random() * backoffBaseMs * 2 ** attempt, signal);
      }
    }
  }

  function parse<T>(query: Pick<UserQuery<T>, 'name' | 'schema'>, data: unknown): T {
    const parsed = query.schema.safeParse(data);
    if (parsed.success) return parsed.data;
    logger.error('mal_unexpected_shape', {
      operation: query.name,
      issues: z.prettifyError(parsed.error),
    });
    throw new MalError('invalid_response', 'MyAnimeList returned unexpected data');
  }

  async function sendAs(
    user: MalUser,
    query: Pick<UserQuery<unknown>, 'name' | 'path' | 'params'>,
    signal: AbortSignal | undefined,
    change?: Outgoing['change'],
  ): Promise<unknown> {
    const { id: userId } = user;
    const url = buildUrl(query);
    const sendWith = (accessToken: string) =>
      sendWithRetries({
        name: query.name,
        url,
        userId,
        accessToken,
        signal,
        ...(change && { change }),
      });
    const accessToken = await user.getAccessToken();
    try {
      return await sendWith(accessToken);
    } catch (error) {
      if (!(error instanceof MalError) || error.kind !== 'unauthorized') throw error;
      // Another request may have renewed it, which cancels the one just used.
      // A refused change was not made, so it can be sent again.
      return sendWith(await user.getAccessToken(accessToken));
    }
  }

  const forUser = (user: MalUser): MalClient => ({
    async getPublic(query, { signal } = {}) {
      const url = buildUrl(query);
      const cached = await cache.get(url);
      if (cached !== undefined) {
        const hit = query.schema.safeParse(cached);
        if (hit.success) return hit.data;
      }
      const data = await sendWithRetries({ name: query.name, url, userId: user.id, signal });
      const result = parse(query, data);
      deps.waitUntil(cache.put(url, data, query.ttlSeconds));
      return result;
    },
    getAsUser: async (query, { signal } = {}) => parse(query, await sendAs(user, query, signal)),
    changeAsUser: async (change, { signal } = {}) =>
      parse(change, await sendAs(user, change, signal, change)),
  });
  return { forUser };
}

/** Encoding leaves these alone, and they would lead to another address. */
const UNSAFE_SEGMENTS = new Set(['', '.', '..']);

/** As in `users/@me`: "@" is valid there, and MyAnimeList documents it unencoded. */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replaceAll('%40', '@');
}

/** The same query always gives the same address, whatever the order of its parameters. */
function buildUrl({ path, params = {} }: Pick<UserQuery<unknown>, 'path' | 'params'>): string {
  if (path.some((segment) => UNSAFE_SEGMENTS.has(segment.toString()))) {
    throw new MalError('invalid_request', 'Invalid identifier');
  }
  const url = new URL([API, ...path.map((segment) => encodeSegment(segment.toString()))].join('/'));
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(name, value.toString());
  }
  url.searchParams.sort();
  return url.href;
}

const errorSchema = z.object({ error: z.string(), message: z.string().default('') });

function toError(response: Response, body: unknown, asUser: boolean): MalError {
  const { status } = response;
  const parsed = errorSchema.safeParse(body);
  // Undefined for the error page of a proxy, which says nothing about the request.
  const reported = parsed.success ? parsed.data : undefined;

  if (status === 429 || status === 403) {
    // MyAnimeList documents 403 as its answer to too many requests.
    return rateLimited(readInteger(response.headers.get('retry-after')) ?? DEFAULT_BLOCK_SECONDS);
  }
  if (reported) {
    if (status === 401 && asUser) {
      return new MalError('unauthorized', 'MyAnimeList rejected the sign-in');
    }
    if (status === 404) return new MalError('not_found', 'Not found on MyAnimeList');
    if (status === 400 && /client id/i.test(reported.message)) {
      return new MalError('unavailable', 'MyAnimeList does not accept this server');
    }
    if (status === 400) {
      const reason = (reported.message || reported.error).slice(0, 300);
      return new MalError('invalid_request', `MyAnimeList rejected the request: ${reason}`);
    }
  }
  return new MalError('unavailable', `MyAnimeList is unavailable (HTTP ${status.toString()})`, {
    retryable: status >= 500,
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function readInteger(value: string | null): number | undefined {
  return value !== null && /^\d+$/.test(value) ? Number(value) : undefined;
}

function rateLimited(retryAfterSeconds: number): MalError {
  return new MalError(
    'rate_limited',
    `MyAnimeList request limit reached; available again in ${retryAfterSeconds.toString()} s`,
    { retryAfterSeconds },
  );
}

function cancelled(cause: unknown): MalError {
  return new MalError('cancelled', 'The request was cancelled', { cause });
}

/** Waits, or throws as soon as the call is cancelled. */
function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(cancelled(signal?.reason));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
  });
}
