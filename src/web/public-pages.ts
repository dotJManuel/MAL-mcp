import type { Config } from '../config.js';
import { SERVER_TITLE } from '../server.js';
import { html, type Html } from './html.js';
import { renderPage, type Language } from './layout.js';

const HOME = {
  en: {
    title: SERVER_TITLE,
    intro:
      'Lets AI apps that support MCP look up anime and manga on MyAnimeList, and read your own lists once you sign in with your account. They can also update them if you allow it.',
    connect: 'To connect an app, add this address as a remote MCP server:',
    account: 'Manage my connections',
    privacy: 'Privacy',
    unofficial: 'Unofficial service, not affiliated with MyAnimeList.',
    restricted: 'This server is private: only the accounts on its list can sign in.',
  },
  es: {
    title: SERVER_TITLE,
    intro:
      'Permite que las aplicaciones de IA compatibles con MCP consulten anime y manga en MyAnimeList, y lean tus propias listas cuando inicias sesión con tu cuenta. También pueden actualizarlas si lo permites.',
    connect: 'Para conectar una aplicación, añade esta dirección como servidor MCP remoto:',
    account: 'Gestionar mis conexiones',
    privacy: 'Privacidad',
    unofficial: 'Servicio no oficial, sin relación con MyAnimeList.',
    restricted: 'Este servidor es privado: solo pueden entrar las cuentas de su lista.',
  },
};

export function homePage(config: Config, language: Language): Response {
  const t = HOME[language];
  return renderPage({
    title: t.title,
    body: html`<h1>${t.title}</h1>
<p>${t.intro}</p>
<p>${t.connect} <code>${config.mcpUrl}</code></p>
${config.allowedUsers ? html`<p class="note">${t.restricted}</p>` : ''}
<p><a class="button primary" href="/account">${t.account}</a></p>
<p class="note">${t.unofficial} <a href="/privacy">${t.privacy}</a></p>`,
    language,
  });
}

interface Section {
  readonly heading: string;
  readonly points: readonly (string | Html)[];
}

/** Must match what the code does. Review it with every change to stored data. */
const PRIVACY: Record<Language, { title: string; intro: string; sections: readonly Section[] }> = {
  en: {
    title: 'Privacy',
    intro:
      'This is an unofficial service, not affiliated with MyAnimeList. It connects AI apps you choose with your MyAnimeList account.',
    sections: [
      {
        heading: 'What is stored',
        points: [
          'Your MyAnimeList user ID.',
          'The access tokens MyAnimeList gives this service for each app and key, encrypted. The key to decrypt them is not stored: it is part of the credential held by your app.',
          'For each connected app: its name, where access was sent, the permissions and the dates.',
          'For each API key: the name you gave it and its dates. Not the key itself.',
          'While you are signed in to this site: a session with your user ID.',
        ],
      },
      {
        heading: 'What is not stored',
        points: [
          'Your MyAnimeList password. You type it only on MyAnimeList.',
          'Your username, profile, lists, scores, tags and notes. They are requested from MyAnimeList when an app asks for them and passed on to that app.',
          'What you ask your AI app.',
        ],
      },
      {
        heading: 'How it is used',
        points: [
          'Only to answer the apps you connect. MyAnimeList has a single permission, which also covers changes. This service uses it to read and, only in the apps and keys you allow, to change your lists.',
          'There is no advertising or tracking, and data is not sold. The only cookies are the ones needed to sign in and to show your username on your account page. They last an hour at most.',
        ],
      },
      {
        heading: 'Who receives data',
        points: [
          'The apps you connect receive the data they ask for from your account, notes included, and handle it under their own privacy policies.',
          'MyAnimeList receives the requests this service makes, under its own policy.',
          'Vercel hosts the service and processes your IP address to deliver it. Neon stores the data listed above and, for up to two days, the IP addresses that open the sign-in and account pages, to stop abuse.',
          'Technical logs record errors, without your username, lists, tokens or IP address.',
        ],
      },
      {
        heading: 'How long it is kept',
        points: [
          'An app connection: until you disconnect it, or 30 days without use.',
          'An API key: until you revoke it or it expires, one year at most. It stops working after 30 days without use.',
          'Encrypted tokens: deleted when you disconnect the app here or revoke the key. If an app signs out or a key expires on its own, nobody can decrypt them any more and they are deleted within 32 days.',
          'A session on this site: one hour.',
          'Public MyAnimeList data, such as titles and rankings, may be reused for up to an hour, and is deleted within two days.',
          'The database keeps a history of its changes for up to 6 hours to recover from failures, so deleted data takes that long to disappear from it.',
        ],
      },
      {
        heading: 'Your choices',
        points: [
          html`In <a href="/account">your account</a> you can disconnect apps, revoke keys and delete all your data at any time.`,
          'To withdraw the permission itself, remove this service from the authorised apps in your MyAnimeList settings.',
        ],
      },
    ],
  },
  es: {
    title: 'Privacidad',
    intro:
      'Este es un servicio no oficial, sin relación con MyAnimeList. Conecta las aplicaciones de IA que tú elijas con tu cuenta de MyAnimeList.',
    sections: [
      {
        heading: 'Qué se guarda',
        points: [
          'Tu ID de usuario de MyAnimeList.',
          'Los tokens de acceso que MyAnimeList da a este servicio para cada aplicación y clave, cifrados. La clave para descifrarlos no se guarda: forma parte de la credencial que tiene tu aplicación.',
          'De cada aplicación conectada: su nombre, a dónde se envió el acceso, los permisos y las fechas.',
          'De cada API key: el nombre que le pusiste y sus fechas. No la clave.',
          'Mientras tienes la sesión abierta en esta web: una sesión con tu ID de usuario.',
        ],
      },
      {
        heading: 'Qué no se guarda',
        points: [
          'Tu contraseña de MyAnimeList. Solo la escribes en MyAnimeList.',
          'Tu nombre de usuario, perfil, listas, puntuaciones, etiquetas y notas. Se piden a MyAnimeList cuando una aplicación las solicita y se le entregan a ella.',
          'Lo que le preguntas a tu aplicación de IA.',
        ],
      },
      {
        heading: 'Para qué se usa',
        points: [
          'Solo para responder a las aplicaciones que conectas. MyAnimeList tiene un único permiso, que también incluye hacer cambios. Este servicio lo usa para leer y, solo en las aplicaciones y claves a las que se lo permites, para cambiar tus listas.',
          'No hay publicidad ni rastreo, y los datos no se venden. Las únicas cookies son las necesarias para iniciar sesión y para mostrar tu nombre de usuario en tu cuenta. Duran una hora como máximo.',
        ],
      },
      {
        heading: 'Quién recibe datos',
        points: [
          'Las aplicaciones que conectas reciben los datos de tu cuenta que solicitan, incluidas tus notas, y los tratan según su propia política de privacidad.',
          'MyAnimeList recibe las peticiones que hace este servicio, según su propia política.',
          'Vercel aloja el servicio y procesa tu dirección IP para prestarlo. Neon guarda los datos descritos arriba y, durante dos días como máximo, las direcciones IP que abren las páginas de inicio de sesión y de cuenta, para frenar abusos.',
          'Los registros técnicos anotan errores, sin tu nombre de usuario, listas, tokens ni dirección IP.',
        ],
      },
      {
        heading: 'Cuánto tiempo se conserva',
        points: [
          'Una aplicación conectada: hasta que la desconectas, o 30 días sin uso.',
          'Una API key: hasta que la revocas o caduca, un año como máximo. Deja de funcionar tras 30 días sin uso.',
          'Los tokens cifrados: se borran al desconectar aquí la aplicación o revocar la clave. Si una aplicación cierra la sesión o una clave caduca por su cuenta, nadie puede descifrarlos ya y se borran en 32 días como máximo.',
          'Una sesión en esta web: una hora.',
          'Los datos públicos de MyAnimeList, como fichas y rankings, pueden reutilizarse hasta una hora, y se borran en dos días como máximo.',
          'La base de datos guarda hasta 6 horas de historial de cambios para recuperarse de fallos, así que lo borrado tarda ese tiempo en desaparecer de él.',
        ],
      },
      {
        heading: 'Qué puedes hacer',
        points: [
          html`En <a href="/account">tu cuenta</a> puedes desconectar aplicaciones, revocar claves y borrar todos tus datos cuando quieras.`,
          'Para retirar también el permiso, quita este servicio de las aplicaciones autorizadas en los ajustes de MyAnimeList.',
        ],
      },
    ],
  },
};

const CONTACT = {
  en: {
    heading: 'Contact and abuse reports',
    text: 'To ask about your data, or to report misuse of this service, write to',
    updated: 'Last updated: 21 December 2026.',
  },
  es: {
    heading: 'Contacto y avisos de abuso',
    text: 'Para preguntar por tus datos o avisar de un mal uso de este servicio, escribe a',
    updated: 'Última actualización: 21 de diciembre de 2026.',
  },
};

export function privacyPage(config: Config, language: Language): Response {
  const { title, intro, sections } = PRIVACY[language];
  const contact = CONTACT[language];
  const email = html`<a href="mailto:${config.contactEmail}">${config.contactEmail}</a>`;
  return renderPage({
    title,
    body: html`<h1>${title}</h1>
<p>${intro}</p>
${sections.map(
  ({ heading, points }) =>
    html`<h2>${heading}</h2><ul>${points.map((point) => html`<li>${point}</li>`)}</ul>`,
)}
${
  config.contactEmail === '' ? '' : html`<h2>${contact.heading}</h2><p>${contact.text} ${email}</p>`
}
<p class="note">${contact.updated}</p>`,
    language,
    layout: 'page',
  });
}
