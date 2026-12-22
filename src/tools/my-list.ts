import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { UserQuery } from '../infra/mal-client.js';
import type { Services } from '../services.js';
import {
  ENTRY_FIELDS,
  listEntryOutput,
  listStatusSchema,
  rawEntrySchema,
  toListEntry,
  toMalStatus,
  type RawEntry,
} from './list-model.js';
import {
  rawTitleSchema,
  SUMMARY_FIELDS,
  titleSummarySchema,
  titleTypeSchema,
  toTitleSummary,
  type TitleType,
} from './title-model.js';
import { idSchema, pageInput, pageOutput, registerReadTool, toOffset } from './tool.js';

export const TITLE_HINT =
  'The ID may be wrong, or belong to the other type; search_titles finds it by title.';

const rawCurrentSchema = rawTitleSchema.extend({ my_list_status: rawEntrySchema.optional() });

/** A title together with the user's entry, which is absent if they have none. */
export const currentEntryQuery = (
  type: TitleType,
  id: number,
): UserQuery<z.output<typeof rawCurrentSchema>> => ({
  name: 'GetMyEntry',
  path: [type, id],
  params: { fields: `${SUMMARY_FIELDS[type]},my_list_status${ENTRY_FIELDS[type]}` },
  schema: rawCurrentSchema,
});

const paging = z.object({ next: z.string().optional() });
const listSchema = z.object({
  data: z.array(z.object({ node: rawTitleSchema, list_status: rawEntrySchema })),
  paging,
});
const suggestionsSchema = z.object({
  data: z.array(z.object({ node: rawTitleSchema })),
  paging,
});

const SORTS = {
  updated: () => 'list_updated_at',
  score: () => 'list_score',
  title: (type: TitleType) => `${type}_title`,
  start_date: (type: TitleType) => `${type}_start_date`,
} as const;

/** Long notes would crowd out the rest of the list. */
const MAX_COMMENTS = 500;

function toShortEntry(type: TitleType, raw: RawEntry) {
  const entry = toListEntry(type, raw);
  return { ...entry, comments: entry.comments?.slice(0, MAX_COMMENTS) };
}

const entryType = titleTypeSchema.describe('Kind of title the ID belongs to.');
export const entryKey = {
  type: entryType,
  id: idSchema.describe('MyAnimeList ID of the anime or manga.'),
};

/** Tools about the user's own list. Nothing here is ever cached. */
export function registerMyListTools(server: McpServer, services: Services): void {
  registerReadTool(server, services, 'get_my_list', {
    title: 'My list',
    description:
      "Get the signed-in user's own anime or manga list on MyAnimeList, with status, score, progress, tags and personal notes. Adult titles are included and marked. For one title, get_my_list_entry is quicker.",
    inputSchema: z.object({
      type: titleTypeSchema.describe('Which of the two lists.'),
      status: listStatusSchema
        .optional()
        .describe('Only entries with this status. current means watching or reading.'),
      sort: z
        .enum(Object.keys(SORTS) as [keyof typeof SORTS])
        .default('updated')
        .describe(
          'Order: last updated first, highest score first, by title, or newest title first.',
        ),
      ...pageInput,
    }),
    outputSchema: z.object({
      ...pageOutput,
      entries: z.array(z.object({ title: titleSummarySchema, entry: listEntryOutput })),
    }),
    notFoundHint: 'The MyAnimeList account may have been deleted.',
    async run({ type, status, sort, ...page }, mal, options) {
      const { data, paging: links } = await mal.getAsUser(
        {
          name: 'GetMyList',
          path: ['users', '@me', `${type}list`],
          params: {
            status: status && toMalStatus(type, status),
            sort: SORTS[sort](type),
            ...toOffset(page),
            // Without it, part of the user's own list would silently be missing.
            nsfw: true,
            fields: `list_status${ENTRY_FIELDS[type]},${SUMMARY_FIELDS[type]}`,
          },
          schema: listSchema,
        },
        options,
      );
      return {
        page: page.page,
        has_next_page: links.next !== undefined,
        entries: data.map(({ node, list_status: entry }) => ({
          title: toTitleSummary(type, node),
          entry: toShortEntry(type, entry),
        })),
      };
    },
  });

  registerReadTool(server, services, 'get_my_list_entry', {
    title: 'One entry of my list',
    description:
      "Check whether an anime or manga is on the signed-in user's own list and, if so, get its status, score, progress, dates, tags and notes.",
    inputSchema: z.object(entryKey),
    outputSchema: z.object({
      title: titleSummarySchema,
      on_list: z.boolean(),
      entry: listEntryOutput.optional().describe('Only present if it is on the list.'),
    }),
    notFoundHint: TITLE_HINT,
    async run({ type, id }, mal, options) {
      const raw = await mal.getAsUser(currentEntryQuery(type, id), options);
      const entry = raw.my_list_status;
      return {
        title: toTitleSummary(type, raw),
        on_list: entry !== undefined,
        entry: entry && toListEntry(type, entry),
      };
    },
  });

  registerReadTool(server, services, 'get_my_anime_suggestions', {
    title: 'Anime suggestions for me',
    description:
      'Get the anime that MyAnimeList suggests to the signed-in user, based on their list. It has no manga suggestions; get_title gives recommendations for one title of either type.',
    inputSchema: z.object({
      include_adult: z.boolean().default(false).describe('Include adult (18+) titles.'),
      ...pageInput,
    }),
    outputSchema: z.object({ ...pageOutput, results: z.array(titleSummarySchema) }),
    notFoundHint: 'MyAnimeList has no suggestions for this account.',
    async run({ include_adult: nsfw, ...page }, mal, options) {
      const { data, paging: links } = await mal.getAsUser(
        {
          name: 'GetSuggestions',
          path: ['anime', 'suggestions'],
          params: { ...toOffset(page), nsfw, fields: SUMMARY_FIELDS.anime },
          schema: suggestionsSchema,
        },
        options,
      );
      return {
        page: page.page,
        has_next_page: links.next !== undefined,
        results: data.map(({ node }) => toTitleSummary('anime', node)),
      };
    },
  });
}
