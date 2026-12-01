# Diseño · Datos e ingesta

## Componentes
- **Postgres (Supabase)**: 4 migraciones en `supabase/migrations/` (esquema, RLS, Storage, búsqueda).
- **Storage**: bucket privado `originales`, ruta `{creador_id}/{obra_id}/original.{ext}`.
- **Edge Function `obras`**: `POST /obras`, `GET /obras/feeds`, `POST /obras/reindexar`.
- **n8n**: `rss_a_obras.json` (cada 6 h).

## Flujo de POST /obras
1. Autenticar: JWT del creador o `x-eco-ingesta-key`.
2. Leer archivo / contenido / URL → bytes + mime.
3. SHA-256 → revisar duplicados (hash o guid_rss).
4. Extraer texto: PDF (unpdf), .docx (fflate + XML), HTML, Markdown, texto.
5. Subir original a Storage → insertar obra `procesando` (la BD pone `sellado_en`).
6. Fragmentar (párrafos → oraciones → palabras, solape de 150) → embeddings gte-small para los
   primeros 20 → insertar fragmentos → obra `lista`.

## Búsqueda híbrida
Reciprocal Rank Fusion (k = 60) entre distancia coseno (pgvector, índice HNSW) y `ts_rank_cd`
sobre `to_tsvector('spanish')` con consulta en modo "O".

## Decisiones
- gte-small (384) en Edge Runtime: sin costo ni llave externa.
- Las obras se insertan solo vía `/obras`, para garantizar hash y sello.
- `buscar_fragmentos` no aplica el cobro: devuelve regla y precio y `/consulta` decide.
