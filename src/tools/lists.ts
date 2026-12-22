import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { PublicQuery } from '../infra/mal-client.js';
import type { Services } from '../services.js';
import {
  rawTitleSchema,
  SUMMARY_FIELDS,
  titleSummarySchema,
  titleTypeSchema,
  toTitleSummary,
  type TitleType,
} from './title-model.js';
import { pageInput, pageOutput, registerReadTool, ToolInputError, toOffset } from './tool.js';

const includeAdult = z.boolean().default(false).describe('Include adult (18+) titles.');

const listInput = { include_adult: includeAdult, ...pageInput };
const listOutput = z.object({ ...pageOutput, results: z.array(titleSummarySchema) });

const pageSchema = z.object({
  data: z.array(z.object({ node: rawTitleSchema })),
  paging: z.object({ next: z.string().optional() }),
});

interface ListArgs {
  readonly page: number;
  readonly per_page: number;
  readonly include_adult: boolean;
}

/** A page of titles, whichever way they are chosen. */
function listQuery(
  name: string,
  type: TitleType,
  path: PublicQuery<unknown>['path'],
  args: ListArgs,
  params: Readonly<Record<string, string>>,
): PublicQuery<z.output<typeof pageSchema>> {
  return {
    name,
    path: [type, ...path],
    params: {
      ...params,
      ...toOffset(args),
      nsfw: args.include_adult,
      fields: SUMMARY_FIELDS[type],
    },
    schema: pageSchema,
    ttlSeconds: 30 * 60,
  };
}

function toList(
  type: TitleType,
  page: number,
  { data, paging }: z.output<typeof pageSchema>,
): z.input<typeof listOutput> {
  return {
    page,
    has_next_page: paging.next !== undefined,
    results: data.map(({ node }) => toTitleSummary(type, node)),
  };
}

const ANIME_RANKINGS = {
  score: 'all',
  popularity: 'bypopularity',
  favorites: 'favorite',
  airing: 'airing',
  upcoming: 'upcoming',
  tv: 'tv',
  movie: 'movie',
  ova: 'ova',
  special: 'special',
} as const;

const MANGA_RANKINGS = {
  score: 'all',
  popularity: 'bypopularity',
  favorites: 'favorite',
  manga: 'manga',
  novels: 'novels',
  oneshots: 'oneshots',
  doujin: 'doujin',
  manhwa: 'manhwa',
  manhua: 'manhua',
} as const;

/** The keys of a map, as an enum the client can show. */
function keysOf<K extends string>(map: Readonly<Record<K, string>>) {
  return z.enum(Object.keys(map) as [K, ...K[]]);
}

const SEASONS = ['winter', 'spring', 'summer', 'fall'] as const;

/** The season in Japan, where they are defined. */
export function currentSeason(now: Date): { year: number; season: (typeof SEASONS)[number] } {
  const japan = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const season = SEASONS[Math.floor(japan.getUTCMonth() / 3)] ?? 'winter';
  return { year: japan.getUTCFullYear(), season };
}

export function registerListTools(server: McpServer, services: Services): void {
  registerReadTool(server, services, 'search_titles', {
    title: 'Search anime or manga',
    description:
      'Search MyAnimeList for anime or manga by title. "manga" also covers light novels, manhwa and manhua. Returns summaries with MyAnimeList IDs; get_title returns full details for one ID. There are no filters: rankings and seasons have their own tools.',
    inputSchema: z.object({
      type: titleTypeSchema.describe('Kind of title to search.'),
      // The limits of MyAnimeList, which refuses anything else.
      query: z
        .string()
        .trim()
        .min(3)
        .max(64)
        .describe(
          'Title in English, romanized Japanese or Japanese, from 3 to 64 characters. For shorter titles, use a longer alternative title.',
        ),
      ...listInput,
    }),
    outputSchema: listOutput,
    notFoundHint: 'Try another spelling of the title.',
    async run({ type, query, ...args }, mal, options) {
      const request = listQuery('SearchTitles', type, [], args, { q: query });
      return toList(type, args.page, await mal.getPublic(request, options));
    },
  });

  registerReadTool(server, services, 'get_anime_ranking', {
    title: 'Anime rankings',
    description:
      'List the top anime on MyAnimeList: best scored, most popular, most favorited, currently airing, upcoming, or the best scored of one format. Results are in ranking order.',
    inputSchema: z.object({
      ranking: keysOf(ANIME_RANKINGS)
        .default('score')
        .describe('Which ranking. "airing" is ordered by score and "upcoming" by popularity.'),
      ...listInput,
    }),
    outputSchema: listOutput,
    notFoundHint: 'Try a lower page.',
    async run({ ranking, ...args }, mal, options) {
      const params = { ranking_type: ANIME_RANKINGS[ranking] };
      const request = listQuery('AnimeRanking', 'anime', ['ranking'], args, params);
      return toList('anime', args.page, await mal.getPublic(request, options));
    },
  });

  registerReadTool(server, services, 'get_manga_ranking', {
    title: 'Manga rankings',
    description:
      'List the top manga on MyAnimeList: best scored, most popular, most favorited, or the best scored of one format, such as light novels or manhwa. Results are in ranking order.',
    inputSchema: z.object({
      ranking: keysOf(MANGA_RANKINGS)
        .default('score')
        .describe('Which ranking. "score", "popularity" and "favorites" mix every format.'),
      ...listInput,
    }),
    outputSchema: listOutput,
    notFoundHint: 'Try a lower page.',
    async run({ ranking, ...args }, mal, options) {
      const params = { ranking_type: MANGA_RANKINGS[ranking] };
      const request = listQuery('MangaRanking', 'manga', ['ranking'], args, params);
      return toList('manga', args.page, await mal.getPublic(request, options));
    },
  });

  registerReadTool(server, services, 'get_seasonal_anime', {
    title: 'Anime of a season',
    description:
      'List the anime of a season on MyAnimeList. It includes series that started earlier and were still airing: "season" in each result says when it started. Without year and season, the current one.',
    inputSchema: z.object({
      year: z.number().int().min(1917).max(2100).optional().describe('Year. Needs season too.'),
      season: z
        .enum(SEASONS)
        .optional()
        .describe('winter is January to March, spring April to June, and so on. Needs year too.'),
      sort: z
        .enum(['popularity', 'score'])
        .default('popularity')
        .describe('Order, from highest to lowest.'),
      ...listInput,
    }),
    outputSchema: listOutput.extend({ year: z.number().int(), season: z.enum(SEASONS) }),
    notFoundHint: 'MyAnimeList has no titles for that season yet, or never had any.',
    async run({ year, season, sort, ...args }, mal, options) {
      if ((year === undefined) !== (season === undefined)) {
        throw new ToolInputError('Give both year and season, or neither for the current season.');
      }
      const chosen =
        year !== undefined && season !== undefined ? { year, season } : currentSeason(new Date());
      const path = ['season', chosen.year, chosen.season];
      const params = { sort: sort === 'score' ? 'anime_score' : 'anime_num_list_users' };
      const request = listQuery('SeasonalAnime', 'anime', path, args, params);
      const page = toList('anime', args.page, await mal.getPublic(request, options));
      return { ...chosen, ...page };
    },
  });
}
