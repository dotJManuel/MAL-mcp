import { afterEach, describe, expect, it, vi } from 'vitest';

import { connect } from './harness.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const node = { id: 1, title: 'Cowboy Bebop', nsfw: 'white' };

describe('get_my_list', () => {
  it('reads the own list as the user, adult titles included, and never caches it', async () => {
    const t = await connect(() => ({
      data: [
        {
          node: { ...node, nsfw: 'black' },
          list_status: {
            status: 'plan_to_watch',
            score: 0,
            num_episodes_watched: 0,
            is_rewatching: false,
            priority: 2,
            tags: [],
            comments: 'x'.repeat(900),
          },
        },
      ],
      paging: { next: 'https://next.example' },
    }));
    const args = { type: 'anime', status: 'planned', sort: 'title', page: 2, per_page: 5 };
    const { data } = await t.call('get_my_list', args);
    expect(data).toEqual({
      page: 2,
      has_next_page: true,
      entries: [
        {
          title: {
            id: 1,
            type: 'anime',
            title: 'Cowboy Bebop',
            genres: [],
            is_adult: true,
            url: 'https://myanimelist.net/anime/1',
          },
          entry: {
            status: 'planned',
            progress: 0,
            is_repeating: false,
            priority: 2,
            comments: 'x'.repeat(500),
          },
        },
      ],
    });
    expect(t.requests[0]?.pathname).toBe('/v2/users/@me/animelist');
    expect(Object.fromEntries(t.requests[0]?.searchParams ?? [])).toMatchObject({
      status: 'plan_to_watch',
      sort: 'anime_title',
      limit: '5',
      offset: '5',
      nsfw: 'true',
    });
    await t.call('get_my_list', args);
    expect(t.requests).toHaveLength(2);
  });

  it('translates every status of manga', async () => {
    const t = await connect(() => ({ data: [], paging: {} }));
    for (const status of ['current', 'completed', 'on_hold', 'dropped', 'planned']) {
      await t.call('get_my_list', { type: 'manga', status });
    }
    expect(t.requests.map((url) => url.searchParams.get('status'))).toEqual([
      'reading',
      'completed',
      'on_hold',
      'dropped',
      'plan_to_read',
    ]);
    expect(t.requests[0]?.pathname).toBe('/v2/users/@me/mangalist');
  });
});

describe('get_my_list_entry', () => {
  it('tells an entry from a title that is not on the list', async () => {
    const list_status = {
      status: 'reading',
      num_chapters_read: 58,
      num_volumes_read: 11,
      score: 8,
    };
    const t = await connect(({ pathname }) =>
      pathname.endsWith('/2') ? { ...node, id: 2, my_list_status: list_status } : node,
    );
    expect((await t.call('get_my_list_entry', { type: 'manga', id: 2 })).data).toMatchObject({
      on_list: true,
      entry: { status: 'current', progress: 58, progress_volumes: 11, score: 8 },
    });
    const { data } = await t.call('get_my_list_entry', { type: 'anime', id: 1 });
    expect(data).toMatchObject({ on_list: false });
    expect(data).not.toHaveProperty('entry');
  });
});

describe('get_my_anime_suggestions', () => {
  it('asks as the user, and hides adult titles unless asked', async () => {
    const t = await connect(() => ({ data: [{ node }], paging: {} }));
    const { data } = await t.call('get_my_anime_suggestions', {});
    expect(data).toMatchObject({ has_next_page: false, results: [{ id: 1, type: 'anime' }] });
    expect(t.requests[0]?.pathname).toBe('/v2/anime/suggestions');
    expect(t.requests[0]?.searchParams.get('nsfw')).toBe('false');
    await t.call('get_my_anime_suggestions', { include_adult: true });
    expect(t.requests[1]?.searchParams.get('nsfw')).toBe('true');
  });
});
