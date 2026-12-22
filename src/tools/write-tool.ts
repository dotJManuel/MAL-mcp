import {
  inputRequired,
  inputResponse,
  type CallToolResult,
  type InputRequiredResult,
  type McpServer,
  type ScopeChallengeHandler,
  type ServerContext,
  type ToolCallback,
} from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { READ_SCOPE, WRITE_SCOPE } from '../auth/scopes.js';
import { MalError } from '../infra/errors.js';
import type { Services } from '../services.js';
import { toErrorResult } from './tool.js';

/** What a call would do, worked out from the current state of the account. */
export type Plan =
  | { readonly kind: 'unchanged'; readonly summary: string }
  | {
      readonly kind: 'change';
      /** Tells the user exactly what will change. */
      readonly summary: string;
      /** The state being replaced. If it changes, the user is asked again. */
      readonly before: unknown;
      /** Makes the change and describes the result. */
      readonly apply: () => Promise<string>;
    };

interface WriteTool<I extends z.ZodObject> {
  readonly title: string;
  readonly description: string;
  readonly inputSchema: I;
  /** Whether it can overwrite or remove what the user had. */
  readonly destructive: boolean;
  readonly notFoundHint: string;
  readonly plan: (
    args: z.output<I>,
    mal: Services['mal'],
    options: { readonly signal: AbortSignal },
  ) => Promise<Plan>;
}

const outputSchema = z.object({
  outcome: z
    .enum(['done', 'unchanged', 'needs_confirmation', 'declined'])
    .describe('Only done means that the account was modified.'),
  summary: z.string(),
  confirmation: z
    .string()
    .optional()
    .describe('With needs_confirmation: the code that confirms this exact change.'),
});

const HOW_CONFIRMED =
  'Every change is confirmed by the user before it is made. If the app cannot show the confirmation itself, the first call changes nothing and returns a summary with a code, and a second call with the same arguments and that code makes the change.';

const confirmationInput = z
  .string()
  .max(100)
  .optional()
  .describe('Code from a previous needs_confirmation result, once the user has agreed.');

const requireWriteScope: ScopeChallengeHandler = ({ authInfo }) =>
  authInfo?.scopes.includes(WRITE_SCOPE)
    ? undefined
    : {
        scopes: [READ_SCOPE, WRITE_SCOPE],
        errorDescription:
          'This connection can only read. Connect again and allow changes on the consent page.',
      };

const CONFIRM = 'confirm';
const confirmSchema = z.object({ confirm: z.boolean().describe('Make this change') });

/** Registers a tool that modifies the account, always after a confirmation. */
export function registerWriteTool<I extends z.ZodObject>(
  server: McpServer,
  services: Services,
  name: string,
  tool: WriteTool<I>,
): void {
  const { mal, confirmations, logger } = services;

  const handler = async (
    { confirmation, ...rest }: Record<string, unknown> & { confirmation?: string },
    ctx: ServerContext,
  ): Promise<CallToolResult | InputRequiredResult> => {
    try {
      const plan = await tool.plan(rest as z.output<I>, mal, { signal: ctx.mcpReq.signal });
      if (plan.kind === 'unchanged') return result({ outcome: 'unchanged', summary: plan.summary });

      const subject = JSON.stringify([name, plan.summary, rest, plan.before]);
      const asks = canAskUser(ctx);
      const answer = inputResponse(ctx.mcpReq.inputResponses, CONFIRM);
      if (asks && answer.kind === 'elicit') {
        const agreed =
          answer.action === 'accept' && confirmSchema.safeParse(answer.content).data?.confirm;
        if (agreed !== true)
          return result({ outcome: 'declined', summary: 'Nothing was changed.' });
      }

      const code = asks ? ctx.mcpReq.requestState<string>() : confirmation;
      const confirmed =
        (!asks || answer.kind === 'elicit') &&
        typeof code === 'string' &&
        confirmations.accepts(code, subject);
      if (!confirmed) {
        const next = confirmations.issue(subject);
        return asks
          ? inputRequired({
              requestState: next,
              inputRequests: {
                [CONFIRM]: inputRequired.elicit({
                  message: plan.summary,
                  requestedSchema: confirmSchema,
                }),
              },
            })
          : result({ outcome: 'needs_confirmation', summary: plan.summary, confirmation: next });
      }

      const summary = await applyOnce(plan.apply);
      logger.info('account_changed', { tool: name });
      return result({ outcome: 'done', summary });
    } catch (error) {
      return await toErrorResult(error, name, tool.notFoundHint, services);
    }
  };

  server.registerTool(
    name,
    {
      title: tool.title,
      description: `${tool.description} ${HOW_CONFIRMED}`,
      inputSchema: tool.inputSchema.extend({ confirmation: confirmationInput }),
      outputSchema,
      annotations: {
        title: tool.title,
        readOnlyHint: false,
        destructiveHint: tool.destructive,
        idempotentHint: true,
        openWorldHint: true,
      },
      scopeChallenge: requireWriteScope,
    },
    handler as unknown as ToolCallback<z.ZodObject>,
  );
}

function result(output: z.input<typeof outputSchema>): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output };
}

/** A failed write may still have reached MyAnimeList: never claim that it did not. */
async function applyOnce(apply: () => Promise<string>): Promise<string> {
  try {
    return await apply();
  } catch (error) {
    if (
      error instanceof MalError &&
      ['timeout', 'unavailable', 'cancelled', 'invalid_response'].includes(error.kind)
    ) {
      throw new MalError(
        'uncertain',
        `${error.message}. The change may or may not have been made`,
        { cause: error },
      );
    }
    throw error;
  }
}

const capabilitiesSchema = z.object({
  elicitation: z.object({ form: z.unknown(), url: z.unknown() }).partial(),
});

/**
 * Whether the client can show the confirmation to the user. Only clients of the
 * 2026-07-28 protocol say so on each request; the answer to an older one would
 * reach a server instance that does not know the question.
 */
function canAskUser(ctx: ServerContext): boolean {
  const envelope: Record<string, unknown> = { ...ctx.mcpReq.envelope };
  const parsed = capabilitiesSchema.safeParse(
    envelope['io.modelcontextprotocol/clientCapabilities'],
  );
  if (!parsed.success) return false;
  const { form, url } = parsed.data.elicitation;
  return form !== undefined || url === undefined;
}
