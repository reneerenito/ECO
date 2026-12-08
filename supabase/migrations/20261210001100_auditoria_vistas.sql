-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Vista de métricas (T21)
-- Spec: .kiro/specs/auditoria-canarios/design.md §14; requirements R14.3.
--
-- auditoria_metricas: una fila por (corrida, modelo) con los sondeos por estado, el costo, la latencia p50 y p95
-- y los errores por tipo. Solo `service_role`: ni anon ni authenticated pueden leerla.
--
-- Número 1100 y no 0700 como decía el diseño: 0800, 0900 y 1000 ya están aplicadas y `supabase db push`
-- rechaza una migración con número menor que otra ya aplicada.
-- Idempotente: "create or replace view" y los revoke/grant se pueden repetir.
--
-- Reversión:
--   drop view if exists public.auditoria_metricas;
-- =====================================================================

create or replace view public.auditoria_metricas as
select s.corrida_id,
       s.modelo_id,
       m.proveedor,
       m.id_modelo,
       count(*)::int                                                      as sondeos,
       count(*) filter (where s.estado = 'pendiente')::int                as sondeos_pendiente,
       count(*) filter (where s.estado = 'reservado')::int                as sondeos_reservado,
       count(*) filter (where s.estado = 'ok')::int                       as sondeos_ok,
       count(*) filter (where s.estado = 'error')::int                    as sondeos_error,
       count(*) filter (where s.estado = 'omitido')::int                  as sondeos_omitido,
       count(*) filter (where s.estado = 'cancelado')::int                as sondeos_cancelado,
       coalesce(sum(s.costo_usd), 0)::numeric(12, 6)                      as costo_usd,
       (percentile_cont(0.5) within group (order by s.latencia_ms)
          filter (where s.latencia_ms is not null))::double precision     as latencia_p50_ms,
       (percentile_cont(0.95) within group (order by s.latencia_ms)
          filter (where s.latencia_ms is not null))::double precision     as latencia_p95_ms,
       coalesce((
         select jsonb_object_agg(e.tipo_error, e.n)
           from (select s2.tipo_error, count(*) as n
                   from auditoria_sondeos s2
                  where s2.corrida_id = s.corrida_id and s2.modelo_id = s.modelo_id
                    and s2.tipo_error is not null
                  group by s2.tipo_error) e
       ), '{}'::jsonb)                                                    as errores_por_tipo
  from auditoria_sondeos s
  join auditoria_modelos m on m.id = s.modelo_id
 group by s.corrida_id, s.modelo_id, m.proveedor, m.id_modelo;

revoke all on public.auditoria_metricas from public, anon, authenticated;
grant select on public.auditoria_metricas to service_role;
