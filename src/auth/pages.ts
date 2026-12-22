import type { ConsentDescription } from '../platform/oauth-library.js';

import { html } from '../web/html.js';
import { renderPage, type Language } from '../web/layout.js';
import { isAppRedirect } from './redirects.js';

const MESSAGES = {
  en: {
    title: (name: string) => `Allow ${name} to use your MyAnimeList account?`,
    verified: (domain: string) => html`Published by <strong>${domain}</strong>.`,
    unverified: html`This app registered itself, so its name is <strong>not verified</strong>.`,
    destination: (host: string) => html`Access will be sent to <strong>${host}</strong>.`,
    appDestination: (scheme: string) =>
      html`Access will be sent to the app that opens <strong>${scheme}</strong> links on this
        device.`,
    localApp:
      'This gives access to an app running on your computer. Continue only if you have just started connecting it yourself.',
    accessHeading: 'It will be able to',
    access: 'See your MyAnimeList profile and lists, including tags and notes.',
    allowChanges: 'Also let it change my lists',
    asksForChanges: 'This app asks for this permission.',
    changesNote: 'Optional. The app has to confirm each change before it is made.',
    scopeNote:
      'MyAnimeList has a single permission, which also covers changes. This server only uses it for what is listed here, and never shares your MyAnimeList access with the app.',
    allow: 'Continue with MyAnimeList',
    deny: 'Cancel',
    privacy: html`By continuing you accept the
      <a href="/privacy" target="_blank" rel="noopener">privacy policy</a>.`,
    unofficial: 'Unofficial service, not affiliated with MyAnimeList.',
  },
  es: {
    title: (name: string) => `¿Permitir que ${name} use tu cuenta de MyAnimeList?`,
    verified: (domain: string) => html`Publicada por <strong>${domain}</strong>.`,
    unverified: html`Esta aplicación se registró por su cuenta: su nombre
      <strong>no está verificado</strong>.`,
    destination: (host: string) => html`El acceso se enviará a <strong>${host}</strong>.`,
    appDestination: (scheme: string) =>
      html`El acceso se enviará a la aplicación que abre los enlaces <strong>${scheme}</strong> en
        este dispositivo.`,
    localApp:
      'Esto da acceso a una aplicación de tu equipo. Continúa solo si acabas de iniciar la conexión.',
    accessHeading: 'Podrá',
    access: 'Ver tu perfil y tus listas de MyAnimeList, incluidas tus etiquetas y notas.',
    allowChanges: 'Permitir también que cambie mis listas',
    asksForChanges: 'Esta aplicación pide este permiso.',
    changesNote: 'Opcional. La aplicación debe confirmar cada cambio antes de hacerlo.',
    scopeNote:
      'MyAnimeList tiene un único permiso, que también incluye hacer cambios. Este servidor solo lo usa para lo indicado aquí y nunca comparte tu acceso a MyAnimeList con la aplicación.',
    allow: 'Continuar con MyAnimeList',
    deny: 'Cancelar',
    privacy: html`Al continuar aceptas la
      <a href="/privacy" target="_blank" rel="noopener">política de privacidad</a>.`,
    unofficial: 'Servicio no oficial, sin relación con MyAnimeList.',
  },
};

/** Everything in `client` is chosen by whoever registered it: never trust it. */
export function consentPage(
  client: ConsentDescription,
  { handle, asksForChanges }: { handle: string; asksForChanges: boolean },
  language: Language,
  headers: Headers,
): Response {
  const t = MESSAGES[language];
  const title = t.title(client.clientName);
  const identity =
    client.clientDomain === undefined ? t.unverified : t.verified(client.clientDomain);
  const toApp = isAppRedirect(client.redirectUri);
  // The host of an app link proves nothing: showing it would mislead.
  const destination = toApp
    ? t.appDestination(`${new URL(client.redirectUri).protocol}//`)
    : t.destination(client.redirectHost);
  const body = html` <h1>${title}</h1>
    <p>${identity} ${destination}</p>
    ${toApp || client.redirectIsLoopback ? html`<p class="warning">${t.localApp}</p>` : ''}
    <h2>${t.accessHeading}</h2>
    <ul>
      <li>${t.access}</li>
    </ul>
    <p class="note">${t.scopeNote}</p>
    <p class="note">${t.privacy}</p>
    <form method="post">
      <input type="hidden" name="handle" value="${handle}" />
      <label class="check"
        ><input type="checkbox" name="allow_changes" value="yes" />${t.allowChanges}</label
      >
      <p class="note">${asksForChanges ? `${t.asksForChanges} ` : ''}${t.changesNote}</p>
      <button class="primary" name="decision" value="approve">${t.allow}</button>
      <button name="decision" value="deny">${t.deny}</button>
    </form>
    <p class="note">${t.unofficial}</p>`;
  return renderPage({ title, body, language, headers });
}
