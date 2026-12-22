import { McpServer } from '@modelcontextprotocol/server';

import type { Config } from './config.js';
import type { Services } from './services.js';
import { registerTools } from './tools/index.js';

export const SERVER_NAME = 'anime-tracker-mcp';
// MyAnimeList's licence forbids its name in the names of other products.
export const SERVER_TITLE = 'Anime Tracker';

/**
 * Text sent to clients in the initialize result. Describes the server's scope
 * for the model; it must stay host-neutral and never instruct the model.
 */
export const SERVER_INSTRUCTIONS = [
  'Unofficial access to MyAnimeList (myanimelist.net), a database of anime and manga.',
  'Titles are identified by MyAnimeList numeric IDs.',
  'Anime and manga are numbered separately, so an ID only makes sense with its type.',
].join(' ');

/**
 * Builds a fresh server instance. Called once per HTTP request by the
 * stateless handler, so it must be cheap and hold no state.
 */
export function createServer(config: Config, services: Services): McpServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      title: SERVER_TITLE,
      version: config.serverVersion,
    },
    {
      instructions: SERVER_INSTRUCTIONS,
      // Stateless serverless deployment: the tool list never changes at runtime.
      capabilities: { tools: { listChanged: false } },
    },
  );

  registerTools(server, services);

  return server;
}
