# Cambios

## Sin publicar

- Página de cuenta para gestionar conexiones y borrar los datos, claves para clientes sin
  navegador y política de privacidad, que se acepta antes de entrar.
- Login con MyAnimeList mediante OAuth 2.1, con consentimiento por cliente, tokens cifrados
  por conexión y renovación con bloqueo entre instancias. `/mcp` exige haber iniciado sesión.
- Herramienta `get_my_profile`.
- Herramientas de lectura pública: `search_titles`, `get_title`, `get_anime_ranking`,
  `get_manga_ranking` y `get_seasonal_anime`.
- Conexión con la API de MyAnimeList: ritmo compartido entre instancias (una petición por
  segundo, con ráfagas cortas), tiempos límite, reintentos, cancelación, errores tipados y
  caché solo de datos públicos.
- Base del proyecto: endpoint MCP sin estado en `/mcp` (protocolo 2026-07-28 y clientes de
  2025), `/health`, validación de Host y Origin, rechazo de peticiones sin cifrar, registros
  sin credenciales, paquete para Vercel, tests y CI.
