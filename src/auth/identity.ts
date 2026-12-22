import * as z from 'zod/v4';

import type { MalGateway } from '../infra/mal-client.js';
import type { MalTokens } from './mal-oauth.js';

const meQuery = {
  name: 'SignIn',
  path: ['users', '@me'],
  params: { fields: 'id' },
  schema: z.object({ id: z.number().int().positive() }),
};

/** Asks MyAnimeList whose tokens these are. */
export async function identify(mal: MalGateway, tokens: MalTokens): Promise<string> {
  const getAccessToken = () => Promise.resolve(tokens.accessToken);
  const { id } = await mal.forUser({ id: 'login', getAccessToken }).getAsUser(meQuery);
  return id.toString();
}
