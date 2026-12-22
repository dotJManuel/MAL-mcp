import { describe, expect, it } from 'vitest';

import { connect } from './harness.js';

type Schema = Record<string, unknown>;

/** JSON Schema keywords some MCP clients (Gemini among them) reject or ignore. */
const UNSUPPORTED = [
  '$ref',
  '$defs',
  'oneOf',
  'anyOf',
  'allOf',
  'not',
  'const',
  'exclusiveMinimum',
  'exclusiveMaximum',
];

function* walk(schema: Schema, path: string): Generator<[string, Schema]> {
  yield [path, schema];
  for (const [key, child] of Object.entries((schema['properties'] ?? {}) as Schema)) {
    yield* walk(child as Schema, `${path}.${key}`);
  }
  if (schema['items'] !== undefined) yield* walk(schema['items'] as Schema, `${path}[]`);
}

const CHANGES = ['delete_my_list_entry', 'save_my_list_entry'];

describe('tool contracts', async () => {
  const { client } = await connect(() => ({}));
  const { tools } = await client.listTools();

  it('exposes exactly the planned tools', () => {
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'delete_my_list_entry',
      'get_anime_ranking',
      'get_manga_ranking',
      'get_my_anime_suggestions',
      'get_my_list',
      'get_my_list_entry',
      'get_my_profile',
      'get_seasonal_anime',
      'get_title',
      'save_my_list_entry',
      'search_titles',
    ]);
  });

  it.each(tools.map((tool) => [tool.name, tool] as const))('%s is portable', (name, tool) => {
    expect(name).toMatch(/^[a-z][a-z0-9_]{0,40}$/);
    expect(tool.title).toBeTruthy();
    expect(tool.description).toBeTruthy();
    expect(tool.description).not.toMatch(/claude|gemini|chatgpt|you must|always/i);
    expect(tool.outputSchema).toBeDefined();
    expect(tool.annotations).toMatchObject({
      readOnlyHint: !CHANGES.includes(name),
      destructiveHint: CHANGES.includes(name),
      idempotentHint: true,
      openWorldHint: true,
    });

    for (const [path, schema] of walk(tool.inputSchema, name)) {
      for (const keyword of UNSUPPORTED) expect(schema, path).not.toHaveProperty([keyword]);
      if (path !== name && !path.endsWith('[]')) {
        expect(schema['description'], `${path} needs a description`).toBeTruthy();
      }
    }
  });
});
