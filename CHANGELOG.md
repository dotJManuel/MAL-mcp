# Cambios

## Sin publicar

- Conexión con la API de MyAnimeList: ritmo compartido entre instancias (una petición por
  segundo, con ráfagas cortas), tiempos límite, reintentos, cancelación, errores tipados y
  caché solo de datos públicos. Aún no la usa ninguna herramienta.
- Base del proyecto: endpoint MCP sin estado en `/mcp` (protocolo 2026-07-28 y clientes de
  2025), `/health`, validación de Host y Origin, rechazo de peticiones sin cifrar, registros
  sin credenciales, paquete para Vercel, tests y CI.
