import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { Services } from '../services.js';
import {
  isAdult,
  known,
  rawTitleSchema,
  SUMMARY_FIELDS,
  titleSummarySchema,
  titleTypeSchema,
  toTitleSummary,
  type TitleType,
} from './title-model.js';
import { registerReadTool } from './tool.js';

const COMMON_FIELDS = 'synopsis,background,end_date,num_scoring_users';
const NODE_FIELDS = '{media_type,nsfw}';

// MyAnimeList also has related_manga for anime and related_anime for manga, but
// it always leaves them empty.
const DETAIL_FIELDS: Readonly<Record<TitleType, string>> = {
  anime: `${SUMMARY_FIELDS.anime},${COMMON_FIELDS},source,rating,broadcast,studios,average_episode_duration,related_anime${NODE_FIELDS},recommendations${NODE_FIELDS}`,
  manga: `${SUMMARY_FIELDS.manga},${COMMON_FIELDS},authors{first_name,last_name},serialization{name},related_manga${NODE_FIELDS},recommendations${NODE_FIELDS}`,
};

const nodeSchema = z.object({
  id: z.number(),
  title: z.string(),
  media_type: z.string().optional(),
  nsfw: z.string().optional(),
});
const relationsSchema = z.array(z.object({ node: nodeSchema, relation_type: z.string() }));

const rawDetailsSchema = rawTitleSchema.extend({
  synopsis: z.string().optional(),
  background: z.string().optional(),
  end_date: z.string().optional(),
  num_scoring_users: z.number().optional(),
  source: z.string().optional(),
  rating: z.string().optional(),
  broadcast: z
    .object({ day_of_the_week: z.string(), start_time: z.string().optional() })
    .optional(),
  studios: z.array(z.object({ name: z.string() })).optional(),
  average_episode_duration: z.number().optional(),
  authors: z
    .array(
      z.object({
        node: z.object({ first_name: z.string().optional(), last_name: z.string().optional() }),
        role: z.string().optional(),
      }),
    )
    .optional(),
  serialization: z.array(z.object({ node: z.object({ name: z.string() }) })).optional(),
  related_anime: relationsSchema.optional(),
  related_manga: relationsSchema.optional(),
  recommendations: z.array(z.object({ node: nodeSchema })).optional(),
});

const MAX_RELATIONS = 15;
const MAX_RECOMMENDATIONS = 6;
/** Long franchises have dozens of relations: keep the ones that matter most. */
const RELATION_PRIORITY = [
  'prequel',
  'sequel',
  'parent_story',
  'full_story',
  'alternative_version',
  'side_story',
];

function relationRank(relation: string): number {
  const index = RELATION_PRIORITY.indexOf(relation);
  return index === -1 ? RELATION_PRIORITY.length : index;
}

const referenceSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  format: z.string().optional(),
});

const detailsOutput = titleSummarySchema.extend({
  synonyms: z.array(z.string()),
  synopsis: z.string().optional(),
  background: z.string().optional().describe('Awards, publication and other facts.'),
  end_date: z.string().optional(),
  scored_by: z.number().int().optional().describe('Number of users who scored it.'),
  source: z.string().optional().describe('Original material, e.g. manga or light_novel.'),
  age_rating: z.string().optional().describe('g, pg, pg_13, r (17+), r+ or rx.'),
  episode_minutes: z.number().int().optional(),
  broadcast: z.string().optional().describe('Weekly slot in Japan, in its time (UTC+9).'),
  studios: z.array(z.string()).optional(),
  authors: z.array(z.object({ name: z.string(), role: z.string().optional() })).optional(),
  serialized_in: z.array(z.string()).optional(),
  relations: z
    .array(referenceSchema.extend({ relation: z.string() }))
    .describe(
      'Up to 15 titles of the same type; prequels and sequels first. MyAnimeList does not link anime with manga here.',
    ),
  relations_total: z.number().int(),
  recommendations: z
    .array(referenceSchema)
    .describe('Up to 6 similar titles of the same type, suggested by users.'),
});

/** Cuts long texts, so that one field cannot flood the context. */
function shorten(text: string | undefined, maxLength: number): string | undefined {
  if (text === undefined || text.length <= maxLength) return known(text);
  return `${text.slice(0, maxLength).trimEnd()}… [truncated]`;
}

const toReference = ({ id, title, media_type }: z.output<typeof nodeSchema>) => ({
  id,
  title,
  format: media_type,
});

function toDetails(
  type: TitleType,
  raw: z.output<typeof rawDetailsSchema>,
): z.input<typeof detailsOutput> {
  const adult = isAdult(raw);
  // Adult titles are only mentioned in the details of another one.
  const suitable = ({ node }: { node: z.output<typeof nodeSchema> }) => adult || !isAdult(node);
  const relations = ((type === 'anime' ? raw.related_anime : raw.related_manga) ?? []).filter(
    suitable,
  );
  return {
    ...toTitleSummary(type, raw),
    synonyms: raw.alternative_titles?.synonyms ?? [],
    synopsis: shorten(raw.synopsis, 2000),
    background: shorten(raw.background, 800),
    end_date: raw.end_date,
    scored_by: known(raw.num_scoring_users),
    source: raw.source,
    age_rating: raw.rating,
    episode_minutes: known(Math.round((raw.average_episode_duration ?? 0) / 60)),
    broadcast:
      raw.broadcast &&
      [raw.broadcast.day_of_the_week, raw.broadcast.start_time].filter(Boolean).join(' '),
    studios: raw.studios?.map(({ name }) => name),
    authors: raw.authors?.map(({ node, role }) => ({
      name: [node.first_name, node.last_name].filter(Boolean).join(' '),
      role,
    })),
    serialized_in: raw.serialization?.map(({ node }) => node.name),
    relations: relations
      .toSorted((a, b) => relationRank(a.relation_type) - relationRank(b.relation_type))
      .slice(0, MAX_RELATIONS)
      .map(({ node, relation_type }) => ({ ...toReference(node), relation: relation_type })),
    relations_total: relations.length,
    recommendations: (raw.recommendations ?? [])
      .filter(suitable)
      .slice(0, MAX_RECOMMENDATIONS)
      .map(({ node }) => toReference(node)),
  };
}

export function registerDetailsTool(server: McpServer, services: Services): void {
  registerReadTool(server, services, 'get_title', {
    title: 'Anime or manga details',
    description:
      'Get full details of one anime or manga from MyAnimeList by its ID: synopsis, score, dates, studios or authors, related titles and recommendations. search_titles finds the ID. Characters, staff and airing dates of single episodes are not available.',
    inputSchema: z.object({
      type: titleTypeSchema.describe(
        'Kind of title. The same ID means another title in the other.',
      ),
      id: z.number().int().min(1).max(2_147_483_647).describe('MyAnimeList ID.'),
    }),
    outputSchema: detailsOutput,
    notFoundHint: 'Check that type matches the ID, or find the ID with search_titles.',
    async run({ type, id }, mal, options) {
      const raw = await mal.getPublic(
        {
          name: 'GetTitle',
          path: [type, id],
          params: { fields: DETAIL_FIELDS[type] },
          schema: rawDetailsSchema,
          ttlSeconds: 60 * 60,
        },
        options,
      );
      return toDetails(type, raw);
    },
  });
}
