import type { McpServer } from '@modelcontextprotocol/server';

import type { Services } from '../services.js';
import { registerAccountTools } from './account.js';
import { registerDetailsTool } from './details.js';
import { registerListTools } from './lists.js';

export function registerTools(server: McpServer, services: Services): void {
  registerListTools(server, services);
  registerDetailsTool(server, services);
  registerAccountTools(server, services);
}
