// The only way into the OAuth library: the runtime must be ready before it loads.
import './oauth-runtime.js';

export * from '@cloudflare/workers-oauth-provider';
