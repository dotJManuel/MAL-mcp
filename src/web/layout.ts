import { html, Html } from './html.js';

export type Language = 'en' | 'es';

const STYLE = new Html(`
:root { color-scheme: light dark; }
body { font: 16px/1.5 system-ui, sans-serif; margin: 0; }
main { box-sizing: border-box; max-width: 40rem; margin: 0 auto; padding: 2.5rem 1.5rem; }
main.dialog { max-width: 31rem; min-height: 100vh; display: flex; flex-direction: column; justify-content: center; }
h1 { font-size: 1.35rem; line-height: 1.3; overflow-wrap: anywhere; }
h2 { font-size: 1.05rem; margin: 2rem 0 .25rem; }
p { margin: .5rem 0; }
strong, li, code { overflow-wrap: anywhere; }
code { font: .9em ui-monospace, monospace; padding: .1rem .3rem; border-radius: .25rem; background: #8882; }
code.secret { display: block; padding: .75rem; user-select: all; }
.warning, .notice { border-left: 4px solid #c77700; padding-left: .75rem; }
.notice { border-color: #2e8b57; }
.note { font-size: .875rem; opacity: .8; }
ul.items { list-style: none; padding: 0; }
ul.items > li { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; justify-content: space-between; padding: .75rem 0; border-top: 1px solid #8884; }
ul.items p { margin: 0; }
form { display: flex; flex-wrap: wrap; gap: .75rem; align-items: end; margin: 1rem 0; }
ul.items form { margin: 0; }
label { display: grid; gap: .25rem; font-size: .875rem; }
label.check { display: flex; gap: .5rem; align-items: center; flex-basis: 100%; }
input, select { font: inherit; padding: .55rem .7rem; border-radius: .5rem; border: 1px solid #6b7280; background: transparent; color: inherit; }
option { color: initial; }
button, a.button { font: inherit; padding: .6rem 1.1rem; border-radius: .5rem; border: 1px solid #6b7280; cursor: pointer; background: transparent; color: inherit; text-decoration: none; display: inline-block; }
.primary { background: #0b62d6 !important; border-color: #0b62d6 !important; color: #fff !important; }
.danger { border-color: #d1435b; }
:focus-visible { outline: 3px solid #f59e0b; outline-offset: 2px; }`);

/** Spanish when the browser lists it before English; English otherwise. */
export function pickLanguage(request: Request): Language {
  const accepted = (request.headers.get('accept-language') ?? '').toLowerCase();
  return /^(?:(?!\ben\b).)*\bes\b/.test(accepted) ? 'es' : 'en';
}

export interface Page {
  readonly title: string;
  readonly body: Html;
  readonly language: Language;
  readonly status?: number;
  readonly headers?: Headers;
  /** `dialog` centres a short message; `page` is for longer content. */
  readonly layout?: 'dialog' | 'page';
}

export function renderPage(page: Page): Response {
  const { title, body, language, status = 200, headers = new Headers(), layout = 'dialog' } = page;
  const nonce = crypto.randomUUID();
  headers.set('Content-Type', 'text/html; charset=utf-8');
  // No form-action: browsers apply it to the redirects that follow the form,
  // which go to MyAnimeList or to whichever client started the flow.
  headers.set(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,
  );
  // Browsers ignore it over http, so it does not affect local development.
  headers.set('Strict-Transport-Security', 'max-age=31536000');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('Cache-Control', 'no-store');
  const document = html`<!doctype html>
    <html lang="${language}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title}</title>
        <style nonce="${nonce}">
          ${STYLE}
        </style>
      </head>
      <body>
        <main class="${layout}">${body}</main>
      </body>
    </html>`;
  return new Response(document.markup, { status, headers });
}

const ERRORS = {
  en: {
    title: 'The connection could not be completed',
    app: 'Go back to your app and connect again.',
    account: 'Go back to your account',
  },
  es: {
    title: 'No se pudo completar la conexión',
    app: 'Vuelve a tu aplicación y conéctala de nuevo.',
    account: 'Volver a tu cuenta',
  },
};

export interface ErrorPage {
  /** Where the user came from: an MCP client, or this website. */
  readonly from?: 'app' | 'account';
  readonly headers?: Headers;
  readonly detail: string;
  readonly language: Language;
  readonly status?: number;
}

export function errorPage({
  detail,
  language,
  status = 400,
  from = 'app',
  headers,
}: ErrorPage): Response {
  const t = ERRORS[language];
  return renderPage({
    title: t.title,
    body: html`<h1>${t.title}</h1>
      <p>${from === 'account' ? html`<a href="/account">${t.account}</a>` : t.app}</p>
      <p class="note">${detail}</p>`,
    language,
    status,
    ...(headers && { headers }),
  });
}
