-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Retención de prompts y respuestas (T24)
-- Spec: .kiro/specs/auditoria-canarios/design.md §5.3; requirements R7.8 [DECISION D3].
--
-- auditoria_purgar_retencion(dias): deja en null `prompt` y `respuesta` de los sondeos terminados hace más de
-- `dias` días. Conserva hash_prompt, hash_respuesta, costo, latencia, estado y todo lo que usa la estadística,
-- así que una corrida ya evaluada se puede seguir auditando por hashes. Devuelve cuántos sondeos tocó.
-- Solo `service_role`. Repetirla no cambia nada (solo toca filas que todavía tienen texto).
--
-- Número 1200 (y 1300 para el cron): después de 1100, la última ya aplicada.
-- Idempotente: "create or replace".
--
-- Reversión:
--   drop function if exists public.auditoria_purgar_retencion(integer);
-- =====================================================================

create or replace function public.auditoria_purgar_retencion(p_dias integer default 90)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_filas integer;
begin
  if p_dias is null or p_dias < 1 then
    raise exception 'auditoria_purgar_retencion: dias debe ser un entero >= 1' using errcode = '22023';
  end if;
  update auditoria_sondeos
     set prompt = null, respuesta = null
   where terminado_en is not null
     and terminado_en < now() - make_interval(days => p_dias)
     and (prompt is not null or respuesta is not null);
  get diagnostics v_filas = row_count;
  return v_filas;
end;
$$;

revoke execute on function public.auditoria_purgar_retencion(integer) from public, anon, authenticated;
grant execute on function public.auditoria_purgar_retencion(integer) to service_role;
