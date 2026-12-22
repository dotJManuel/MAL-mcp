# anime-tracker-mcp

Servidor MCP remoto para la API de [MyAnimeList](https://myanimelist.net). Cada persona
inicia sesión con su propia cuenta y lo usa desde cualquier cliente MCP compatible (Claude,
Gemini CLI, VS Code, Cursor…). No es oficial ni está asociado a MyAnimeList.

> Estado: **fase 2**, la conexión con la API. El servidor responde al protocolo MCP pero aún no expone
> herramientas ni está publicado. Ver [docs/ROADMAP.md](docs/ROADMAP.md).

Proyecto independiente: no comparte código, infraestructura ni credenciales con
`anilist-mcp`, la extensión AniHub ni la app web. La carpeta se llama `mal-mcp`, pero el
nombre público no lleva la marca porque la licencia de MyAnimeList lo prohíbe.

## Stack

- Función de Vercel (Node.js), sin estado (escala horizontalmente).
- SDK oficial de MCP v2 (`@modelcontextprotocol/server`): protocolo 2026-07-28 y respaldo
  sin estado para clientes de 2025.
- TypeScript estricto, Zod v4, Vitest, ESLint (`strictTypeChecked`) y Prettier.

## Desarrollo

Necesitas Node.js 24 (ver `.nvmrc`) y npm 11 o superior.

```sh
npm ci --ignore-scripts
cp .env.example .env # y rellena MAL_CLIENT_ID
npm run dev          # http://localhost:8788
npm run check        # typecheck + lint + formato + tests
npm run test:live    # contra la API real, a mano; usa el ID de .env
npm run build        # el paquete que se publica, en .vercel/output
```

| Ruta          | Descripción                    |
| ------------- | ------------------------------ |
| `POST /mcp`   | Endpoint MCP (streamable HTTP) |
| `GET /health` | Estado y versión               |

Para probarlo, `npx @modelcontextprotocol/inspector` con _Streamable HTTP_ y
`http://localhost:8788/mcp`. Si el cliente corre en el navegador, añade su hostname a
`ALLOWED_ORIGINS` en `.env`; los clientes nativos no envían `Origin` y siempre pasan.

## Configuración

| Variable          | Descripción                                                      |
| ----------------- | ---------------------------------------------------------------- |
| `PUBLIC_URL`      | Dirección pública, sin ruta. https, salvo en local. Obligatoria. |
| `ALLOWED_ORIGINS` | Hostnames de navegador aceptados en `/mcp`, separados por comas. |

`MAL_CLIENT_ID` (obligatoria) es el ID de la app registrada en
[MyAnimeList](https://myanimelist.net/apiconfig). `KV_REST_API_URL` y `KV_REST_API_TOKEN` son
las credenciales de Upstash Redis: obligatorias en un servidor público; en local, sin ellas,
los datos viven en memoria.

Los tests del almacén se ejecutan también contra una base real si existen `TEST_REDIS_URL` y
`TEST_REDIS_TOKEN`; si no, esa parte se omite.

Si la configuración no es válida, el servidor responde 500 a todo: nunca arranca con valores
permisivos.

## Seguridad

- Validación de `Host` en todas las rutas y de `Origin` en `/mcp`.
- Las peticiones sin cifrar se rechazan o se redirigen a https.
- Los registros enmascaran credenciales.
- Los secretos van en `.env` (ignorado por git) en local. A Vercel solo se sube lo que
  permite `.vercelignore`, porque Vercel no aplica `.gitignore`.
