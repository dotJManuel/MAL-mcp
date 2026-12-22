import { afterEach, describe, expect, it, vi } from 'vitest';

import { connect, type Change } from './harness.js';

const rawEntry = {
  status: 'watching',
  score: 0,
  num_episodes_watched: 5,
  is_rewatching: false,
  updated_at: '2026-12-21T23:32:07+00:00',
  start_date: '2026-10-03',
  priority: 0,
  num_times_rewatched: 0,
  tags: ['space', 'jazz'],
  comments: 'good',
};
type Entry = Partial<typeof rawEntry>;

/** A MyAnimeList account with one title, which changes when told to. */
function account(entry: Entry | null = {}, maxEpisodes = 26) {
  const state = {
    entry: entry === null ? undefined : ({ ...rawEntry, ...entry } as Entry),
    fail: undefined as (() => Response) | undefined,
  };
  const respond = (_url: URL, change?: Change): unknown => {
    if (!change) return { id: 1, title: 'Cowboy Bebop', my_list_status: state.entry };
    if (state.fail) return state.fail();
    if (change.method === 'DELETE') {
      state.entry = undefined;
      return [];
    }
    const { status, score, num_watched_episodes: watched, tags, comments } = change.form;
    state.entry = {
      ...(state.entry ?? { ...rawEntry, num_episodes_watched: 0, tags: [], comments: '' }),
      ...(status !== undefined && { status }),
      ...(score !== undefined && { score: Number(score) }),
      ...(watched !== undefined && {
        num_episodes_watched: Math.min(Number(watched), maxEpisodes),
      }),
      ...(tags !== undefined && { tags: tags === '' ? [] : tags.split(',') }),
      ...(comments !== undefined && { comments }),
    };
    return state.entry;
  };
  return { state, respond };
}

const SAVE = 'save_my_list_entry';
const DELETE = 'delete_my_list_entry';
const anime = { type: 'anime', id: 1 };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('changes in apps that cannot ask the user', () => {
  it('changes nothing until the code comes back, and sends only what differs', async () => {
    const t = await connect(account().respond);
    const args = { ...anime, status: 'completed', score: 9, progress: 5, tags: ['jazz', 'space'] };

    const first = await t.call(SAVE, args);
    expect(first.data).toMatchObject({ outcome: 'needs_confirmation' });
    expect(first.data?.['summary']).toBe(
      'Update "Cowboy Bebop" (anime) on your MyAnimeList list:\nstatus: current → completed · score: none → 9',
    );
    expect(t.changes).toEqual([]);

    const confirmation = first.data?.['confirmation'];
    const second = await t.call(SAVE, { ...args, confirmation });
    expect(second.data).toMatchObject({ outcome: 'done' });
    expect(second.data?.['summary']).toContain('status: completed · score: 9 · progress: 5');
    expect(second.data?.['summary']).not.toContain('did not keep');
    expect(t.changes).toEqual([
      {
        method: 'PATCH',
        path: '/v2/anime/1/my_list_status',
        form: { status: 'completed', score: '9' },
      },
    ]);

    const third = await t.call(SAVE, { ...args, confirmation });
    expect(third.data).toMatchObject({ outcome: 'unchanged' });
    expect(t.changes).toHaveLength(1);
  });

  it("uses MyAnimeList's names for each type", async () => {
    const t = await connect((_url, change) =>
      change ? { status: 'reading' } : { id: 2, title: 'Berserk' },
    );
    const args = {
      type: 'manga',
      id: 2,
      status: 'current',
      progress: 10,
      progress_volumes: 1,
      is_repeating: true,
      repeats: 2,
      priority: 1,
      tags: ['dark', 'epic'],
    };
    const { data } = await t.call(SAVE, args);
    expect(data?.['summary']).toContain('Add "Berserk" (manga) to your');
    await t.call(SAVE, { ...args, confirmation: data?.['confirmation'] });
    expect(t.changes[0]).toEqual({
      method: 'PATCH',
      path: '/v2/manga/2/my_list_status',
      form: {
        status: 'reading',
        num_chapters_read: '10',
        num_volumes_read: '1',
        is_rereading: 'true',
        num_times_reread: '2',
        priority: '1',
        tags: 'dark,epic',
      },
    });
  });

  it('shows everything on three lines, whatever the texts contain', async () => {
    const t = await connect(account().respond);
    const args = { ...anime, score: 9, tags: ['x\nscore: 1'], comments: 'a\nb' };
    const { data } = await t.call(SAVE, args);
    expect(String(data?.['summary']).split('\n')).toEqual([
      'Update "Cowboy Bebop" (anime) on your MyAnimeList list:',
      'score: none → 9',
      'tags: "space", "jazz" → "x\\nscore: 1" · comments: "good" → "a\\nb"',
    ]);
  });

  it('clears fields, and says what MyAnimeList did not keep', async () => {
    const t = await connect(account({ score: 8 }).respond);
    const args = { ...anime, score: 0, progress: 99, tags: [], comments: '' };
    const { data } = await t.call(SAVE, args);
    expect(data?.['summary']).toMatch(/score: 8 → none[^]*tags: .+ → none[^]*"good" → none/);
    const done = await t.call(SAVE, { ...args, confirmation: data?.['confirmation'] });
    expect(t.changes[0]?.form).toEqual({
      score: '0',
      num_watched_episodes: '99',
      tags: '',
      comments: '',
    });
    expect(done.data?.['summary']).toContain('did not keep as sent: progress.');
  });

  it('asks again if the arguments, the tool or the entry are not the confirmed ones', async () => {
    const { state, respond } = account();
    const t = await connect(respond);
    const { data } = await t.call(SAVE, { ...anime, score: 9 });
    const confirmation = data?.['confirmation'];

    const attempts = [
      [SAVE, { ...anime, score: 1, confirmation }],
      [SAVE, { ...anime, id: 2, score: 9, confirmation }],
      [DELETE, { ...anime, confirmation }],
      [SAVE, { ...anime, score: 9, confirmation: 'yes' }],
    ] as const;
    for (const [tool, args] of attempts) {
      expect((await t.call(tool, args)).data).toMatchObject({ outcome: 'needs_confirmation' });
    }
    state.entry = { ...rawEntry, comments: 'edited meanwhile' };
    const late = await t.call(SAVE, { ...anime, score: 9, confirmation });
    expect(late.data).toMatchObject({ outcome: 'needs_confirmation' });
    expect(t.changes).toEqual([]);
  });

  it('shows what a deletion loses', async () => {
    const { state, respond } = account({ score: 8 });
    const t = await connect(respond);
    const first = await t.call(DELETE, anime);
    expect(first.data?.['summary']).toMatch(/cannot be undone[^]*score: 8[^]*comments: "good"/);

    const confirmation = first.data?.['confirmation'];
    const done = await t.call(DELETE, { ...anime, confirmation });
    expect(done.data).toMatchObject({ outcome: 'done' });
    expect(state.entry).toBeUndefined();
    expect(t.changes).toEqual([{ method: 'DELETE', path: '/v2/anime/1/my_list_status', form: {} }]);
    expect((await t.call(DELETE, { ...anime, confirmation })).data).toMatchObject({
      outcome: 'unchanged',
    });
  });

  it('accepts that an entry was already gone', async () => {
    const { state, respond } = account();
    const t = await connect(respond);
    const { data } = await t.call(DELETE, anime);
    state.fail = () => Response.json({ error: 'not_found' }, { status: 404 });
    const done = await t.call(DELETE, { ...anime, confirmation: data?.['confirmation'] });
    expect(done.data).toMatchObject({ outcome: 'done' });
  });

  it('does not claim that a failed change was not made, nor repeats it', async () => {
    const { state, respond } = account();
    const t = await connect(respond);
    const { data } = await t.call(DELETE, anime);
    state.fail = () => new Response('<html>', { status: 502 });
    const failed = await t.call(DELETE, { ...anime, confirmation: data?.['confirmation'] });
    expect(failed.isError).toBe(true);
    expect(failed.text).toContain('may or may not have been made');
    expect(t.changes).toHaveLength(1);
  });

  it.each([
    ['a new title without a status', null, { score: 8 }, /needs a status/],
    ['volumes for an anime', {}, { progress_volumes: 2 }, /only applies to manga/],
    ['a score over 10', {}, { score: 11 }, /validation/i],
    ['a tag with a comma', {}, { tags: ['a,b'] }, /validation/i],
  ])('rejects %s', async (_label, entry, args, message) => {
    const t = await connect(account(entry).respond);
    const result = await t.call(SAVE, { ...anime, ...args });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(message);
    expect(t.changes).toEqual([]);
  });
});

describe('changes in apps that can ask the user', () => {
  const args = { ...anime, score: 9 };
  const accept = { action: 'accept', content: { confirm: true } } as const;

  it('shows the change and makes it once accepted', async () => {
    const { state, respond } = account();
    const t = await connect(respond, { answers: [accept] });
    expect((await t.call(SAVE, args)).data).toMatchObject({ outcome: 'done' });
    expect(t.questions).toHaveLength(1);
    expect(t.questions[0]).toContain('score: none → 9');
    expect(state.entry?.score).toBe(9);
  });

  it.each([
    { action: 'decline' },
    { action: 'cancel' },
    { action: 'accept', content: { confirm: false } },
  ] as const)('changes nothing on $action', async (answer) => {
    const t = await connect(account().respond, { answers: [answer] });
    expect((await t.call(SAVE, args)).data).toMatchObject({ outcome: 'declined' });
    expect(t.changes).toEqual([]);
  });

  it('ignores a code in the arguments: only the user can confirm', async () => {
    const { data } = await (await connect(account().respond)).call(SAVE, args);
    vi.restoreAllMocks();
    const t = await connect(account().respond, { answers: [{ action: 'decline' }] });
    const result = await t.call(SAVE, { ...args, confirmation: data?.['confirmation'] });
    expect(result.data).toMatchObject({ outcome: 'declined' });
    expect(t.questions).toHaveLength(1);
  });

  it('asks again if the entry changes while the user decides', async () => {
    const { state, respond } = account();
    const t = await connect(respond, {
      answers: [accept, accept],
      onQuestion: (count) => {
        if (count === 1) state.entry = { ...rawEntry, score: 4 };
      },
    });
    expect((await t.call(SAVE, args)).data).toMatchObject({ outcome: 'done' });
    expect(t.questions[1]).toContain('score: 4 → 9');
    expect(t.changes).toHaveLength(1);
  });
});
