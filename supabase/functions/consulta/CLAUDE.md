# CLAUDE.md · Módulo API de acceso y medidor (Persona 2)

Trabaja SOLO en estos archivos:
- `supabase/functions/consulta/`
- la sección `/consulta` de `docs/openapi.yaml`
- `pruebas/consulta_curls.txt` y el agente de prueba `n8n/agente_prueba_consulta.json`

No edites `supabase/functions/obras/`, `supabase/functions/_shared/`, `supabase/migrations/` ni `seed.sql`
(son de la Persona 1), ni nada en `web/` (Persona 3). Si hace falta un cambio de esquema, se pide por PR.

## Reglas
- La lógica del semáforo vive en `semaforo.ts` (pura, sin base de datos) y se prueba en `semaforo.test.ts`.
  `index.ts` solo hace HTTP, API key, límites, búsqueda y registro.
- Se cobra `precio_por_consulta` una vez por obra por solicitud. Una fila en `consultas` por obra usada.
- 402: obras de pago como `pago_requerido`, `pagada = false`. Pagado: `respondida`, `pagada = true`.
- Embeddings de la pregunta: siempre `embeber()` de `_shared/embeddings.ts` (gte-small, 384 dims).
- Errores con `error()` de `_shared/http.ts`: `{ error: { codigo, mensaje } }`.
- Nunca guardar la API key en claro: solo su SHA-256.
- Umbral de relevancia: `SIMILITUD_MINIMA` (constante en `index.ts`, se calibra con la sección A de las pruebas); filtro en `filtrarRelevantes`.
- Compradores y llaves se crean con `sql/crear_comprador_y_llave.sql` en el SQL Editor.
- Pruebas manuales con curl: `pruebas/consulta_curls.txt` (raíz del repo).
- Textos, nombres y mensajes en español.

## Comandos (sin Docker, contra el proyecto en la nube)
- `deno test supabase/functions/consulta/` — pruebas del semáforo
- `npx supabase login` — una sola vez
- `npx supabase functions deploy consulta --no-verify-jwt --use-api --project-ref nezmzvsqlqgiecuhmpxn`
