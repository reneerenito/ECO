-- =====================================================================
-- ECO · buscar_fragmentos(pregunta, n)   — contrato Persona 1 → Persona 2
--
-- Búsqueda híbrida: combina búsqueda semántica (pgvector) con búsqueda de
-- texto en español, usando Reciprocal Rank Fusion (RRF).
--   * Si llega pregunta_embedding (384 dims, gte-small), usa ambas.
--   * Si no llega, funciona solo con texto (útil para mocks y pruebas).
--
-- NO aplica el semáforo de cobro (eso es de /consulta), pero:
--   * nunca devuelve obras "prohibido"
--   * solo devuelve obras en estado "lista"
--   * devuelve regla y precio para que /consulta decida (libre / 402).
--
-- Solo la puede ejecutar service_role: si anon pudiera llamarla por RPC,
-- cualquiera leería contenido de pago gratis.
-- =====================================================================

create or replace function public.buscar_fragmentos(
  pregunta           text,
  n                  integer default 5,
  pregunta_embedding extensions.vector(384) default null,
  solo_obra          uuid default null
)
returns table (
  fragmento_id        bigint,
  obra_id             uuid,
  creador_id          uuid,
  autor               text,
  titulo              text,
  url_origen          text,
  contenido           text,
  regla               public.regla_obra,
  precio_por_consulta numeric,
  similitud           double precision,   -- 0..1, null si no hubo embedding
  puntaje             double precision    -- puntaje RRF, mayor es mejor
)
language sql
stable
set search_path = public, extensions
as $$
  with
  parametros as (
    select greatest(1, least(coalesce(n, 5), 50)) as k,
           -- consulta de texto en modo "O": basta con que coincida alguna palabra
           to_tsquery('simple',
             coalesce(nullif(replace(plainto_tsquery('spanish', coalesce(pregunta, ''))::text,
                                     ' & ', ' | '), ''), '')) as q
  ),
  candidatos as (
    select f.id, f.embedding, f.fts
    from fragmentos f
    join obras o on o.id = f.obra_id
    where o.estado = 'lista'
      and o.regla <> 'prohibido'
      and (solo_obra is null or o.id = solo_obra)
  ),
  semantica as (
    select c.id,
           1 - (c.embedding <=> pregunta_embedding) as similitud,
           row_number() over (order by c.embedding <=> pregunta_embedding) as rango
    from candidatos c, parametros p
    where pregunta_embedding is not null and c.embedding is not null
    order by c.embedding <=> pregunta_embedding
    limit (select k * 4 from parametros)
  ),
  texto as (
    select c.id,
           row_number() over (order by ts_rank_cd(c.fts, p.q) desc) as rango
    from candidatos c, parametros p
    where c.fts @@ p.q
    order by ts_rank_cd(c.fts, p.q) desc
    limit (select k * 4 from parametros)
  ),
  fusion as (
    select coalesce(s.id, t.id) as id,
           s.similitud,
           coalesce(1.0 / (60 + s.rango), 0) + coalesce(1.0 / (60 + t.rango), 0) as puntaje
    from semantica s
    full outer join texto t on t.id = s.id
  )
  select f.id, o.id, cr.id, cr.nombre, o.titulo, o.url_origen, f.contenido,
         o.regla, o.precio_por_consulta,
         fu.similitud::double precision, fu.puntaje::double precision
  from fusion fu
  join fragmentos f on f.id = fu.id
  join obras o      on o.id = f.obra_id
  join creadores cr on cr.id = o.creador_id
  order by fu.puntaje desc, f.id
  limit (select k from parametros)
$$;

comment on function public.buscar_fragmentos(text, integer, extensions.vector, uuid) is
  'Contrato P1→P2. Devuelve los n fragmentos más relevantes (máx. 50) de obras listas y no prohibidas, con regla y precio.';

revoke execute on function public.buscar_fragmentos(text, integer, extensions.vector, uuid)
  from public, anon, authenticated;
grant execute on function public.buscar_fragmentos(text, integer, extensions.vector, uuid)
  to service_role;
