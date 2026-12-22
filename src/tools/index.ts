import type { McpServer } from '@modelcontextprotocol/server';

import type { Services } from '../services.js';
import { registerAccountTools } from './account.js';
import { registerChangeTools } from './changes.js';
import { registerDetailsTool } from './details.js';
import { registerListTools } from './lists.js';
import { registerMyListTools } from './my-list.js';

export function registerTools(server: McpServer, services: Services): void {
  registerListTools(server, services);
  registerDetailsTool(server, services);
  registerAccountTools(server, services);
  registerMyListTools(server, services);
  if (services.offersChanges) registerChangeTools(server, services);
}
