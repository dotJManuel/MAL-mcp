import * as z from 'zod/v4';

import type { TitleType } from './title-model.js';

/** One name per status for both types: MyAnimeList calls them differently. */
export const LIST_STATUSES = ['current', 'completed', 'on_hold', 'dropped', 'planned'] as const;
type ListStatus = (typeof LIST_STATUSES)[number];
export const listStatusSchema = z.enum(LIST_STATUSES);

const STATUS_NAMES: Readonly<Record<TitleType, Partial<Record<ListStatus, string>>>> = {
  anime: { current: 'watching', planned: 'plan_to_watch' },
  manga: { current: 'reading', planned: 'plan_to_read' },
};

export const toMalStatus = (type: TitleType, status: ListStatus): string =>
  STATUS_NAMES[type][status] ?? status;

const fromMalStatus = (type: TitleType, status: string): string =>
  LIST_STATUSES.find((name) => toMalStatus(type, name) === status) ?? status;

/** Asked for one by one: MyAnimeList only gives the first few by itself. */
export const ENTRY_FIELDS: Readonly<Record<TitleType, string>> = {
  anime: '{priority,num_times_rewatched,rewatch_value,tags,comments}',
  manga: '{priority,num_times_reread,reread_value,tags,comments}',
};

export const rawEntrySchema = z.object({
  status: z.string().optional(),
  score: z.number().optional(),
  num_episodes_watched: z.number().optional(),
  num_chapters_read: z.number().optional(),
  num_volumes_read: z.number().optional(),
  is_rewatching: z.boolean().optional(),
  is_rereading: z.boolean().optional(),
  num_times_rewatched: z.number().optional(),
  num_times_reread: z.number().optional(),
  rewatch_value: z.number().optional(),
  reread_value: z.number().optional(),
  priority: z.number().optional(),
  tags: z.array(z.string()).optional(),
  comments: z.string().optional(),
  start_date: z.string().optional(),
  finish_date: z.string().optional(),
  updated_at: z.string().optional(),
});
export type RawEntry = z.output<typeof rawEntrySchema>;

/** An entry in the tools' own terms. Fields without a value are left out. */
export const listEntryOutput = z.object({
  status: z.string().optional().describe('current, completed, on_hold, dropped or planned.'),
  score: z.number().int().optional().describe('Score given by the user, 1-10.'),
  progress: z.number().int().describe('Episodes watched or chapters read.'),
  progress_volumes: z.number().int().optional().describe('Volumes read. Manga only.'),
  is_repeating: z.boolean().describe('Whether the user is watching or reading it again.'),
  repeats: z.number().int().optional().describe('Times watched or read again after the first.'),
  repeat_value: z.number().int().optional().describe('How likely the user is to repeat it, 1-5.'),
  priority: z.number().int().optional().describe('1 is medium and 2 is high. Low is left out.'),
  tags: z.array(z.string()).optional(),
  comments: z.string().optional().describe('Personal notes of the user.'),
  started: z.string().optional(),
  finished: z.string().optional(),
  updated_at: z.string().optional(),
});
export type ListEntry = z.output<typeof listEntryOutput>;

const some = (value: number | undefined) => (value === 0 ? undefined : value);

export function toListEntry(type: TitleType, raw: RawEntry): ListEntry {
  const isAnime = type === 'anime';
  return {
    status: raw.status === undefined ? undefined : fromMalStatus(type, raw.status),
    score: some(raw.score),
    progress: (isAnime ? raw.num_episodes_watched : raw.num_chapters_read) ?? 0,
    progress_volumes: isAnime ? undefined : some(raw.num_volumes_read),
    is_repeating: (isAnime ? raw.is_rewatching : raw.is_rereading) ?? false,
    repeats: some(isAnime ? raw.num_times_rewatched : raw.num_times_reread),
    repeat_value: some(isAnime ? raw.rewatch_value : raw.reread_value),
    priority: some(raw.priority),
    tags: raw.tags?.length ? raw.tags : undefined,
    comments: raw.comments === '' ? undefined : raw.comments,
    started: raw.start_date,
    finished: raw.finish_date,
    updated_at: raw.updated_at,
  };
}
