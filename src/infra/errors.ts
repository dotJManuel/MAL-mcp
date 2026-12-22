export type MalErrorKind =
  /** The requested title does not exist. */
  | 'not_found'
  /** MyAnimeList rejected the parameters. */
  | 'invalid_request'
  /** MyAnimeList rejected the user's token: expired or revoked. */
  | 'unauthorized'
  /** Our limit or MyAnimeList's was reached; see `retryAfterSeconds`. */
  | 'rate_limited'
  /** MyAnimeList is down, unreachable or refuses this server. */
  | 'unavailable'
  | 'timeout'
  /** The MCP client cancelled the call. */
  | 'cancelled'
  /** MyAnimeList answered with something that does not match the expected shape. */
  | 'invalid_response'
  /** A change was sent, but not whether it was made. */
  | 'uncertain';

interface MalErrorOptions {
  readonly retryAfterSeconds?: number;
  readonly retryable?: boolean;
  readonly cause?: unknown;
}

export class MalError extends Error {
  override readonly name = 'MalError';
  /** Seconds to wait before trying again. Only set for `rate_limited`. */
  readonly retryAfterSeconds: number | undefined;
  /** Whether an immediate automatic retry with backoff makes sense. */
  readonly retryable: boolean;

  constructor(
    readonly kind: MalErrorKind,
    message: string,
    options: MalErrorOptions = {},
  ) {
    super(message, { cause: options.cause });
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.retryable = options.retryable ?? false;
  }
}
