# Hoja de ruta

| Fase | Contenido                                                                                                                                                                                  | Estado |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| 1    | Repositorio, TypeScript estricto, lint, tests, CI, `/mcp` sin estado, `/health`, protecciones de red y paquete para Vercel                                                                 | ✅     |
| 2    | App registrada en MyAnimeList y probada con su ID real desde un PC y desde Vercel. Cliente de la API: tiempos límite, reintentos, ritmo compartido, errores y caché solo de datos públicos | ✅     |
| 3    | Lectura pública: `search_titles`, `get_title`, `get_anime_ranking`, `get_manga_ranking`, `get_seasonal_anime`                                                                              | ✅     |
| 4    | OAuth 2.1 para los clientes MCP, login en MyAnimeList, tokens cifrados, renovación con bloqueo entre instancias y `get_my_profile`. Probado con una cuenta real                            | ✅     |
| 5    | Página de cuenta, claves con acceso propio a MyAnimeList, borrado de datos y privacidad                                                                                                    | ✅     |
| 6    | Lista propia, sugerencias y cambios con permiso opcional y confirmación                                                                                                                    | ✅     |
| 7    | Pruebas en varios clientes y publicación                                                                                                                                                   | ✅     |

## Reglas de diseño

- Una herramienta por acción. Lectura y escritura nunca comparten herramienta.
- Cada herramienta lleva `title`, `readOnlyHint`, `destructiveHint`, `idempotentHint` y `openWorldHint`.
- Esquemas planos: sin `$ref` ni `oneOf`, `anyOf` o `allOf` en la raíz; con `enum`, límites y descripción en cada parámetro.
- Las respuestas incluyen texto además de `structuredContent`, con IDs para las llamadas siguientes y aviso de paginación.
- Las descripciones son neutrales respecto al cliente y nunca dan instrucciones al modelo.
- El contenido de MyAnimeList son datos no confiables.

## Condiciones de MyAnimeList

Resumen de su [acuerdo de la API](https://myanimelist.net/static/apiagreement.html), consultado el 2026-12-21:

- **Datos personales (3c):** no se pueden guardar ni procesar en el servidor los de sus usuarios, ni lo que publican. Aquí no se guardan listas, perfiles ni foros, y las respuestas con datos de una persona nunca van a la caché. Queda por aclarar con ellos si procesarlos de paso está permitido.
- **Aviso (4b):** hay que notificarles al ponerlo a disposición de otras personas. Antes de eso, uso propio.
- **Marca (3a xi, 17):** ni su nombre ni su logo en el nombre del producto. Solo para citar la fuente.
- **Privacidad (4f):** la política se muestra y se acepta antes de empezar. Incluye un correo para avisar de abusos (4c).
- **Uso comercial (3a xiv):** requiere permiso por escrito.
- **Datos:** solo por la API, sin extraer nada de la web (4i).

## Su API

De la [referencia](https://myanimelist.net/apiconfig/references/api/v2) y la [autorización](https://myanimelist.net/apiconfig/references/authorization), salvo lo indicado:

- **Autenticación:** `X-MAL-CLIENT-ID` para datos públicos; OAuth para los de cada persona.
- **PKCE:** solo admite el método `plain`.
- **Permisos:** uno solo, `write:users`. La solo lectura la garantiza este servidor.
- **Tokens** (comprobado con una cuenta real el 2026-12-21): el de acceso dura 31 días, aunque el texto dice una hora; se usa `expires_in`. El de renovación dura un mes según la documentación. Renovar anula el de acceso anterior al momento, pero el de renovación anterior se pudo usar otra vez. Dos logins de la misma persona son independientes: renovar uno no afecta al otro.
- **Límite:** no publican ninguno; un exceso puede responder 403. La comunidad aconseja una petición por segundo, y ese es el ritmo de este servidor. Tras un 403 o un 429 se detiene un minuto, o lo que indique `Retry-After`.
- **Borrar:** responde 404 si la entrada no existe, así que un reintento puede dar 404 tras haber funcionado.
- **No ofrece:** personajes, equipo, favoritos, calendario de emisión ni perfiles ajenos.
- **Desde Vercel:** responde igual que desde un PC, comprobado con un ID real desde la región `iad1` el 2026-12-21.

Comprobado contra la API, porque no está documentado (2026-12-21):

- **Búsqueda:** `q` admite de 3 a 64 caracteres; fuera de eso responde 400 `invalid q`. No tiene filtros ni orden.
- **Relaciones:** solo enlaza títulos del mismo tipo. `related_manga` de un anime y `related_anime` de un manga llegan siempre vacíos.
- **Temporadas:** incluyen series que empezaron antes y seguían en emisión. Las que aún no tienen títulos responden 404.
- **Contenido adulto:** se omite de las listas salvo con `nsfw=true`, pero sí aparece al pedir la ficha.
- **Valores desconocidos:** el campo falta, o llega como 0 o texto vacío.
- **Paginación:** pasado el final responde 200 con una lista vacía.
- **Listas:** el progreso se llama `num_episodes_watched` en las respuestas y `num_watched_episodes` al enviarlo. Prioridad, repeticiones, etiquetas y comentarios solo llegan si se piden. Un estado del otro tipo responde 400.
- **Cambios:** añadir, actualizar y borrar comprobado con una cuenta real. Actualizar un campo conserva los demás, y la respuesta trae la entrada completa, etiquetas y comentarios incluidos.

## Clientes

- **Claude Code 2.1:** muestra la confirmación, pero solo sus tres primeras líneas y cortadas al ancho de la ventana. Por eso el resumen ocupa tres: título, valores cortos y textos. Un comentario largo puede no verse entero.
- **Claude Code sin interfaz (`claude -p`):** rechaza la confirmación, así que no puede hacer cambios.
- **Servidor publicado** (2026-12-21): Claude, Gemini y Muse completan el login. Desde Claude se comprobaron las lecturas, con perfil y listas reales. También añadir, cambiar y borrar un anime, con su aviso de confirmación cada vez. Faltan por probar los cambios de manga con una cuenta real, y el uso de las herramientas desde Gemini y Muse.
- **Consultas simultáneas:** con ocho a la vez, alguna puede recibir el aviso de límite y tiene que repetirse unos segundos después.

## Pendiente

- Abrirlo a otras personas. Por ahora es de uso personal: `ALLOWED_USERS` solo admite la cuenta del autor. Antes hay que avisar a MyAnimeList y esperar su respuesta: ver [DEPLOY.md](DEPLOY.md).
