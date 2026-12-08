-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Borrado de los datos de auditoría de un titular
-- Spec: .kiro/specs/auditoria-canarios/design.md §5.3 y §17; requirements R15.7.
--
-- auditoria_borrar_datos_de_creador(creador_id): marca sus canarios activos con retiro_pedido = true y borra
-- sus preferencias, resultados, sondeos y envíos, y las filas de `auditorias` (tabla de P1) que la publicación
-- creó para sus resultados. Los canarios no se borran aquí: la Edge Function retira primero el canario de cada
-- fragmento (necesita el embedding) y después borra el canario (auditoria_borrar_canarios_retirados).
--
-- Si el titular tiene pruebas en una corrida preregistrada que todavía no terminó, NO borra nada y responde
-- `corrida_en_curso`: quitar pruebas de una familia preregistrada rompería la corrección de Holm. El operador
-- espera a que termine o la cancela, y repite el borrado.
--
-- Número 0900: después de 0800 (la última ya aplicada). En local se aplica con `supabase db reset`.
-- Idempotente: "create or replace".
--
-- Reversión:
--   drop function if exists public.auditoria_borrar_datos_de_creador(uuid),
--     public.auditoria_borrar_canarios_retirados(uuid);
-- =====================================================================

create or replace function public.auditoria_borrar_datos_de_creador(p_creador_id uuid)
returns table (
  estado        text,
  preferencias  integer,
  resultados    integer,
  sondeos       integer,
  envios        integer,
  auditorias    integer,
  canarios      integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_pref  integer;
  v_res   integer;
  v_son   integer;
  v_env   integer;
  v_aud   integer;
  v_can   integer;
begin
  if p_creador_id is null then
    raise exception 'auditoria_borrar_datos_de_creador: creador_id nulo' using errcode = '22023';
  end if;
  -- bloquea al titular para que una planeación concurrente no le agregue pruebas a mitad del borrado
  perform 1 from creadores where id = p_creador_id for update;
  if not found then
    return query select 'creador_inexistente', 0, 0, 0, 0, 0, 0;
    return;
  end if;

  if exists (
    select 1 from auditoria_resultados r join auditoria_corridas c on c.id = r.corrida_id
     where r.creador_id = p_creador_id and c.preregistrada_en is not null and c.fase <> 'terminada'
       and c.estado not in ('fallida', 'cancelada')
  ) then
    return query select 'corrida_en_curso', 0, 0, 0, 0, 0, 0;
    return;
  end if;

  update auditoria_canarios set retiro_pedido = true
   where creador_id = p_creador_id and tipo = 'real' and retirado_en is null;
  get diagnostics v_can = row_count;

  -- filas de `auditorias` (P1) creadas por la publicación para resultados de este titular
  with borradas as (
    delete from auditorias a
     using auditoria_resultados r
     where r.creador_id = p_creador_id and r.auditoria_id = a.id
    returning a.id
  ) select count(*) into v_aud from borradas;

  delete from auditoria_sondeos where creador_id = p_creador_id;
  get diagnostics v_son = row_count;
  delete from auditoria_resultados where creador_id = p_creador_id;
  get diagnostics v_res = row_count;
  delete from auditoria_envios where creador_id = p_creador_id;
  get diagnostics v_env = row_count;
  delete from auditoria_preferencias where creador_id = p_creador_id;
  get diagnostics v_pref = row_count;

  return query select 'borrado', v_pref, v_res, v_son, v_env, v_aud, v_can;
end $$;

-- Borra los canarios ya retirados (y los simulados o publicados, que no tocan fragmentos) de un titular. Se llama
-- solo desde el borrado de sus datos, despues de retirar cada canario (el retiro vuelve retiro_pedido a false).
-- Los servidos que no se pudieron retirar (contenido_modificado) se conservan para que el operador los revise.
create or replace function public.auditoria_borrar_canarios_retirados(p_creador_id uuid)
returns table (borrados integer, pendientes integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_borrados   integer;
  v_pendientes integer;
begin
  delete from auditoria_canarios
   where creador_id = p_creador_id and tipo = 'real'
     and (retirado_en is not null or siembra <> 'servido');
  get diagnostics v_borrados = row_count;
  select count(*) into v_pendientes from auditoria_canarios where creador_id = p_creador_id;
  return query select v_borrados, v_pendientes;
end $$;

revoke all on function public.auditoria_borrar_datos_de_creador(uuid) from public, anon, authenticated;
grant execute on function public.auditoria_borrar_datos_de_creador(uuid) to service_role;
revoke all on function public.auditoria_borrar_canarios_retirados(uuid) from public, anon, authenticated;
grant execute on function public.auditoria_borrar_canarios_retirados(uuid) to service_role;
