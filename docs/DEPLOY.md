# Publicación

El servidor se publica en Vercel (`northframe-anime-tracker`) y guarda sus datos en Postgres,
en Neon. No comparte proyecto, base de datos ni app de MyAnimeList con ningún otro.

## Antes de empezar

1. **Dirección:** `https://northframe-anime-tracker.vercel.app`. Es la identidad del servidor: si
   cambia, hay que volver a conectar todas las aplicaciones.
2. **Correo de contacto:** será público en `/privacy`.
3. **App de MyAnimeList de producción:** en <https://myanimelist.net/apiconfig>, tipo _web_, no
   comercial, con `https://northframe-anime-tracker.vercel.app/callback` como _App Redirect URL_.
   No reutilices la de desarrollo.
4. **Quién puede entrar:** `ALLOWED_USERS` son los ID numéricos de MyAnimeList permitidos,
   separados por comas. `everyone` lo abre a todos: ver _Aviso a MyAnimeList_.

## Pasos

1. Enlaza la carpeta con el proyecto:

   ```sh
   npx vercel@69.7.0 link --project northframe-anime-tracker
   ```

2. En el proyecto, abre **Storage** y conecta una base **Neon** nueva:
   - Plan **Free** y región **us-east-1**, junto a la función (`iad1`).
   - Sin _Neon Auth_ ni ramas por publicación: no se usan.
   - Solo para el entorno de producción.

   Vercel añade por su cuenta `DATABASE_URL`, entre otras.

3. Añade el resto de variables, solo en **Production**. Cada comando pide el valor; no lo
   escribas en la propia línea:

   ```sh
   npx vercel@69.7.0 env add PUBLIC_URL production
   npx vercel@69.7.0 env add CONTACT_EMAIL production
   npx vercel@69.7.0 env add ALLOWED_USERS production
   npx vercel@69.7.0 env add MAL_CLIENT_ID production
   npx vercel@69.7.0 env add MAL_CLIENT_SECRET production
   npx vercel@69.7.0 env add CRON_SECRET production
   ```

   `CRON_SECRET` es cualquier texto aleatorio de letras y números, de 16 caracteres o más.

4. Copia esa dirección en `.env` con el nombre `NEON_DATABASE_URL`. El servidor local no la usa:
   solo sirve para crear las tablas y probar la base.

   ```sh
   npm run db:setup
   node --env-file=.env node_modules/vitest/vitest.mjs run test/platform test/auth/token-vault.neon.test.ts
   ```

   Los datos de prueba llevan nombres propios y caducan o se borran. Repite `db:setup` si cambia
   `src/platform/schema.sql`.

5. Comprueba y publica: `npm run deploy`. Lo que se sube lo decide `.vercelignore`, una lista
   cerrada. Nunca `.env`.

6. Comprueba el resultado desde fuera:

   ```sh
   npm run check:deploy -- https://northframe-anime-tracker.vercel.app
   ```

## Aviso a MyAnimeList

Su licencia pide avisar al lanzar una aplicación o al ponerla a disposición de usuarios (4b), y
de nuevo con cada novedad importante. El aviso se envía desde su formulario de soporte (19b).

También prohíbe guardar o procesar en el servidor datos personales de sus usuarios (3c). Este
servidor guarda el ID de usuario y tokens cifrados, y las listas pasan por él sin guardarse. La
cláusula no exceptúa la cuenta propia, así que conviene preguntarlo en el mismo aviso.

Hasta tener su respuesta por escrito, deja en `ALLOWED_USERS` solo tu cuenta. Si dicen que no,
hay que dejar de usar el servidor.

## Si algo va mal

- **Volver a la versión anterior:** `npx vercel@69.7.0 rollback`.
- **Ver los errores:** `npx vercel@69.7.0 logs`, o **Logs** en el proyecto.
- **Todo responde 500 `server_misconfigured`:** falta una variable o no es válida; el registro
  dice cuál. Después de cambiarla hay que publicar de nuevo.
- **Secreto filtrado:** genera otro en MyAnimeList, cámbialo en Vercel, publica y avísales: la
  licencia obliga a comunicar los fallos de seguridad (3c).

## Límites que conviene vigilar

- El ritmo de una petición por segundo es de **todo el servidor**, no por persona.
- El uso comercial exige permiso por escrito.
- El plan gratuito de Neon incluye 100 horas de cómputo al mes, unas 400 con el tamaño mínimo, y
  la base se duerme tras 5 minutos sin uso. Si se agotan, el servicio se detiene hasta el mes
  siguiente. Abierto a mucha gente se quedaría corto.
- Lo caducado se ignora al momento, pero ocupa sitio hasta la limpieza diaria.
