import * as z from 'zod/v4';

import type { MalGateway } from '../infra/mal-client.js';
import type { MalTokens } from './mal-oauth.js';

const meQuery = {
  name: 'SignIn',
  path: ['users', '@me'],
  params: { fields: 'id,name' },
  schema: z.object({ id: z.number().int().positive(), name: z.string() }),
};

export interface Identity {
  readonly userId: string;
  readonly name: string;
}

/** Asks MyAnimeList whose tokens these are. */
export async function identify(mal: MalGateway, tokens: MalTokens): Promise<Identity> {
  // Nobody is known yet. An ID of its own keeps sign-ins from sharing one
  // person's pace, which would make them wait for each other.
  const id = `login:${crypto.randomUUID()}`;
  const getAccessToken = () => Promise.resolve(tokens.accessToken);
  const me = await mal.forUser({ id, getAccessToken }).getAsUser(meQuery);
  return { userId: me.id.toString(), name: me.name };
}
