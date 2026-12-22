/**
 * Stands in for the `cloudflare:workers` module, which the OAuth library
 * imports only to tell handler classes from handler objects. This server
 * passes objects. The build and the tests alias the import to this file.
 */
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class WorkerEntrypoint {}
