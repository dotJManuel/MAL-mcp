import * as z from 'zod/v4';

export const titleTypeSchema = z.enum(['anime', 'manga']);
export type TitleType = z.output<typeof titleTypeSchema>;

const COMMON_FIELDS =
  'alternative_titles,media_type,status,start_date,mean,rank,popularity,num_list_users,genres,nsfw';

/** What to ask for to fill a summary. MyAnimeList leaves out anything not asked for. */
export const SUMMARY_FIELDS: Readonly<Record<TitleType, string>> = {
  anime: `${COMMON_FIELDS},num_episodes,start_season`,
  manga: `${COMMON_FIELDS},num_volumes,num_chapters`,
};

// Fields without a value are absent. Enum-like ones stay as strings, so that a
// new value on MyAnimeList does not break anything.
export const rawTitleSchema = z.object({
  id: z.number(),
  title: z.string(),
  alternative_titles: z
    .object({
      synonyms: z.array(z.string()).optional(),
      en: z.string().optional(),
      ja: z.string().optional(),
    })
    .optional(),
  media_type: z.string().optional(),
  status: z.string().optional(),
  start_date: z.string().optional(),
  mean: z.number().optional(),
  rank: z.number().optional(),
  popularity: z.number().optional(),
  num_list_users: z.number().optional(),
  genres: z.array(z.object({ name: z.string() })).optional(),
  nsfw: z.string().optional(),
  num_episodes: z.number().optional(),
  start_season: z.object({ year: z.number(), season: z.string() }).optional(),
  num_volumes: z.number().optional(),
  num_chapters: z.number().optional(),
});
export type RawTitle = z.output<typeof rawTitleSchema>;

export const titleSummarySchema = z.object({
  id: z.number().int().describe('MyAnimeList ID. Anime and manga are numbered separately.'),
  type: titleTypeSchema,
  title: z.string().describe('Main title, usually romanized.'),
  title_english: z.string().optional(),
  title_native: z.string().optional().describe('Title in its original language.'),
  format: z.string().optional().describe('E.g. tv, movie, ova, manga, light_novel or manhwa.'),
  status: z.string().optional(),
  start_date: z.string().optional().describe('As much as is known: 2024-05-01, 2024-05 or 2024.'),
  season: z.string().optional().describe('Season in which it started, e.g. fall 2023.'),
  episodes: z.number().int().optional(),
  volumes: z.number().int().optional(),
  chapters: z.number().int().optional(),
  score: z.number().optional().describe('Average score, 1-10.'),
  score_rank: z.number().int().optional().describe('Position by score among its type.'),
  popularity_rank: z.number().int().optional().describe('Position by popularity among its type.'),
  members: z.number().int().optional().describe('Number of users with it on their list.'),
  genres: z.array(z.string()).describe('Genres, themes and demographics.'),
  is_adult: z.boolean().describe('Marked as possibly not safe for work.'),
  url: z.string(),
});

export function toTitleSummary(type: TitleType, raw: RawTitle): z.input<typeof titleSummarySchema> {
  return {
    id: raw.id,
    type,
    title: raw.title,
    title_english: known(raw.alternative_titles?.en),
    title_native: known(raw.alternative_titles?.ja),
    format: raw.media_type,
    status: raw.status,
    start_date: raw.start_date,
    season: raw.start_season && `${raw.start_season.season} ${raw.start_season.year.toString()}`,
    episodes: known(raw.num_episodes),
    volumes: known(raw.num_volumes),
    chapters: known(raw.num_chapters),
    score: raw.mean,
    score_rank: raw.rank,
    popularity_rank: raw.popularity,
    members: raw.num_list_users,
    genres: (raw.genres ?? []).map(({ name }) => name),
    is_adult: isAdult(raw),
    url: `https://myanimelist.net/${type}/${raw.id.toString()}`,
  };
}

export function isAdult({ nsfw }: { readonly nsfw?: string | undefined }): boolean {
  return nsfw !== undefined && nsfw !== 'white';
}

/** MyAnimeList sends 0 and empty text for what it does not know. */
export function known<T extends string | number>(value: T | undefined): T | undefined {
  return value === 0 || value === '' ? undefined : value;
}
