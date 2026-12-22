import { afterEach, describe, expect, it, vi } from 'vitest';

import { currentSeason } from '../../src/tools/lists.js';
import { connect } from './harness.js';

const anime = {
  id: 52991,
  title: 'Sousou no Frieren',
  main_picture: { medium: 'https://cdn.example/1.jpg' },
  alternative_titles: { synonyms: ['Frieren The Slayer'], en: 'Frieren', ja: '' },
  media_type: 'tv',
  status: 'finished_airing',
  start_date: '2023-09-29',
  mean: 9.24,
  rank: 1,
  popularity: 95,
  num_list_users: 1000,
  genres: [{ id: 2, name: 'Adventure' }],
  nsfw: 'white',
  num_episodes: 28,
  start_season: { year: 2023, season: 'fall' },
};
const page = (next?: string) => ({ data: [{ node: anime }], paging: next ? { next } : {} });
const summary = {
  id: 52991,
  type: 'anime',
  title: 'Sousou no Frieren',
  title_english: 'Frieren',
  format: 'tv',
  status: 'finished_airing',
  start_date: '2023-09-29',
  season: 'fall 2023',
  episodes: 28,
  score: 9.24,
  score_rank: 1,
  popularity_rank: 95,
  members: 1000,
  genres: ['Adventure'],
  is_adult: false,
  url: 'https://myanimelist.net/anime/52991',
};

const related = (id: number, relation_type: string, nsfw = 'white') => ({
  node: { id, title: `Title ${id.toString()}`, media_type: 'tv', nsfw },
  relation_type,
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('lists', () => {
  it('searches a page, hiding adult titles unless asked', async () => {
    const t = await connect(() => page('https://next.example'));
    const args = { type: 'anime', query: '  frieren ', page: 3, per_page: 5 };
    const result = await t.call('search_titles', args);
    expect(result.data).toEqual({ page: 3, has_next_page: true, results: [summary] });
    expect(JSON.parse(result.text)).toEqual(result.data);

    const url = t.requests[0];
    expect(url?.pathname).toBe('/v2/anime');
    expect(Object.fromEntries(url?.searchParams ?? [])).toMatchObject({
      q: 'frieren',
      limit: '5',
      offset: '10',
      nsfw: 'false',
    });
    await t.call('search_titles', { ...args, include_adult: true });
    expect(t.requests[1]?.searchParams.get('nsfw')).toBe('true');
  });

  it('leaves out what MyAnimeList does not know', async () => {
    const node = { id: 2, title: 'Berserk', num_volumes: 0, num_chapters: 0 };
    const t = await connect(() => ({ data: [{ node }], paging: {} }));
    const { data } = await t.call('search_titles', { type: 'manga', query: 'berserk' });
    expect(data).toEqual({
      page: 1,
      has_next_page: false,
      results: [
        {
          id: 2,
          type: 'manga',
          title: 'Berserk',
          genres: [],
          is_adult: false,
          url: 'https://myanimelist.net/manga/2',
        },
      ],
    });
  });

  it.each([
    ['get_anime_ranking', {}, '/v2/anime/ranking', 'all'],
    ['get_anime_ranking', { ranking: 'popularity' }, '/v2/anime/ranking', 'bypopularity'],
    ['get_manga_ranking', { ranking: 'manhwa' }, '/v2/manga/ranking', 'manhwa'],
  ])('%s %j', async (name, args, path, type) => {
    const t = await connect(() => page());
    expect((await t.call(name, args)).isError).toBe(false);
    expect(t.requests[0]?.pathname).toBe(path);
    expect(t.requests[0]?.searchParams.get('ranking_type')).toBe(type);
  });

  it('lists a season, the current one by default', async () => {
    const t = await connect(() => page());
    const chosen = { year: 2024, season: 'spring' };
    const { data } = await t.call('get_seasonal_anime', { ...chosen, sort: 'score' });
    expect(data).toEqual({ ...chosen, page: 1, has_next_page: false, results: [summary] });
    expect(t.requests[0]?.pathname).toBe('/v2/anime/season/2024/spring');
    expect(t.requests[0]?.searchParams.get('sort')).toBe('anime_score');

    vi.useFakeTimers({ now: new Date('2026-12-31T16:00:00Z'), toFake: ['Date'] });
    // Already January in Japan.
    expect((await t.call('get_seasonal_anime', {})).data).toMatchObject({
      year: 2027,
      season: 'winter',
    });

    const half = await t.call('get_seasonal_anime', { year: 2024 });
    expect(half).toMatchObject({ isError: true, text: expect.stringContaining('both') as string });
    expect(t.requests).toHaveLength(2);
  });

  it('knows the season of every month', () => {
    const seasons = Array.from(
      { length: 12 },
      (_, month) => currentSeason(new Date(Date.UTC(2026, month, 15))).season,
    );
    expect(seasons).toEqual(
      ['winter', 'spring', 'summer', 'fall'].flatMap((season) => [season, season, season]),
    );
  });

  it.each([
    ['search_titles', { type: 'anime', query: ' ab ' }],
    ['search_titles', { type: 'anime', query: 'a'.repeat(65) }],
    ['search_titles', { query: 'naruto' }],
    ['get_anime_ranking', { ranking: 'manhwa' }],
    ['get_manga_ranking', { per_page: 51 }],
    ['get_title', { type: 'anime', id: 0 }],
  ])('refuses %s %j without calling MyAnimeList', async (name, args) => {
    const t = await connect(() => page());
    const refused = await t.call(name, args).then(
      ({ isError }) => isError,
      () => true,
    );
    expect(refused).toBe(true);
    expect(t.requests).toEqual([]);
  });
});

describe('get_title', () => {
  it('returns the details of an anime, the closest relations first', async () => {
    const t = await connect(() => ({
      ...anime,
      synopsis: 'x'.repeat(3000),
      background: '',
      end_date: '2024-03-22',
      num_scoring_users: 900,
      source: 'manga',
      rating: 'pg_13',
      broadcast: { day_of_the_week: 'friday', start_time: '23:00' },
      studios: [{ id: 11, name: 'Madhouse' }],
      average_episode_duration: 1470,
      related_anime: [
        ...Array.from({ length: 16 }, (_, i) => related(100 + i, 'other')),
        related(1, 'side_story'),
        related(2, 'sequel'),
        related(3, 'prequel', 'gray'),
      ],
      recommendations: [
        { node: { id: 4, title: 'Adult', nsfw: 'black' } },
        ...Array.from({ length: 9 }, (_, i) => ({ node: { id: 10 + i, title: 'Similar' } })),
      ],
    }));
    const { data } = await t.call('get_title', { type: 'anime', id: 52991 });
    expect(data).toMatchObject({
      ...summary,
      synonyms: ['Frieren The Slayer'],
      synopsis: `${'x'.repeat(2000)}… [truncated]`,
      end_date: '2024-03-22',
      scored_by: 900,
      source: 'manga',
      age_rating: 'pg_13',
      episode_minutes: 25,
      broadcast: 'friday 23:00',
      studios: ['Madhouse'],
      relations_total: 18,
    });
    expect(data).not.toHaveProperty('background');
    expect(data?.['relations']).toHaveLength(15);
    expect((data?.['relations'] as unknown[]).slice(0, 2)).toEqual([
      { id: 2, title: 'Title 2', format: 'tv', relation: 'sequel' },
      { id: 1, title: 'Title 1', format: 'tv', relation: 'side_story' },
    ]);
    expect((data?.['recommendations'] as { id: number }[]).map(({ id }) => id)).toEqual([
      10, 11, 12, 13, 14, 15,
    ]);
  });

  it('returns the details of a manga', async () => {
    const t = await connect(() => ({
      id: 2,
      title: 'Berserk',
      nsfw: 'gray',
      authors: [
        { node: { id: 1868, first_name: 'Kentarou', last_name: 'Miura' }, role: 'Story & Art' },
        { node: { id: 49592, first_name: '', last_name: 'Studio Gaga' }, role: 'Art' },
      ],
      serialization: [{ node: { id: 1, name: 'Young Animal' } }],
      related_manga: [related(5, 'spin_off', 'gray')],
    }));
    expect((await t.call('get_title', { type: 'manga', id: 2 })).data).toEqual({
      id: 2,
      type: 'manga',
      title: 'Berserk',
      genres: [],
      is_adult: true,
      url: 'https://myanimelist.net/manga/2',
      synonyms: [],
      authors: [
        { name: 'Kentarou Miura', role: 'Story & Art' },
        { name: 'Studio Gaga', role: 'Art' },
      ],
      serialized_in: ['Young Animal'],
      relations: [{ id: 5, title: 'Title 5', format: 'tv', relation: 'spin_off' }],
      relations_total: 1,
      recommendations: [],
    });
    expect(t.requests[0]?.pathname).toBe('/v2/manga/2');
  });

  it.each([
    [404, 'Check that type matches'],
    [403, 'available again in 60 s'],
    [400, 'rejected the request: invalid'],
  ])('explains a %i', async (status, text) => {
    const t = await connect(() => Response.json({ error: 'x', message: 'invalid' }, { status }));
    expect(await t.call('get_title', { type: 'anime', id: 1 })).toMatchObject({
      isError: true,
      text: expect.stringContaining(text) as string,
    });
  });

  it('does not expose unexpected failures', async () => {
    const t = await connect(() => ({ id: 'secret-detail' }));
    const { isError, text } = await t.call('get_title', { type: 'anime', id: 1 });
    expect(isError).toBe(true);
    expect(text).toBe('MyAnimeList returned unexpected data.');
  });
});

describe('get_my_profile', () => {
  it('returns only what is useful, and never from the cache', async () => {
    const t = await connect(() => ({
      id: 7,
      name: 'some user',
      gender: 'x',
      location: 'secret-place',
      joined_at: '2020-01-02T03:04:05+00:00',
      anime_statistics: { num_items: 3, num_items_watching: 1, mean_score: 7.5, num_days: 9 },
    }));
    for (let i = 0; i < 2; i += 1) {
      expect((await t.call('get_my_profile', {})).data).toEqual({
        id: 7,
        name: 'some user',
        joined_at: '2020-01-02T03:04:05+00:00',
        url: 'https://myanimelist.net/profile/some%20user',
        anime: { total: 3, watching: 1, mean_score: 7.5 },
      });
    }
    expect(t.requests).toHaveLength(2);
    expect(t.requests[0]?.pathname).toBe('/v2/users/@me');
  });
});
