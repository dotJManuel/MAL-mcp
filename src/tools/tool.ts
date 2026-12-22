import type { CallToolResult, McpServer, ToolCallback } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { MalError } from '../infra/errors.js';
import { errorMessage } from '../infra/logger.js';
import type { Services } from '../services.js';

/** Arguments that pass the schema but make no sense together. */
export class ToolInputError extends Error {
  override readonly name = 'ToolInputError';
}

interface ReadTool<I extends z.ZodObject, O extends z.ZodObject> {
  readonly title: string;
  readonly description: string;
  readonly inputSchema: I;
  readonly outputSchema: O;
  /** What to try when MyAnimeList finds nothing. */
  readonly notFoundHint: string;
  readonly run: (
    args: z.output<I>,
    mal: Services['mal'],
    options: { readonly signal: AbortSignal },
  ) => Promise<z.input<O>>;
}

/**
 * Registers a tool that only reads. Results go out both as structuredContent
 * and as JSON text, since not every client reads the structured form.
 */
export function registerReadTool<I extends z.ZodObject, O extends z.ZodObject>(
  server: McpServer,
  services: Services,
  name: string,
  tool: ReadTool<I, O>,
): void {
  const handler = async (
    args: z.output<I>,
    ctx: { mcpReq: { signal: AbortSignal } },
  ): Promise<CallToolResult> => {
    try {
      const output = await tool.run(args, services.mal, { signal: ctx.mcpReq.signal });
      return {
        content: [{ type: 'text', text: JSON.stringify(output) }],
        structuredContent: output,
      };
    } catch (error) {
      return toErrorResult(error, name, tool.notFoundHint, services);
    }
  };

  server.registerTool(
    name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
      annotations: {
        title: tool.title,
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    handler as unknown as ToolCallback<I>,
  );
}

/** Explains the failure and the way out. Never exposes unexpected internals. */
function toErrorResult(
  error: unknown,
  tool: string,
  notFoundHint: string,
  { logger }: Services,
): CallToolResult {
  const fail = (text: string): CallToolResult => ({
    isError: true,
    content: [{ type: 'text', text }],
  });
  if (error instanceof ToolInputError) return fail(error.message);
  if (error instanceof MalError) {
    switch (error.kind) {
      case 'not_found':
        return fail(`Not found on MyAnimeList. ${notFoundHint}`);
      case 'unavailable':
      case 'timeout':
        return fail(`${error.message}. This is usually temporary; trying later may work.`);
      default:
        return fail(`${error.message}.`);
    }
  }
  logger.error('tool_failed', { tool, message: errorMessage(error) });
  return fail('Unexpected server error.');
}

export const pageInput = {
  page: z.number().int().min(1).max(1000).default(1).describe('Page number, from 1.'),
  per_page: z.number().int().min(1).max(50).default(10).describe('Results per page, up to 50.'),
};

export function toOffset({ page, per_page }: { page: number; per_page: number }) {
  return { limit: per_page, offset: (page - 1) * per_page };
}

export const pageOutput = {
  page: z.number().int(),
  has_next_page: z.boolean().describe('Whether requesting page + 1 returns more results.'),
};
