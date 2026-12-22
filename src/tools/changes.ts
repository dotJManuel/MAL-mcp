import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { MalError } from '../infra/errors.js';
import type { Services } from '../services.js';
import {
  listStatusSchema,
  rawEntrySchema,
  toListEntry,
  toMalStatus,
  type ListEntry,
  type RawEntry,
} from './list-model.js';
import { currentEntryQuery, entryKey, TITLE_HINT } from './my-list.js';
import type { TitleType } from './title-model.js';
import { ToolInputError } from './tool.js';
import { registerWriteTool } from './write-tool.js';

const count = (max: number) => z.number().int().min(0).max(max).optional();

const entryInput = {
  status: listStatusSchema
    .optional()
    .describe('current means watching or reading. Required if the title is not on the list yet.'),
  score: count(10).describe('1-10. 0 removes the score.'),
  progress: count(100_000).describe('Total episodes watched or chapters read so far.'),
  progress_volumes: count(100_000).describe('Total volumes read so far. Manga only.'),
  is_repeating: z.boolean().optional().describe('Whether it is being watched or read again.'),
  repeats: count(1000).describe('Times watched or read again after the first.'),
  priority: count(2).describe('0 is low, 1 is medium and 2 is high.'),
  tags: z
    // MyAnimeList takes them as one text, separated by commas.
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(100)
        .regex(/^[^,]*$/),
    )
    .max(50)
    .optional()
    .describe('Replaces the existing tags; an empty list removes them. Without commas.'),
  comments: z
    .string()
    .max(2000)
    .optional()
    .describe('Personal notes. Replaces the existing ones; an empty text removes them.'),
};
type Wanted = z.output<z.ZodObject<typeof entryInput>>;
type Field = keyof Wanted;
const FIELDS = Object.keys(entryInput) as Field[];

type Value = string | number | boolean | string[] | undefined;

/** What a field without a value stands for. */
const BLANK: Readonly<Partial<Record<keyof ListEntry, Value>>> = {
  score: 0,
  progress: 0,
  progress_volumes: 0,
  is_repeating: false,
  repeats: 0,
  priority: 0,
  tags: [],
  comments: '',
};
const valueOf = (entry: Partial<ListEntry>, field: keyof ListEntry): Value =>
  entry[field] ?? BLANK[field];
/** The order of tags means nothing. */
const same = (a: Value, b: Value) =>
  Array.isArray(a) && Array.isArray(b)
    ? JSON.stringify(a.toSorted()) === JSON.stringify(b.toSorted())
    : a === b;

/** What MyAnimeList calls each field in a request. One differs in its answers. */
const FORM_NAMES: Readonly<Record<TitleType, Readonly<Partial<Record<Field, string>>>>> = {
  anime: {
    progress: 'num_watched_episodes',
    is_repeating: 'is_rewatching',
    repeats: 'num_times_rewatched',
  },
  manga: {
    progress: 'num_chapters_read',
    progress_volumes: 'num_volumes_read',
    is_repeating: 'is_rereading',
    repeats: 'num_times_reread',
  },
};

const ANSWER_NAMES: typeof FORM_NAMES = {
  ...FORM_NAMES,
  anime: { ...FORM_NAMES.anime, progress: 'num_episodes_watched' },
};

function toForm(type: TitleType, wanted: Wanted, fields: readonly Field[]) {
  return Object.fromEntries(
    fields.map((field) => {
      const value =
        field === 'status' && wanted.status !== undefined
          ? toMalStatus(type, wanted.status)
          : (wanted[field] ?? '').toString();
      return [FORM_NAMES[type][field] ?? field, value];
    }),
  );
}

/**
 * One line for the short values and one for the texts: Claude Code only shows
 * three lines of a question, title included, and cuts each to the window.
 */
function layOut(items: readonly (readonly [field: string, text: string])[]): string {
  const isText = (field: string) => field === 'tags' || field === 'comments';
  return [items.filter(([field]) => !isText(field)), items.filter(([field]) => isText(field))]
    .filter((line) => line.length > 0)
    .map((line) => line.map(([field, text]) => `${field}: ${text}`).join(' · '))
    .join('\n');
}

function show(field: keyof ListEntry, value: Value): string {
  if (value === undefined || value === '' || (field === 'score' && value === 0)) return 'none';
  if (Array.isArray(value))
    return value.length === 0 ? 'none' : value.map((tag) => JSON.stringify(tag)).join(', ');
  if (typeof value !== 'string' || field !== 'comments') return value.toString();
  return JSON.stringify(value.length > 300 ? `${value.slice(0, 300)}…` : value);
}

/** Only what differs from a blank entry. */
function describe(entry: ListEntry): string {
  const fields = (Object.keys(entry) as (keyof ListEntry)[])
    .filter((field) => field !== 'updated_at' && entry[field] !== undefined)
    .filter((field) => !same(entry[field], BLANK[field]));
  return layOut(fields.map((field) => [field, show(field, entry[field])] as const));
}

const readEntry = (type: TitleType, raw: RawEntry | undefined): Partial<ListEntry> =>
  raw === undefined ? {} : toListEntry(type, raw);

/** Tools that modify the user's list. Each change is confirmed by the user. */
export function registerChangeTools(server: McpServer, services: Services): void {
  registerWriteTool(server, services, 'save_my_list_entry', {
    title: 'Save to my list',
    description:
      "Add an anime or manga to the signed-in user's list on MyAnimeList, or update its entry: status, score, progress, tags and notes. Fields left out keep their value. Start and finish dates cannot be set.",
    inputSchema: z.object({ ...entryKey, ...entryInput }),
    destructive: true,
    notFoundHint: TITLE_HINT,
    async plan({ type, id, ...wanted }, mal, options) {
      if (wanted.progress_volumes !== undefined && type !== 'manga') {
        throw new ToolInputError('progress_volumes only applies to manga.');
      }
      const raw = await mal.getAsUser(currentEntryQuery(type, id), options);
      const title = `"${raw.title}" (${type})`;
      const isNew = raw.my_list_status === undefined;
      const current = readEntry(type, raw.my_list_status);
      if (isNew && wanted.status === undefined) {
        throw new ToolInputError(`${title} is not on the list yet, so it needs a status.`);
      }
      const changed = FIELDS.filter(
        (field) => wanted[field] !== undefined && !same(wanted[field], valueOf(current, field)),
      );
      if (changed.length === 0) {
        return { kind: 'unchanged', summary: `${title} already has these values.` };
      }

      const lines = changed.map((field) => {
        const value = show(field, wanted[field]);
        return [
          field,
          isNew ? value : `${show(field, valueOf(current, field))} → ${value}`,
        ] as const;
      });
      return {
        kind: 'change',
        summary: `${isNew ? 'Add' : 'Update'} ${title} ${isNew ? 'to' : 'on'} your MyAnimeList list:\n${layOut(lines)}`,
        before: raw.my_list_status ?? null,
        async apply() {
          const answer = await mal.changeAsUser(
            {
              name: 'SaveMyEntry',
              method: 'PATCH',
              path: [type, id, 'my_list_status'],
              form: toForm(type, wanted, changed),
              schema: rawEntrySchema,
            },
            options,
          );
          const saved = toListEntry(type, answer);
          // It may adjust what it is given. Fields its answer leaves out are unknown.
          const adjusted = changed.filter(
            (field) =>
              (ANSWER_NAMES[type][field] ?? field) in answer &&
              !same(wanted[field], valueOf(saved, field)),
          );
          const note =
            adjusted.length > 0 ? ` MyAnimeList did not keep as sent: ${adjusted.join(', ')}.` : '';
          return `Saved ${title}.${note} The entry is now:\n${describe(saved)}`;
        },
      };
    },
  });

  registerWriteTool(server, services, 'delete_my_list_entry', {
    title: 'Delete from my list',
    description:
      "Remove an anime or manga from the signed-in user's list on MyAnimeList, along with its score, progress, dates and notes. It cannot be undone.",
    inputSchema: z.object(entryKey),
    destructive: true,
    notFoundHint: TITLE_HINT,
    async plan({ type, id }, mal, options) {
      const raw = await mal.getAsUser(currentEntryQuery(type, id), options);
      const title = `"${raw.title}" (${type})`;
      const entry = raw.my_list_status;
      if (entry === undefined) {
        return { kind: 'unchanged', summary: `${title} is not on the list.` };
      }
      return {
        kind: 'change',
        summary: `Delete ${title} from your MyAnimeList list. This cannot be undone. It will lose:\n${describe(toListEntry(type, entry))}`,
        before: entry,
        async apply() {
          try {
            await mal.changeAsUser(
              {
                name: 'DeleteMyEntry',
                method: 'DELETE',
                path: [type, id, 'my_list_status'],
                schema: z.unknown(),
              },
              options,
            );
          } catch (error) {
            // Someone else removed it just now, which is what was asked for.
            if (!(error instanceof MalError) || error.kind !== 'not_found') throw error;
          }
          return `Deleted ${title} from the list.`;
        },
      };
    },
  });
}
