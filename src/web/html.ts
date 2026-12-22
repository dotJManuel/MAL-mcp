/** Markup that is safe to send. Only `html` makes it. */
export class Html {
  constructor(readonly markup: string) {}
}

export type Renderable = string | Html | readonly Html[];

/** Builds markup, escaping every interpolated string. */
export function html(strings: TemplateStringsArray, ...values: Renderable[]): Html {
  return new Html(
    strings.reduce((markup, text, index) => markup + render(values[index - 1] ?? '') + text),
  );
}

function render(value: Renderable): string {
  if (typeof value === 'string') return escapeHtml(value);
  if (value instanceof Html) return value.markup;
  return value.map((item) => item.markup).join('\n');
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0).toString()};`);
}
