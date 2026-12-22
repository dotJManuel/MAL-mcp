import type * as Workers from '@cloudflare/workers-types';

// The OAuth library's types expect these to be global. Only the parts this
// server provides or uses are declared.
declare global {
  type KVNamespace = Workers.KVNamespace;
  interface ExecutionContext<Props = unknown> {
    waitUntil(promise: Promise<unknown>): void;
    passThroughOnException(): void;
    props: Props;
  }
  interface ExportedHandler<Env = unknown, _Queue = unknown, _Cf = unknown, Props = unknown> {
    fetch?: (
      request: Request,
      env: Env,
      ctx: ExecutionContext<Props>,
    ) => Response | Promise<Response>;
  }
  namespace Cloudflare {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface Env {}
  }
}
