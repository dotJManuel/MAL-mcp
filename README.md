# anime-tracker-mcp

Servidor MCP remoto para la API de [MyAnimeList](https://myanimelist.net). Cada persona
inicia sesión con su propia cuenta y lo usa desde cualquier cliente MCP compatible (Claude,
Gemini CLI, VS Code, Cursor…). No es oficial ni está asociado a MyAnimeList.

> Estado: **fase 5**, la página de cuenta. Aún no está publicado ni puede cambiar listas. Ver
> [docs/ROADMAP.md](docs/ROADMAP.md).

Proyecto independiente: no comparte código, infraestructura ni credenciales con
`anilist-mcp`, la extensión AniHub ni la app web. La carpeta se llama `mal-mcp`, pero el
nombre público no lleva la marca porque la licencia de MyAnimeList lo prohíbe.

## Herramientas

Todas exigen haber iniciado sesión. Las dos últimas modifican tu lista.

| Herramienta                | Qué hace                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `search_titles`            | Busca anime o manga por título (de 3 a 64 caracteres)                                          |
| `get_title`                | Ficha de un título: sinopsis, nota, fechas, estudios o autores, relacionados y recomendaciones |
| `get_anime_ranking`        | Mejor valorados, más populares, favoritos, en emisión, próximos o por formato                  |
| `get_manga_ranking`        | Lo mismo para manga, novelas, manhwa y manhua                                                  |
| `get_seasonal_anime`       | Anime de una temporada; sin indicarla, la actual                                               |
| `get_my_profile`           | Tu perfil y tus estadísticas de anime                                                          |
| `get_my_list`              | Tu lista de anime o manga, por estado y orden                                                  |
| `get_my_list_entry`        | Tu entrada de un título, si la hay                                                             |
| `get_my_anime_suggestions` | Anime que MyAnimeList te sugiere                                                               |
| `save_my_list_entry`       | Añade o actualiza una entrada: estado, nota, progreso, etiquetas y comentarios                 |
| `delete_my_list_entry`     | Quita una entrada de tu lista                                                                  |

El contenido adulto se oculta salvo que se pida con `include_adult`. En tu propia lista aparece
siempre, marcado.

## Cambios en la lista

- **Permiso:** una aplicación o una clave solo puede cambiar tu lista si marcas la casilla al
  conectarla. Que la aplicación lo pida no basta.
- **Confirmación:** antes de cada cambio se muestra qué valor hay y cuál quedará. Si la
  aplicación no puede preguntar, la primera llamada devuelve un código que solo sirve para ese
  cambio, esa conexión y diez minutos. Si la entrada cambia entretanto, se vuelve a preguntar.
- **Sin repeticiones:** un cambio que falla a medias nunca se reintenta solo. El error avisa de
  que pudo hacerse.

## Login

El servidor es también un servidor de autorización OAuth 2.1, como pide la especificación de
MCP: el cliente recibe un acceso propio, nunca el de MyAnimeList.

1. El cliente se identifica con un documento de metadatos (CIMD) o se registra solo (DCR).
2. Una página de este servidor pide permiso para ese cliente en concreto.
3. La persona inicia sesión en MyAnimeList, que la devuelve a `/callback`.
4. El cliente recibe un acceso de una hora, renovable. Caduca a los 30 días sin usarlo.

Los tokens de MyAnimeList se guardan cifrados (AES-GCM) con una clave distinta para cada
conexión, que solo viaja dentro del acceso del cliente. Renovarlos anula los anteriores, así
que una sola petición lo hace cada vez y las demás esperan el resultado.

## Cuenta, claves y privacidad

En `/account` cada persona ve y desconecta sus aplicaciones, crea claves y borra sus datos.

- **Claves** (`Authorization: Bearer atmcp_…`): para clientes que no pueden abrir un navegador.
  Se muestran una sola vez y duran 30, 90 o 365 días. Cada una se confirma en MyAnimeList y
  tiene sus propios tokens, así que terminar una no afecta a nada más. Dejan de funcionar tras
  30 días sin uso, lo que dura la renovación de MyAnimeList.
- **Datos:** se guarda el ID de usuario, nunca el nombre, el perfil ni las listas. El nombre que
  muestra la página está en una cookie del navegador.
- **Privacidad:** `/privacy` debe coincidir con lo que hace el código. Se enlaza y se acepta
  antes de cada inicio de sesión, como exige la licencia de MyAnimeList.

## Stack

- Función de Vercel (Node.js), sin estado (escala horizontalmente).
- SDK oficial de MCP v2 (`@modelcontextprotocol/server`): protocolo 2026-07-28 y respaldo
  sin estado para clientes de 2025.
- TypeScript estricto, Zod v4, Vitest, ESLint (`strictTypeChecked`) y Prettier.

## Desarrollo

Necesitas Node.js 24 (ver `.nvmrc`) y npm 11 o superior.

```sh
npm ci --ignore-scripts
cp .env.example .env # y rellena el ID y el secreto de tu app
npm run dev          # http://localhost:8788
npm run check        # typecheck + lint + formato + tests
npm run test:live    # contra la API real, a mano; usa el ID de .env
npm run build        # el paquete que se publica, en .vercel/output
```

| Ruta                         | Descripción                              |
| ---------------------------- | ---------------------------------------- |
| `POST /mcp`                  | Endpoint MCP (streamable HTTP)           |
| `GET /health`                | Estado y versión                         |
| `/`, `/privacy`              | Presentación y política de privacidad    |
| `/login`, `/account`         | Sesión en la web y gestión de la cuenta  |
| `/authorize`, `/callback`    | Consentimiento y vuelta de MyAnimeList   |
| `/oauth/*`, `/.well-known/*` | Tokens, registro de clientes y metadatos |
| `/internal/cleanup`          | Limpieza diaria de datos caducados       |

Para probarlo, `npx @modelcontextprotocol/inspector` con _Streamable HTTP_ y
`http://localhost:8788/mcp`. Si el cliente corre en el navegador, añade su hostname a
`ALLOWED_ORIGINS` en `.env`; los clientes nativos no envían `Origin` y siempre pasan.

## Configuración

| Variable          | Descripción                                                      |
| ----------------- | ---------------------------------------------------------------- |
| `PUBLIC_URL`      | Dirección pública, sin ruta. https, salvo en local. Obligatoria. |
| `ALLOWED_ORIGINS` | Hostnames de navegador aceptados en `/mcp`, separados por comas. |

`MAL_CLIENT_ID` y `MAL_CLIENT_SECRET` (obligatorias) son los de la app registrada en
[MyAnimeList](https://myanimelist.net/apiconfig), cuya _App Redirect URL_ debe ser
`PUBLIC_URL` seguida de `/callback`.

Un servidor público necesita además `DATABASE_URL` (Postgres, en Neon),
`CRON_SECRET`, que protege la limpieza diaria, `CONTACT_EMAIL`, el correo público para dudas
y avisos de abuso, y `ALLOWED_USERS`: los ID de MyAnimeList que pueden entrar, o `everyone`.
La publicación se explica en [docs/DEPLOY.md](docs/DEPLOY.md). En local, sin ellas, los datos viven en
memoria y se pierden al reiniciar.

Los tests del almacén se ejecutan también contra una base real si existe `NEON_DATABASE_URL`; si
no, solo contra un Postgres que corre dentro de los propios tests.

Si la configuración no es válida, el servidor responde 500 a todo: nunca arranca con valores
permisivos.

## Seguridad

- Validación de `Host` en todas las rutas y de `Origin` en `/mcp`.
- Las peticiones sin cifrar se rechazan o se redirigen a https.
- Los registros enmascaran credenciales.
- Los secretos van en `.env` (ignorado por git) en local. A Vercel solo se sube lo que
  permite `.vercelignore`, porque Vercel no aplica `.gitignore`.
