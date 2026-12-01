# CLAUDE.md · Módulo de datos e ingesta (Persona 1)

Trabaja SOLO en estos archivos:
- `supabase/migrations/`, `supabase/seed.sql`
- `supabase/functions/obras/`, `supabase/functions/_shared/`
- `n8n/rss_a_obras.json`, `docs/contratos.md`, la sección /obras de `docs/openapi.yaml`

No edites `supabase/functions/consulta/` (Persona 2) ni nada en `web/` (Persona 3).

## Reglas
- Nunca modifiques una migración existente: crea una nueva con `npx supabase migration new <nombre>`.
- Toda tabla nueva lleva `enable row level security` y sus políticas en la misma migración.
- `buscar_fragmentos` es un contrato con la Persona 2: no cambies su firma ni sus columnas de salida
  sin avisar; agregar parámetros opcionales al final sí se vale.
- Embeddings: siempre `gte-small` (384 dims) vía `_shared/embeddings.ts`.
- Errores de las Edge Functions con el formato `{ error: { codigo, mensaje } }` (`_shared/http.ts`).
- Textos, nombres de columnas y mensajes en español.

## Comandos
- `npx supabase db reset` — reaplica migraciones + seed en local
- `npx supabase functions serve --env-file supabase/functions/.env`
- `deno test supabase/functions/_shared/` — pruebas unitarias
