import { html, type Html } from './html.js';
import { renderPage, type Language } from './layout.js';

export const KEY_LIFETIMES_DAYS = [30, 90, 365] as const;
export const KEY_NAME_MAX = 50;

export interface ConnectionView {
  readonly id: string;
  readonly name?: string | undefined;
  readonly destination?: string | undefined;
  readonly createdAt: number;
  readonly allowChanges: boolean;
}

export interface KeyView {
  readonly id: string;
  readonly name: string;
  readonly expiresAt: number;
  readonly allowChanges: boolean;
  /** False once its MyAnimeList sign-in has lapsed. */
  readonly works: boolean;
}

export type Notice =
  'disconnected' | 'key_revoked' | 'key_limit' | 'key_invalid' | 'key_cancelled' | 'confirm_delete';

export interface AccountView {
  readonly userName: string | undefined;
  readonly mcpUrl: string;
  readonly connections: readonly ConnectionView[];
  readonly keys: readonly KeyView[];
  readonly notice?: Notice;
  /** Shown once, right after creating it. */
  readonly newKey?: string;
}

const T = {
  en: {
    title: 'Your account',
    signedIn: (name: string) => html`Signed in as <strong>${name}</strong>.`,
    signOut: 'Sign out',
    connect: 'To connect an app, add this address as a remote MCP server:',
    connections: 'Connected apps',
    noConnections: 'No connected apps.',
    unknownApp: 'Unnamed app',
    connected: (date: string) => `Connected ${date}`,
    disconnect: 'Disconnect',
    keys: 'API keys',
    keysHelp:
      'Only for apps that cannot open a browser to sign in. A key can read your lists and notes, so treat it like a password. It stops working after 30 days without use.',
    keyChanges: 'Let this key change my lists',
    readOnly: 'Read only',
    canChange: 'Can make changes',
    keyStep: 'You will confirm it on MyAnimeList: each key has its own access.',
    lapsed: 'Lapsed after 30 days without use',
    noKeys: 'No API keys.',
    expires: (date: string) => `Expires ${date}`,
    revoke: 'Revoke',
    keyName: 'Name',
    keyLifetime: 'Valid for',
    days: (days: number) => `${days.toString()} days`,
    createKey: 'Create key',
    newKey: 'Copy your new key now. It will not be shown again:',
    newKeyUse: 'Send it in this header:',
    delete: 'Delete my data',
    deleteHelp:
      'Disconnects every app, revokes every key and deletes everything stored about you here. Your MyAnimeList account is not affected. To also withdraw this service’s permission, remove it from the authorised apps in your MyAnimeList settings.',
    deleteConfirm: 'I understand that my apps will stop working',
    privacy: 'Privacy',
    notices: {
      disconnected: 'App disconnected.',
      key_revoked: 'Key revoked.',
      key_limit: 'You have reached the maximum number of keys. Revoke one first.',
      key_cancelled: 'The key was not created.',
      key_invalid: 'Give the key a name and choose how long it is valid.',
      confirm_delete: 'Tick the box to confirm that you want to delete your data.',
    },
    deletedTitle: 'Your data has been deleted',
    deleted: 'Every app is disconnected and every key revoked.',
  },
  es: {
    title: 'Tu cuenta',
    signedIn: (name: string) => html`Sesión iniciada como <strong>${name}</strong>.`,
    signOut: 'Cerrar sesión',
    connect: 'Para conectar una aplicación, añade esta dirección como servidor MCP remoto:',
    connections: 'Aplicaciones conectadas',
    noConnections: 'No hay aplicaciones conectadas.',
    unknownApp: 'Aplicación sin nombre',
    connected: (date: string) => `Conectada el ${date}`,
    disconnect: 'Desconectar',
    keys: 'API keys',
    keysHelp:
      'Solo para aplicaciones que no pueden abrir un navegador para iniciar sesión. Una clave puede leer tus listas y notas: trátala como una contraseña. Deja de funcionar tras 30 días sin uso.',
    keyChanges: 'Permitir que esta clave cambie mis listas',
    readOnly: 'Solo lectura',
    canChange: 'Puede hacer cambios',
    keyStep: 'La confirmarás en MyAnimeList: cada clave tiene su propio acceso.',
    lapsed: 'Caducada tras 30 días sin uso',
    noKeys: 'No hay API keys.',
    expires: (date: string) => `Caduca el ${date}`,
    revoke: 'Revocar',
    keyName: 'Nombre',
    keyLifetime: 'Válida durante',
    days: (days: number) => `${days.toString()} días`,
    createKey: 'Crear clave',
    newKey: 'Copia ahora tu nueva clave. No se volverá a mostrar:',
    newKeyUse: 'Envíala en esta cabecera:',
    delete: 'Borrar mis datos',
    deleteHelp:
      'Desconecta todas las aplicaciones, revoca todas las claves y borra todo lo guardado aquí sobre ti. Tu cuenta de MyAnimeList no cambia. Para retirar también el permiso de este servicio, quítalo de las aplicaciones autorizadas en los ajustes de MyAnimeList.',
    deleteConfirm: 'Entiendo que mis aplicaciones dejarán de funcionar',
    privacy: 'Privacidad',
    notices: {
      disconnected: 'Aplicación desconectada.',
      key_revoked: 'Clave revocada.',
      key_limit: 'Has llegado al máximo de claves. Revoca una primero.',
      key_cancelled: 'La clave no se ha creado.',
      key_invalid: 'Pon un nombre a la clave y elige cuánto dura.',
      confirm_delete: 'Marca la casilla para confirmar que quieres borrar tus datos.',
    },
    deletedTitle: 'Tus datos se han borrado',
    deleted: 'Todas las aplicaciones están desconectadas y las claves revocadas.',
  },
};

/** One form per action. All post to /account, which checks the request origin. */
const action = (name: string, body: Html) =>
  html`<form method="post" action="/account"><input type="hidden" name="action" value="${name}">${body}</form>`;

const itemAction = (name: string, id: string, label: string) =>
  action(name, html`<input type="hidden" name="id" value="${id}"><button>${label}</button>`);

export function accountPage(
  view: AccountView,
  language: Language,
  headers = new Headers(),
): Response {
  const t = T[language];
  const date = (seconds: number) =>
    new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      seconds * 1000,
    );
  const access = (allowChanges: boolean) => (allowChanges ? t.canChange : t.readOnly);
  const list = (items: readonly Html[], empty: string) =>
    items.length > 0 ? html`<ul class="items">${items}</ul>` : html`<p class="note">${empty}</p>`;

  const connections = view.connections.map(
    ({ id, name, destination, createdAt, allowChanges }) => html`<li><div>
<p><strong>${name ?? t.unknownApp}</strong></p>
<p class="note">${destination === undefined ? '' : `${destination} · `}${t.connected(date(createdAt))} · ${access(allowChanges)}</p>
</div>${itemAction('disconnect', id, t.disconnect)}</li>`,
  );
  const keys = view.keys.map(
    ({ id, name, expiresAt, allowChanges, works }) => html`<li><div>
<p><strong>${name}</strong></p><p class="note">${works ? t.expires(date(expiresAt)) : t.lapsed} · ${access(allowChanges)}</p>
</div>${itemAction('revoke-key', id, t.revoke)}</li>`,
  );
  const lifetimes = KEY_LIFETIMES_DAYS.map(
    (days) => html`<option value="${days.toString()}">${t.days(days)}</option>`,
  );
  const newKey =
    view.newKey === undefined
      ? ''
      : html`<div class="notice" role="status"><p>${t.newKey}</p>
<code class="secret">${view.newKey}</code>
<p class="note">${t.newKeyUse} <code>Authorization: Bearer …</code></p></div>`;

  const body = html`<h1>${t.title}</h1>
${view.userName === undefined ? '' : html`<p>${t.signedIn(view.userName)}</p>`}
${view.notice === undefined ? '' : html`<p class="notice" role="status">${t.notices[view.notice]}</p>`}
<p>${t.connect} <code>${view.mcpUrl}</code></p>
<h2>${t.connections}</h2>
${list(connections, t.noConnections)}
<h2>${t.keys}</h2>
<p class="note">${t.keysHelp}</p>
${newKey}
${list(keys, t.noKeys)}
${action(
  'create-key',
  html`<label>${t.keyName}<input name="name" required maxlength="${KEY_NAME_MAX.toString()}" autocomplete="off"></label>
<label>${t.keyLifetime}<select name="days">${lifetimes}</select></label>
<label class="check"><input type="checkbox" name="allow_changes" value="yes">${t.keyChanges}</label>
<button>${t.createKey}</button>
<p class="note">${t.keyStep}</p>`,
)}
<h2>${t.delete}</h2>
<p class="note">${t.deleteHelp}</p>
${action(
  'delete',
  html`<label class="check"><input type="checkbox" name="confirm" value="yes" required>${t.deleteConfirm}</label>
<button class="danger">${t.delete}</button>`,
)}
<h2>${t.signOut}</h2>
${action('sign-out', html`<button>${t.signOut}</button>`)}
<p class="note"><a href="/privacy">${t.privacy}</a></p>`;
  return renderPage({ title: t.title, body, language, headers, layout: 'page' });
}

export function deletedPage(language: Language, headers: Headers): Response {
  const t = T[language];
  return renderPage({
    title: t.deletedTitle,
    body: html`<h1>${t.deletedTitle}</h1><p>${t.deleted}</p>`,
    language,
    headers,
  });
}

const LOGIN = {
  en: {
    title: 'Sign in',
    intro:
      'See which apps can use your MyAnimeList account through this service, create API keys and delete your data.',
    privacy: html`By continuing you accept the <a href="/privacy">privacy policy</a>.`,
    button: 'Sign in with MyAnimeList',
  },
  es: {
    title: 'Iniciar sesión',
    intro:
      'Consulta qué aplicaciones pueden usar tu cuenta de MyAnimeList mediante este servicio, crea API keys y borra tus datos.',
    privacy: html`Al continuar aceptas la <a href="/privacy">política de privacidad</a>.`,
    button: 'Entrar con MyAnimeList',
  },
};

export function loginPage(language: Language, headers: Headers): Response {
  const t = LOGIN[language];
  return renderPage({
    title: t.title,
    body: html`<h1>${t.title}</h1>
<p>${t.intro}</p>
<p class="note">${t.privacy}</p>
<form method="post" action="/login"><button class="primary">${t.button}</button></form>`,
    language,
    headers,
  });
}
