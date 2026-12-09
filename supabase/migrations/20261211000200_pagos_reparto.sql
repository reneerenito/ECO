-- =====================================================================
-- ECO · Reparto de pagos (autor: Persona 3 · revisa y aplica: Persona 1)
--
-- Liquida, por creador y por periodo, lo cobrado por sus obras en `consultas`:
--   * Ingreso = consultas con resultado = 'respondida' AND pagada = true (regla de P2), sumando costo.
--     Cada fila de consultas pertenece a UNA obra y la obra a UN creador; por eso el reparto es
--     proporcional al uso: cada creador recibe lo que cobraron sus obras.
--   * comision     = round(total_cobrado × comision_pct / 100, 4)
--   * monto_creador = total_cobrado − comision        (así comision + monto_creador = total, sin perder centavos)
--   * El porcentaje aplicado se guarda en pagos.comision_pct.
--
-- Garantías:
--   * Idempotente: on conflict (creador_id, periodo_inicio, periodo_fin) do nothing (pago_periodo_unico).
--     Repetir un periodo, o reanudar tras un fallo, no duplica pagos.
--   * Sin ejecuciones simultáneas: pg_advisory_xact_lock.
--   * Atómico: un solo insert ... select para todos los creadores, en una transacción.
--   * Solo periodos CERRADOS en la zona horaria del reparto, y sin traslapes con liquidaciones de
--     otras fechas (la restricción única solo evita el MISMO periodo).
--   * Solo service_role (y postgres, que corre pg_cron) puede ejecutar estas funciones.
--
-- Decisiones PROVISIONALES (pendientes de confirmar por el equipo; ver docs/p3/pagos-reparto.md):
--   * Zona horaria America/Mexico_City (parámetro p_zona).
--   * Liquidación mensual el día 1 a las 06:15 UTC (00:15 en la Ciudad de México), del mes anterior.
--   * El paso pendiente → pagado lo hace el operador (pagos_marcar_pagados_simulado), no el cron.
--
-- No crea tablas ni cambia columnas. Reversión:
--   select cron.unschedule('pagos_reparto_mensual');
--   drop function if exists public.pagos_marcar_pagados_simulado(date, date);
--   drop function if exists public.pagos_liquidar_mes_anterior(numeric, text);
--   drop function if exists public.pagos_liquidar_periodo(date, date, numeric, text);
-- =====================================================================

-- ---------------------------------------------------------------------
-- pagos_liquidar_periodo: liquida un periodo [p_inicio, p_fin] (fechas locales, ambos inclusivos)
-- ---------------------------------------------------------------------
create or replace function public.pagos_liquidar_periodo(
  p_inicio       date,
  p_fin          date,
  p_comision_pct numeric default 15.00,
  p_zona         text    default 'America/Mexico_City'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_hoy        date;
  v_desde      timestamptz;
  v_hasta      timestamptz;
  v_creadores  integer;
  v_insertados integer;
begin
  -- Validaciones ------------------------------------------------------
  if p_inicio is null or p_fin is null or p_fin < p_inicio then
    raise exception 'Periodo inválido: % a %', p_inicio, p_fin using errcode = '22023';
  end if;
  if p_comision_pct is null or p_comision_pct < 0 or p_comision_pct > 100
     or p_comision_pct <> round(p_comision_pct, 2) then
    raise exception 'comision_pct debe estar entre 0 y 100, con hasta 2 decimales (recibido: %)', p_comision_pct
      using errcode = '22023';
  end if;
  if p_zona is null or not exists (select 1 from pg_timezone_names where name = p_zona) then
    raise exception 'Zona horaria desconocida: %', p_zona using errcode = '22023';
  end if;

  v_hoy := (now() at time zone p_zona)::date;
  if p_fin >= v_hoy then
    raise exception 'El periodo % a % todavía no cierra en %: solo se liquidan periodos terminados.',
      p_inicio, p_fin, p_zona using errcode = '22023';
  end if;

  -- Un solo reparto a la vez (el cron y el operador no pueden cruzarse).
  perform pg_advisory_xact_lock(hashtext('eco.pagos_reparto'));

  if exists (
    select 1 from pagos
     where daterange(periodo_inicio, periodo_fin, '[]') && daterange(p_inicio, p_fin, '[]')
       and not (periodo_inicio = p_inicio and periodo_fin = p_fin)
  ) then
    raise exception 'El periodo % a % se traslapa con una liquidación de otras fechas: se cobraría dos veces.',
      p_inicio, p_fin using errcode = '23P01';
  end if;

  -- Límites del periodo como instantes: medianoche local de p_inicio y del día siguiente a p_fin.
  v_desde := p_inicio::timestamp at time zone p_zona;
  v_hasta := (p_fin + 1)::timestamp at time zone p_zona;

  -- Reparto -----------------------------------------------------------
  with cobradas as (
    select o.creador_id,
           count(*)::integer as num_consultas,
           sum(c.costo)      as total
      from consultas c
      join obras o on o.id = c.obra_id
     where c.resultado = 'respondida'
       and c.pagada
       and c.creado_en >= v_desde
       and c.creado_en <  v_hasta
     group by o.creador_id
  ),
  insertados as (
    insert into pagos (creador_id, periodo_inicio, periodo_fin, num_consultas, total_cobrado,
                       comision_pct, comision, monto_creador, estado)
    select creador_id, p_inicio, p_fin, num_consultas, total,
           p_comision_pct,
           round(total * p_comision_pct / 100, 4),
           total - round(total * p_comision_pct / 100, 4),
           'pendiente'
      from cobradas
     order by creador_id
    on conflict on constraint pago_periodo_unico do nothing
    returning 1
  )
  select (select count(*) from cobradas), (select count(*) from insertados)
    into v_creadores, v_insertados;

  return jsonb_build_object(
    'periodo_inicio', p_inicio,
    'periodo_fin', p_fin,
    'zona', p_zona,
    'comision_pct', p_comision_pct,
    'creadores_con_ingresos', v_creadores,
    'insertados', v_insertados,
    'ya_liquidados', v_creadores - v_insertados
  );
end $$;

comment on function public.pagos_liquidar_periodo(date, date, numeric, text) is
  'P3 · Liquida en pagos lo cobrado (consultas respondida + pagada) por creador en [p_inicio, p_fin] local. Idempotente.';

-- ---------------------------------------------------------------------
-- pagos_liquidar_mes_anterior: lo que ejecuta pg_cron
-- ---------------------------------------------------------------------
create or replace function public.pagos_liquidar_mes_anterior(
  p_comision_pct numeric default 15.00,
  p_zona         text    default 'America/Mexico_City'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mes_actual date := date_trunc('month', (now() at time zone p_zona)::date)::date;
begin
  return public.pagos_liquidar_periodo(
    (v_mes_actual - interval '1 month')::date,
    v_mes_actual - 1,
    p_comision_pct,
    p_zona
  );
end $$;

comment on function public.pagos_liquidar_mes_anterior(numeric, text) is
  'P3 · Liquida el mes calendario anterior (zona p_zona). La programa pg_cron: pagos_reparto_mensual.';

-- ---------------------------------------------------------------------
-- pagos_marcar_pagados_simulado: ledger simulado del MVP (lo ejecuta el operador)
-- ---------------------------------------------------------------------
create or replace function public.pagos_marcar_pagados_simulado(p_inicio date, p_fin date)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_marcados integer;
begin
  perform pg_advisory_xact_lock(hashtext('eco.pagos_reparto'));
  update pagos
     set estado = 'pagado',
         referencia_externa = 'SIM-' || to_char(periodo_inicio, 'YYYYMM') || '-' || left(replace(id::text, '-', ''), 8)
   where periodo_inicio = p_inicio
     and periodo_fin = p_fin
     and estado = 'pendiente';          -- idempotente: lo ya pagado o cancelado no se toca
  get diagnostics v_marcados = row_count;
  return v_marcados;
end $$;

comment on function public.pagos_marcar_pagados_simulado(date, date) is
  'P3 · MVP: marca como pagadas (simulado, referencia SIM-...) las liquidaciones pendientes de un periodo.';

-- ---------------------------------------------------------------------
-- Permisos: Supabase concede EXECUTE a todos por defecto; solo el servidor puede repartir.
-- ---------------------------------------------------------------------
revoke all on function public.pagos_liquidar_periodo(date, date, numeric, text) from public, anon, authenticated;
revoke all on function public.pagos_liquidar_mes_anterior(numeric, text)        from public, anon, authenticated;
revoke all on function public.pagos_marcar_pagados_simulado(date, date)         from public, anon, authenticated;
grant execute on function public.pagos_liquidar_periodo(date, date, numeric, text) to service_role;
grant execute on function public.pagos_liquidar_mes_anterior(numeric, text)        to service_role;
grant execute on function public.pagos_marcar_pagados_simulado(date, date)         to service_role;

-- ---------------------------------------------------------------------
-- pg_cron: día 1 de cada mes a las 06:15 UTC = 00:15 en la Ciudad de México (sin horario de verano).
-- Los 15 minutos de margen evitan perder una consulta cuya transacción empezó a las 23:59:59 y
-- terminó después de medianoche. Mismo patrón defensivo que 20261210001300_auditoria_cron.sql.
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'pagos_reparto_mensual';
    perform cron.schedule('pagos_reparto_mensual', '15 6 1 * *', 'select public.pagos_liquidar_mes_anterior()');
  else
    raise notice 'pg_cron no está disponible: el reparto mensual no quedó programado';
  end if;
exception when others then
  raise notice 'no se pudo programar el reparto mensual con pg_cron: %', sqlerrm;
end
$$;
