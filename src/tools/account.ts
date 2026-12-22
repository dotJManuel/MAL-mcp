import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import type { UserQuery } from '../infra/mal-client.js';
import type { Services } from '../services.js';
import { registerReadTool } from './tool.js';

const rawProfileSchema = z.object({
  id: z.number(),
  name: z.string(),
  joined_at: z.string().optional(),
  anime_statistics: z
    .object({
      num_items: z.number().optional(),
      num_items_watching: z.number().optional(),
      num_items_completed: z.number().optional(),
      num_items_on_hold: z.number().optional(),
      num_items_dropped: z.number().optional(),
      num_items_plan_to_watch: z.number().optional(),
      num_episodes: z.number().optional(),
      num_times_rewatched: z.number().optional(),
      num_days_watched: z.number().optional(),
      mean_score: z.number().optional(),
    })
    .optional(),
});

// The API also gives gender, birthday and location, which nobody needs here.
const profileQuery: UserQuery<z.output<typeof rawProfileSchema>> = {
  name: 'GetMyProfile',
  path: ['users', '@me'],
  params: { fields: 'id,name,joined_at,anime_statistics' },
  schema: rawProfileSchema,
};

/** Tools about the signed-in user. Their data is never cached. */
export function registerAccountTools(server: McpServer, services: Services): void {
  registerReadTool(server, services, 'get_my_profile', {
    title: 'My profile',
    description:
      "Get the signed-in user's own MyAnimeList profile: username, join date and anime statistics. MyAnimeList gives no manga statistics, and no profiles of other users.",
    inputSchema: z.object({}),
    outputSchema: z.object({
      id: z.number().int(),
      name: z.string(),
      joined_at: z.string().optional(),
      url: z.string(),
      anime: z
        .object({
          total: z.number().int().optional(),
          watching: z.number().int().optional(),
          completed: z.number().int().optional(),
          on_hold: z.number().int().optional(),
          dropped: z.number().int().optional(),
          plan_to_watch: z.number().int().optional(),
          episodes_watched: z.number().int().optional(),
          times_rewatched: z.number().int().optional(),
          days_watched: z.number().optional(),
          mean_score: z.number().optional().describe("Average of the user's own scores, 1-10."),
        })
        .optional(),
    }),
    notFoundHint: 'The MyAnimeList account may have been deleted.',
    async run(_args, mal, options) {
      const {
        id,
        name,
        joined_at,
        anime_statistics: stats,
      } = await mal.getAsUser(profileQuery, options);
      return {
        id,
        name,
        joined_at,
        url: `https://myanimelist.net/profile/${encodeURIComponent(name)}`,
        anime: stats && {
          total: stats.num_items,
          watching: stats.num_items_watching,
          completed: stats.num_items_completed,
          on_hold: stats.num_items_on_hold,
          dropped: stats.num_items_dropped,
          plan_to_watch: stats.num_items_plan_to_watch,
          episodes_watched: stats.num_episodes,
          times_rewatched: stats.num_times_rewatched,
          days_watched: stats.num_days_watched,
          mean_score: stats.mean_score,
        },
      };
    },
  });
}
