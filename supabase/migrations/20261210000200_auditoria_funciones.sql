-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Funciones SQL y triggers
-- Spec: .kiro/specs/auditoria-canarios/design.md §5.3, §6.3, §8.5 y §9
--
-- Todas las funciones auditoria_* son security definer, con search_path fijo, y
-- solo las ejecuta service_role (las Edge Functions). anon y authenticated no.
-- Idempotente: "create or replace" y "drop trigger if exists".
--
-- Reversión:
--   drop trigger if exists auditoria_corridas_inmutable on public.auditoria_corridas;
--   drop trigger if exists auditoria_sondeos_preregistro on public.auditoria_sondeos;
--   drop trigger if exists auditoria_resultados_preregistro on public.auditoria_resultados;
--   drop trigger if exists auditoria_preferencias_tocar on public.auditoria_preferencias;
--   drop trigger if exists auditoria_modelos_tocar on public.auditoria_modelos;
--   drop function if exists public.auditoria_consentimiento(uuid, text),
--     public.auditoria_sha256(text), public.auditoria_preregistrar(uuid),
--     public.auditoria_tomar_lote(uuid, uuid, integer), public.auditoria_soltar_lote(uuid, uuid),
--     public.auditoria_reservar_sondeos(uuid, uuid, integer, integer, text, text[]),
--     public.auditoria_guardar_sondeo(uuid, uuid, jsonb), public.auditoria_holm_ordenar(uuid),
--     public.auditoria_holm_ajustar(uuid, integer, integer),
--     public.auditoria_publicar_corrida(uuid, integer),
--     public.auditoria_corridas_inmutable(), public.auditoria_sondeos_preregistro(),
--     public.auditoria_resultados_preregistro(), public.auditoria_tocar_actualizado_en();
-- =====================================================================

-- ---------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------

-- SHA-256 en hex de un texto UTF-8.
create or replace function public.auditoria_sha256(texto text)
returns text
language sql
immutable
strict
set search_path = public, pg_temp
as $$
  select encode(extensions.digest(convert_to(texto, 'UTF8'), 'sha256'), 'hex')
$$;

-- Consentimiento vigente: la preferencia del titular o, si no tiene fila, el valor por defecto.
-- por_defecto: 'opt_in' (sin fila no se audita) u 'opt_out' (sin fila sí se audita).
create or replace function public.auditoria_consentimiento(p_creador_id uuid, p_por_defecto text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_activa boolean;
begin
  if p_por_defecto is null or p_por_defecto not in ('opt_in', 'opt_out') then
    raise exception 'auditoria_consentimiento: por_defecto invalido (%)', p_por_defecto
      using errcode = '22023';
  end if;
  select auditoria_activa into v_activa
  from auditoria_preferencias where creador_id = p_creador_id;
  if found then
    return v_activa;
  end if;
  return p_por_defecto = 'opt_out';
end $$;

-- ---------------------------------------------------------------------
-- Preregistro (design §3, R6)
-- Fija hash de prompts, número de sondeos y de pruebas, y la fecha, una sola vez.
-- Llamarla otra vez devuelve la corrida sin cambios.
-- hash_prompts = sha256( concatenación de hash_prompt ordenados por clave_idempotencia, sin separador )
-- ---------------------------------------------------------------------
create or replace function public.auditoria_preregistrar(p_corrida_id uuid)
returns public.auditoria_corridas
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_corrida auditoria_corridas;
  v_hash text;
  v_sondeos integer;
  v_pruebas integer;
begin
  select * into v_corrida from auditoria_corridas where id = p_corrida_id for update;
  if not found then
    raise exception 'auditoria_preregistrar: corrida % no existe', p_corrida_id using errcode = 'P0002';
  end if;
  if v_corrida.preregistrada_en is not null then
    return v_corrida;
  end if;
  if v_corrida.estado <> 'programada' then
    raise exception 'auditoria_preregistrar: la corrida esta en estado %', v_corrida.estado
      using errcode = '55000';
  end if;

  select auditoria_sha256(coalesce(string_agg(hash_prompt, '' order by clave_idempotencia), '')),
         count(*)
    into v_hash, v_sondeos
  from auditoria_sondeos where corrida_id = p_corrida_id;

  select count(*) into v_pruebas from auditoria_resultados where corrida_id = p_corrida_id;

  update auditoria_corridas
     set hash_prompts      = v_hash,
         sondeos_planeados = v_sondeos,
         pruebas_planeadas = v_pruebas,
         preregistrada_en  = now(),
         estado            = 'en_curso',
         iniciada_en       = coalesce(iniciada_en, now())
   where id = p_corrida_id
  returning * into v_corrida;
  return v_corrida;
end $$;

-- ---------------------------------------------------------------------
-- Arriendo: una sola invocación de "ejecutar" por corrida a la vez (design §9.2)
-- Devuelve true si el lote obtuvo (o renovó) el arriendo.
-- ---------------------------------------------------------------------
create or replace function public.auditoria_tomar_lote(p_corrida_id uuid, p_lote_id uuid, p_segundos integer)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_filas integer;
begin
  if p_segundos is null or p_segundos <= 0 then
    raise exception 'auditoria_tomar_lote: segundos debe ser > 0' using errcode = '22023';
  end if;
  update auditoria_corridas
     set lote_activo_id = p_lote_id,
         lote_activo_hasta = now() + make_interval(secs => p_segundos)
   where id = p_corrida_id
     and (lote_activo_id is null or lote_activo_id = p_lote_id or lote_activo_hasta < now());
  get diagnostics v_filas = row_count;
  return v_filas = 1;
end $$;

create or replace function public.auditoria_soltar_lote(p_corrida_id uuid, p_lote_id uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update auditoria_corridas
     set lote_activo_id = null, lote_activo_hasta = null
   where id = p_corrida_id and lote_activo_id = p_lote_id
$$;

-- ---------------------------------------------------------------------
-- Reserva de sondeos (design §8.5, §9.2, §17)
--  1. Devuelve a pendiente las reservas vencidas y suma su cota a costo_incierto_usd.
--  2. Marca omitido lo que perdió consentimiento, obra lista, regla permitida, o regla
--     compatible con el tipo de sondeo (prefijo y continuacion solo en p_reglas_prefijo).
--  3. Reserva hasta p_max sondeos pendientes respetando no_antes_de, el límite por minuto
--     de cada modelo, el presupuesto global y el tope por titular (los controles no cuentan
--     para el tope por titular). Usa "for update skip locked".
--  No reserva nada si la corrida no está en_curso o si se pidió cancelar.
-- ---------------------------------------------------------------------
create or replace function public.auditoria_reservar_sondeos(
  p_corrida_id    uuid,
  p_lote_id       uuid,
  p_max           integer,
  p_segundos      integer,
  p_por_defecto   text,
  p_reglas_prefijo text[] default array['libre']
)
returns setof public.auditoria_sondeos
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_corrida        auditoria_corridas;
  v_vencido        numeric;
  v_reservados     numeric;
  v_comprometido   numeric;
  v_tope_titular   numeric;
  v_usado_titular  numeric;
  v_usados_minuto  integer;
  v_limite_minuto  integer;
  v_cantidad       integer := 0;
  v_candidato      auditoria_sondeos;
  v_reservado      auditoria_sondeos;
begin
  if p_max is null or p_max <= 0 or p_segundos is null or p_segundos <= 0 then
    raise exception 'auditoria_reservar_sondeos: max y segundos deben ser > 0' using errcode = '22023';
  end if;

  select * into v_corrida from auditoria_corridas where id = p_corrida_id for update;
  if not found then
    raise exception 'auditoria_reservar_sondeos: corrida % no existe', p_corrida_id using errcode = 'P0002';
  end if;
  if v_corrida.preregistrada_en is null then
    raise exception 'auditoria_reservar_sondeos: la corrida no esta preregistrada' using errcode = '55000';
  end if;
  if v_corrida.estado <> 'en_curso' or v_corrida.cancelacion_pedida then
    return;
  end if;

  -- 1. reservas vencidas
  with vencidos as (
    update auditoria_sondeos
       set estado = 'pendiente', lote_id = null, reservado_hasta = null
     where corrida_id = p_corrida_id and estado = 'reservado' and reservado_hasta < now()
    returning cota_usd
  )
  select coalesce(sum(cota_usd), 0) into v_vencido from vencidos;
  if v_vencido > 0 then
    update auditoria_corridas set costo_incierto_usd = costo_incierto_usd + v_vencido
     where id = p_corrida_id;
    v_corrida.costo_incierto_usd := v_corrida.costo_incierto_usd + v_vencido;
  end if;

  -- 2. omitir lo que ya no cumple (solo sondeos de obra)
  update auditoria_sondeos s
     set estado = 'omitido',
         terminado_en = now(),
         omitido_motivo = case
           when o.id is null then 'obra_borrada'
           when not auditoria_consentimiento(s.creador_id, p_por_defecto) then 'sin_consentimiento'
           when o.estado <> 'lista' then 'obra_no_lista'
           when o.regla = 'prohibido' then 'regla_prohibido'
           else 'regla_sin_prefijo'
         end
    from obras o
   where s.corrida_id = p_corrida_id
     and s.estado = 'pendiente'
     and s.obra_id = o.id
     and (   not auditoria_consentimiento(s.creador_id, p_por_defecto)
          or o.estado <> 'lista'
          or o.regla = 'prohibido'
          or (s.tipo in ('prefijo', 'continuacion') and not (o.regla::text = any (p_reglas_prefijo))));

  -- 3. reservar
  select coalesce(sum(cota_usd), 0) into v_reservados
  from auditoria_sondeos where corrida_id = p_corrida_id and estado = 'reservado';
  v_comprometido := v_corrida.costo_usd + v_corrida.costo_incierto_usd + v_reservados;
  v_tope_titular := v_corrida.pct_max_por_titular / 100.0 * v_corrida.presupuesto_max_usd;

  for v_candidato in
    select * from auditoria_sondeos
     where corrida_id = p_corrida_id
       and estado = 'pendiente'
       and (no_antes_de is null or no_antes_de <= now())
     order by clave_idempotencia
     for update skip locked
  loop
    exit when v_cantidad >= p_max;

    -- presupuesto global
    continue when v_comprometido + v_candidato.cota_usd > v_corrida.presupuesto_max_usd;

    -- tope por titular (los controles no tienen titular)
    if v_candidato.creador_id is not null then
      select coalesce(sum(case when estado = 'reservado' then cota_usd else coalesce(costo_usd, 0) end), 0)
        into v_usado_titular
      from auditoria_sondeos
      where corrida_id = p_corrida_id and creador_id = v_candidato.creador_id
        and estado in ('reservado', 'ok', 'error');
      continue when v_usado_titular + v_candidato.cota_usd > v_tope_titular;
    end if;

    -- límite por minuto del modelo (en todas las corridas)
    select limite_por_minuto into v_limite_minuto from auditoria_modelos where id = v_candidato.modelo_id;
    select count(*) into v_usados_minuto
    from auditoria_sondeos
    where modelo_id = v_candidato.modelo_id and iniciado_en > now() - interval '1 minute';
    continue when v_usados_minuto >= v_limite_minuto;

    update auditoria_sondeos
       set estado = 'reservado',
           lote_id = p_lote_id,
           reservado_hasta = now() + make_interval(secs => p_segundos),
           intentos = intentos + 1,
           iniciado_en = now()
     where id = v_candidato.id
    returning * into v_reservado;

    v_comprometido := v_comprometido + v_candidato.cota_usd;
    v_cantidad := v_cantidad + 1;
    return next v_reservado;
  end loop;
  return;
end $$;

-- ---------------------------------------------------------------------
-- Guardar el resultado de un sondeo (design §9.3)
-- Solo escribe si el sondeo sigue reservado por ese lote. Repetirlo no hace nada.
-- datos.estado: 'ok', 'error' o 'pendiente' (reintentar después de datos.no_antes_de).
-- Devuelve true si guardó.
-- ---------------------------------------------------------------------
create or replace function public.auditoria_guardar_sondeo(p_sondeo_id uuid, p_lote_id uuid, p_datos jsonb)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_estado  auditoria_estado_sondeo;
  v_costo   numeric;
  v_corrida uuid;
begin
  v_estado := (p_datos ->> 'estado')::auditoria_estado_sondeo;
  if v_estado not in ('ok', 'error', 'pendiente') then
    raise exception 'auditoria_guardar_sondeo: estado invalido (%)', v_estado using errcode = '22023';
  end if;
  v_costo := coalesce((p_datos ->> 'costo_usd')::numeric, 0);
  if v_costo < 0 then
    raise exception 'auditoria_guardar_sondeo: costo negativo' using errcode = '22023';
  end if;

  update auditoria_sondeos
     set estado              = v_estado,
         lote_id             = case when v_estado = 'pendiente' then null else lote_id end,
         reservado_hasta     = null,
         no_antes_de         = (p_datos ->> 'no_antes_de')::timestamptz,
         reintentos          = reintentos + coalesce((p_datos ->> 'reintentos')::integer, 0),
         temperatura         = (p_datos ->> 'temperatura')::numeric,
         max_tokens          = (p_datos ->> 'max_tokens')::integer,
         id_modelo_respuesta = p_datos ->> 'id_modelo_respuesta',
         respuesta           = p_datos ->> 'respuesta',
         hash_respuesta      = p_datos ->> 'hash_respuesta',
         respuesta_truncada  = (p_datos ->> 'respuesta_truncada')::boolean,
         tokens_entrada      = (p_datos ->> 'tokens_entrada')::integer,
         tokens_salida       = (p_datos ->> 'tokens_salida')::integer,
         latencia_ms         = (p_datos ->> 'latencia_ms')::integer,
         costo_usd           = coalesce(costo_usd, 0) + v_costo,
         detecto_objetivo    = (p_datos ->> 'detecto_objetivo')::boolean,
         detecto_control_id  = (p_datos ->> 'detecto_control_id')::uuid,
         tipo_error          = p_datos ->> 'tipo_error',
         error               = left(p_datos ->> 'error', 200),
         idioma_respaldo     = coalesce((p_datos ->> 'idioma_respaldo')::boolean, idioma_respaldo),
         terminado_en        = case when v_estado = 'pendiente' then null else now() end
   where id = p_sondeo_id and lote_id = p_lote_id and estado = 'reservado'
  returning corrida_id into v_corrida;

  if v_corrida is null then
    return false;
  end if;
  if v_costo > 0 then
    update auditoria_corridas set costo_usd = costo_usd + v_costo where id = v_corrida;
  end if;
  return true;
end $$;

-- ---------------------------------------------------------------------
-- Holm por lotes (design §6.3)
-- ordenar: rango_holm = 1..m por log_p_crudo ascendente, desempate por id; reinicia el avance.
-- ajustar: aplica los rangos [p_desde, p_hasta] en orden, partiendo del máximo acumulado
--          guardado. Los rangos ya aplicados (cursor_fase) se saltan, así que repetir un lote
--          no cambia nada. Un hueco (p_desde mayor que el siguiente pendiente) es un error.
--          Devuelve cuántos rangos quedan por aplicar.
-- ---------------------------------------------------------------------
create or replace function public.auditoria_holm_ordenar(p_corrida_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_m integer;
begin
  perform 1 from auditoria_corridas where id = p_corrida_id for update;
  if not found then
    raise exception 'auditoria_holm_ordenar: corrida % no existe', p_corrida_id using errcode = 'P0002';
  end if;
  with orden as (
    select id, row_number() over (order by log_p_crudo, id) as rango
    from auditoria_resultados where corrida_id = p_corrida_id
  )
  update auditoria_resultados r
     set rango_holm = o.rango, log_p_ajustado = null, p_ajustado = null
    from orden o where r.id = o.id;
  get diagnostics v_m = row_count;
  update auditoria_corridas set holm_max_log = null, cursor_fase = '0' where id = p_corrida_id;
  return v_m;
end $$;

create or replace function public.auditoria_holm_ajustar(p_corrida_id uuid, p_desde integer, p_hasta integer)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_corrida  auditoria_corridas;
  v_m        integer;
  v_aplicado integer;
  v_desde    integer;
  v_maximo   double precision;
  v_a        double precision;
  v_log      double precision;
  v_fila     record;
begin
  select * into v_corrida from auditoria_corridas where id = p_corrida_id for update;
  if not found then
    raise exception 'auditoria_holm_ajustar: corrida % no existe', p_corrida_id using errcode = 'P0002';
  end if;
  select count(*) into v_m from auditoria_resultados where corrida_id = p_corrida_id;
  if v_corrida.pruebas_planeadas is not null and v_corrida.pruebas_planeadas <> v_m then
    raise exception 'auditoria_holm_ajustar: % pruebas, % preregistradas', v_m, v_corrida.pruebas_planeadas
      using errcode = '55000';
  end if;
  if v_corrida.cursor_fase is null or v_corrida.cursor_fase !~ '^\d+$' then
    raise exception 'auditoria_holm_ajustar: falta llamar a auditoria_holm_ordenar' using errcode = '55000';
  end if;

  v_aplicado := v_corrida.cursor_fase::integer;
  v_desde := greatest(p_desde, v_aplicado + 1);
  if v_desde > v_aplicado + 1 then
    raise exception 'auditoria_holm_ajustar: hueco en los rangos (siguiente pendiente %)', v_aplicado + 1
      using errcode = '22023';
  end if;
  v_maximo := coalesce(v_corrida.holm_max_log, '-Infinity'::double precision);

  for v_fila in
    select id, rango_holm, log_p_crudo from auditoria_resultados
     where corrida_id = p_corrida_id and rango_holm between v_desde and least(p_hasta, v_m)
     order by rango_holm
  loop
    v_a := ln((v_m - v_fila.rango_holm + 1)::double precision) + v_fila.log_p_crudo;
    if v_a > v_maximo then
      v_maximo := v_a;
    end if;
    v_log := least(0, v_maximo);
    update auditoria_resultados set log_p_ajustado = v_log, p_ajustado = exp(v_log) where id = v_fila.id;
    v_aplicado := v_fila.rango_holm;
  end loop;

  update auditoria_corridas set holm_max_log = v_maximo, cursor_fase = v_aplicado::text
   where id = p_corrida_id;
  return v_m - v_aplicado;
end $$;

-- ---------------------------------------------------------------------
-- Publicación (design §3, §9.2)
-- Solo para corridas cerradas como completada, parcial o abortada_presupuesto, en fase publicar.
-- real: inserta hasta p_max filas en auditorias (una por prueba exacta) y guarda auditoria_id.
--       Cuando no queda ninguna, marca visible_titular en todas las pruebas en una sola sentencia
--       y pasa la fase a terminada.
-- simulado: no escribe en auditorias ni marca visible_titular; solo pasa a terminada.
-- Devuelve cuántas filas quedan por publicar.
-- ---------------------------------------------------------------------
create or replace function public.auditoria_publicar_corrida(p_corrida_id uuid, p_max integer)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_corrida  auditoria_corridas;
  v_fila     record;
  v_id       uuid;
  v_restante integer;
begin
  select * into v_corrida from auditoria_corridas where id = p_corrida_id for update;
  if not found then
    raise exception 'auditoria_publicar_corrida: corrida % no existe', p_corrida_id using errcode = 'P0002';
  end if;
  if v_corrida.fase = 'terminada' then
    return 0;
  end if;
  if v_corrida.fase <> 'publicar'
     or v_corrida.estado not in ('completada', 'parcial', 'abortada_presupuesto') then
    raise exception 'auditoria_publicar_corrida: fase % y estado % no se publican', v_corrida.fase, v_corrida.estado
      using errcode = '55000';
  end if;

  if v_corrida.modo = 'real' then
    for v_fila in
      select r.id, r.obra_id, r.k_detecciones, r.similitud, r.p_crudo,
             m.proveedor || '/' || m.id_modelo as modelo
        from auditoria_resultados r
        join auditoria_modelos m on m.id = r.modelo_id
       where r.corrida_id = p_corrida_id and r.prueba = 'exacta' and r.auditoria_id is null
       order by r.id
       limit greatest(p_max, 0)
       for update of r
    loop
      insert into auditorias (obra_id, modelo, prompt, respuesta, canario_detectado, similitud, p_valor, umbral)
      values (v_fila.obra_id, v_fila.modelo, null, null, v_fila.k_detecciones > 0, v_fila.similitud,
              v_fila.p_crudo, v_corrida.alfa)
      returning id into v_id;
      update auditoria_resultados set auditoria_id = v_id where id = v_fila.id;
    end loop;

    select count(*) into v_restante from auditoria_resultados
     where corrida_id = p_corrida_id and prueba = 'exacta' and auditoria_id is null;
    if v_restante > 0 then
      return v_restante;
    end if;
    update auditoria_resultados set visible_titular = true where corrida_id = p_corrida_id;
  end if;

  update auditoria_corridas set fase = 'terminada', terminada_en = coalesce(terminada_en, now())
   where id = p_corrida_id;
  return 0;
end $$;

-- =====================================================================
-- Triggers
-- =====================================================================

-- Campos del preregistro: una vez escritos (no nulos) no cambian.
create or replace function public.auditoria_corridas_inmutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.alfa is distinct from new.alfa
     or old.semilla is distinct from new.semilla
     or old.hash_configuracion is distinct from new.hash_configuracion
     or old.version_metodologia is distinct from new.version_metodologia
     or old.creada_en is distinct from new.creada_en
     or old.periodo is distinct from new.periodo
     or old.modo is distinct from new.modo
     or (old.hash_prompts is not null and old.hash_prompts is distinct from new.hash_prompts)
     or (old.sondeos_planeados is not null and old.sondeos_planeados is distinct from new.sondeos_planeados)
     or (old.pruebas_planeadas is not null and old.pruebas_planeadas is distinct from new.pruebas_planeadas)
     or (old.preregistrada_en is not null and old.preregistrada_en is distinct from new.preregistrada_en)
  then
    raise exception 'auditoria_corridas: los campos del preregistro son inmutables (corrida %)', old.id
      using errcode = '55000';
  end if;
  return new;
end $$;

drop trigger if exists auditoria_corridas_inmutable on public.auditoria_corridas;
create trigger auditoria_corridas_inmutable before update on public.auditoria_corridas
  for each row execute function public.auditoria_corridas_inmutable();

-- Sondeos: no se insertan después del preregistro y no pasan a ok sin preregistro.
create or replace function public.auditoria_sondeos_preregistro()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_preregistrada timestamptz;
begin
  select preregistrada_en into v_preregistrada from auditoria_corridas where id = new.corrida_id;
  if tg_op = 'INSERT' and v_preregistrada is not null then
    raise exception 'auditoria_sondeos: la corrida % ya esta preregistrada; no se agregan sondeos', new.corrida_id
      using errcode = '55000';
  end if;
  if new.estado = 'ok' and v_preregistrada is null then
    raise exception 'auditoria_sondeos: un sondeo no pasa a ok sin preregistro (corrida %)', new.corrida_id
      using errcode = '55000';
  end if;
  if tg_op = 'UPDATE' and new.corrida_id is distinct from old.corrida_id then
    raise exception 'auditoria_sondeos: no se cambia la corrida de un sondeo' using errcode = '55000';
  end if;
  return new;
end $$;

drop trigger if exists auditoria_sondeos_preregistro on public.auditoria_sondeos;
create trigger auditoria_sondeos_preregistro before insert or update on public.auditoria_sondeos
  for each row execute function public.auditoria_sondeos_preregistro();

-- Pruebas (familia de Holm): no se insertan después del preregistro.
create or replace function public.auditoria_resultados_preregistro()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from auditoria_corridas where id = new.corrida_id and preregistrada_en is not null) then
    raise exception 'auditoria_resultados: la corrida % ya esta preregistrada; no se agregan pruebas', new.corrida_id
      using errcode = '55000';
  end if;
  return new;
end $$;

drop trigger if exists auditoria_resultados_preregistro on public.auditoria_resultados;
create trigger auditoria_resultados_preregistro before insert on public.auditoria_resultados
  for each row execute function public.auditoria_resultados_preregistro();

-- actualizado_en
create or replace function public.auditoria_tocar_actualizado_en()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.actualizado_en := now();
  return new;
end $$;

drop trigger if exists auditoria_preferencias_tocar on public.auditoria_preferencias;
create trigger auditoria_preferencias_tocar before update on public.auditoria_preferencias
  for each row execute function public.auditoria_tocar_actualizado_en();

drop trigger if exists auditoria_modelos_tocar on public.auditoria_modelos;
create trigger auditoria_modelos_tocar before update on public.auditoria_modelos
  for each row execute function public.auditoria_tocar_actualizado_en();

-- =====================================================================
-- Permisos: solo service_role ejecuta funciones auditoria_*
-- (Supabase concede EXECUTE por defecto a anon y authenticated en funciones nuevas)
-- =====================================================================
do $$
declare
  v_funcion record;
begin
  for v_funcion in
    select p.oid::regprocedure as firma
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname like 'auditoria\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', v_funcion.firma);
    execute format('grant execute on function %s to service_role', v_funcion.firma);
  end loop;
end $$;
