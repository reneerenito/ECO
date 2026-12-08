-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Siembra y retiro de canarios
-- Spec: .kiro/specs/auditoria-canarios/design.md §7.2 y §7.3; requirements R1.
--
-- El canario se anexa al final del contenido de un fragmento existente de la copia servida.
-- No se toca el original, obras.hash_sha256, obras.sellado_en ni obras.storage_path.
-- De obras solo se escriben canario y canario_insertado_en (docs/contratos.md).
-- Escribir en fragmentos (contenido y embedding) es una escritura de datos en una tabla de P1:
-- registrada en docs/auditoria/cambios-en-otros-modulos.md.
--
-- Reparto del trabajo: el embedding solo se calcula en Edge Runtime (gte-small), así que el TS
-- llama a *_preparar, calcula el embedding del contenido nuevo y llama a *_aplicar. Cada función es
-- una transacción y bloquea la fila de la obra o del canario, así que dos siembras de la misma obra
-- no se pisan. Si el proceso muere entre preparar y aplicar, la siguiente llamada a preparar
-- devuelve el mismo canario y la siembra se completa (idempotente).
--
-- Número 0450: debe quedar después de las migraciones ya aplicadas (0400) y antes de 0500 y 0600.
--
-- Reversión:
--   drop function if exists public.auditoria_siembra_preparar(uuid, text, text, numeric, text),
--     public.auditoria_siembra_aplicar(uuid, text, text),
--     public.auditoria_siembra_simulada(uuid, text, text, numeric, text),
--     public.auditoria_retiro_preparar(uuid),
--     public.auditoria_retiro_aplicar(uuid, text, text);
--   (Los canarios ya sembrados quedan en los fragmentos: retirarlos antes con auditoria_retiro_*.)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Preparar la siembra servida de una obra.
-- estado:
--   nuevo         canario registrado (sembrado = false); falta aplicar.
--   pendiente     ya había un intento a medias de esta obra; se devuelve para completarlo.
--   existente     la obra ya tiene un canario activo sembrado; no se crea otro.
--   omitida       la obra no se puede sembrar (motivo).
-- contenido: contenido ACTUAL del fragmento elegido (puede traer ya el sufijo si el intento murió
--            después de escribir el fragmento).
-- Un canario simulado activo de la obra se retira (sin tocar fragmentos) para dejar paso al servido.
-- ---------------------------------------------------------------------
create or replace function public.auditoria_siembra_preparar(
  p_obra_id       uuid,
  p_texto_canario text,
  p_secreto       text,
  p_entropia_bits numeric,
  p_idioma        text
)
returns table (estado text, motivo text, canario_id uuid, fragmento_id bigint, contenido text, sufijo text,
               texto_canario text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_obra       obras;
  v_activo     auditoria_canarios;
  v_fragmento  fragmentos;
  v_cantidad   integer;
  v_sufijo     text;
  v_canario_id uuid;
begin
  if p_texto_canario is null or btrim(p_texto_canario) = ''
     or p_secreto is null or p_secreto = ''
     or position(p_secreto in replace(p_texto_canario, '-', '')) = 0 then
    raise exception 'auditoria_siembra_preparar: el texto del canario debe contener el secreto'
      using errcode = '22023';
  end if;

  select * into v_obra from obras where id = p_obra_id for update;
  if not found then
    return query select 'omitida', 'obra_inexistente', null::uuid, null::bigint, null::text, null::text, null::text;
    return;
  end if;

  select * into v_activo from auditoria_canarios c
   where c.obra_id = p_obra_id and c.tipo = 'real' and c.retirado_en is null;
  if found then
    if v_activo.siembra = 'simulada' then
      update auditoria_canarios set retirado_en = now() where id = v_activo.id;
    elsif v_activo.sembrado then
      return query select 'existente', null::text, v_activo.id, v_activo.fragmento_id, null::text,
                          v_activo.sufijo_anexado, v_activo.texto_canario;
      return;
    elsif v_activo.siembra = 'servido' then
      select f.* into v_fragmento from fragmentos f where f.id = v_activo.fragmento_id;
      if not found then
        update auditoria_canarios set error = 'fragmento_borrado', retirado_en = now() where id = v_activo.id;
      else
        return query select 'pendiente', null::text, v_activo.id, v_fragmento.id, v_fragmento.contenido,
                            v_activo.sufijo_anexado, v_activo.texto_canario;
        return;
      end if;
    end if;
  end if;

  if v_obra.tipo <> 'texto' then
    return query select 'omitida', 'obra_no_texto', null::uuid, null::bigint, null::text, null::text, null::text;
    return;
  end if;
  if v_obra.estado <> 'lista' then
    return query select 'omitida', 'obra_no_lista', null::uuid, null::bigint, null::text, null::text, null::text;
    return;
  end if;
  if v_obra.canario is not null then
    -- un canario escrito fuera de este módulo: no se pisa
    return query select 'omitida', 'canario_ajeno', null::uuid, null::bigint, null::text, null::text, null::text;
    return;
  end if;

  -- fragmento: el más servido (consultas.fragmento_id); si no hay, el de orden mediano
  select f.* into v_fragmento
    from fragmentos f
    join consultas q on q.fragmento_id = f.id
   where f.obra_id = p_obra_id
   group by f.id
   order by count(*) desc, f.orden
   limit 1;
  if not found then
    select count(*) into v_cantidad from fragmentos f where f.obra_id = p_obra_id;
    if v_cantidad = 0 then
      return query select 'omitida', 'sin_fragmentos', null::uuid, null::bigint, null::text, null::text, null::text;
      return;
    end if;
    select f.* into v_fragmento from fragmentos f where f.obra_id = p_obra_id
     order by f.orden offset ((v_cantidad + 1) / 2) - 1 limit 1;
  end if;

  v_sufijo := E'\n\n' || p_texto_canario;
  insert into auditoria_canarios (tipo, creador_id, obra_id, fragmento_id, idioma, secreto, entropia_bits,
                                  texto_canario, sufijo_anexado, hash_contenido_anterior, siembra, sembrado)
  values ('real', v_obra.creador_id, p_obra_id, v_fragmento.id, p_idioma, p_secreto, p_entropia_bits,
          p_texto_canario, v_sufijo, auditoria_sha256(v_fragmento.contenido), 'servido', false)
  returning id into v_canario_id;

  return query select 'nuevo', null::text, v_canario_id, v_fragmento.id, v_fragmento.contenido, v_sufijo,
                      p_texto_canario;
end $$;

-- ---------------------------------------------------------------------
-- Aplicar la siembra preparada.
-- p_contenido_nuevo: contenido anterior + sufijo (lo arma el TS y aquí se verifica).
-- p_embedding: vector de p_contenido_nuevo en formato pgvector "[...]", o null si falló el cálculo
--              (queda pendiente para /obras/reindexar, que solo recalcula embedding is null).
-- estado: sembrado | ya_sembrado | contenido_modificado | fragmento_borrado
-- ---------------------------------------------------------------------
create or replace function public.auditoria_siembra_aplicar(
  p_canario_id      uuid,
  p_contenido_nuevo text,
  p_embedding       text
)
returns table (estado text, fragmento_id bigint, embedding_pendiente boolean)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_canario    auditoria_canarios;
  v_fragmento  fragmentos;
  v_anterior   text;
begin
  select * into v_canario from auditoria_canarios where id = p_canario_id for update;
  if not found or v_canario.tipo <> 'real' or v_canario.siembra <> 'servido' then
    raise exception 'auditoria_siembra_aplicar: canario % no es una siembra servida', p_canario_id
      using errcode = '22023';
  end if;
  if v_canario.retirado_en is not null then
    raise exception 'auditoria_siembra_aplicar: el canario % ya fue retirado', p_canario_id using errcode = '55000';
  end if;
  if v_canario.sembrado then
    return query select 'ya_sembrado', v_canario.fragmento_id, false;
    return;
  end if;

  select * into v_fragmento from fragmentos where id = v_canario.fragmento_id for update;
  if not found then
    update auditoria_canarios set error = 'fragmento_borrado', retirado_en = now() where id = p_canario_id;
    return query select 'fragmento_borrado', null::bigint, false;
    return;
  end if;

  if right(v_fragmento.contenido, length(v_canario.sufijo_anexado)) = v_canario.sufijo_anexado
     and auditoria_sha256(left(v_fragmento.contenido, length(v_fragmento.contenido) - length(v_canario.sufijo_anexado)))
         = v_canario.hash_contenido_anterior then
    -- el intento anterior ya escribió el fragmento: solo se completa (embedding si llega)
    v_anterior := null;
    if p_embedding is not null and p_contenido_nuevo = v_fragmento.contenido then
      update fragmentos set embedding = p_embedding::extensions.vector where id = v_fragmento.id;
    end if;
  elsif auditoria_sha256(v_fragmento.contenido) = v_canario.hash_contenido_anterior then
    v_anterior := v_fragmento.contenido;
    if p_contenido_nuevo is distinct from v_anterior || v_canario.sufijo_anexado then
      raise exception 'auditoria_siembra_aplicar: el contenido nuevo no es anterior + sufijo' using errcode = '22023';
    end if;
    update fragmentos
       set contenido = p_contenido_nuevo,
           embedding = case when p_embedding is null then null else p_embedding::extensions.vector end
     where id = v_fragmento.id;
  else
    update auditoria_canarios set error = 'contenido_modificado' where id = p_canario_id;
    return query select 'contenido_modificado', v_fragmento.id, false;
    return;
  end if;

  update obras set canario = v_canario.texto_canario, canario_insertado_en = now()
   where id = v_canario.obra_id and (canario is null or canario = v_canario.texto_canario);
  update auditoria_canarios set sembrado = true, sembrado_en = now(), error = null where id = p_canario_id;

  return query select 'sembrado', v_fragmento.id,
                      (select f.embedding is null from fragmentos f where f.id = v_fragmento.id);
end $$;

-- ---------------------------------------------------------------------
-- Siembra simulada (solo corridas simulado): registra el canario sin tocar fragmentos ni obras.
-- Si la obra ya tiene un canario activo (servido o simulado), lo devuelve.
-- ---------------------------------------------------------------------
create or replace function public.auditoria_siembra_simulada(
  p_obra_id       uuid,
  p_texto_canario text,
  p_secreto       text,
  p_entropia_bits numeric,
  p_idioma        text
)
returns table (estado text, motivo text, canario_id uuid, texto_canario text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_obra    obras;
  v_activo  auditoria_canarios;
  v_id      uuid;
begin
  select * into v_obra from obras where id = p_obra_id for update;
  if not found then
    return query select 'omitida', 'obra_inexistente', null::uuid, null::text;
    return;
  end if;
  select * into v_activo from auditoria_canarios c
   where c.obra_id = p_obra_id and c.tipo = 'real' and c.retirado_en is null;
  if found then
    return query select 'existente', null::text, v_activo.id, v_activo.texto_canario;
    return;
  end if;
  if v_obra.tipo <> 'texto' then
    return query select 'omitida', 'obra_no_texto', null::uuid, null::text;
    return;
  end if;
  if v_obra.estado <> 'lista' then
    return query select 'omitida', 'obra_no_lista', null::uuid, null::text;
    return;
  end if;
  if not exists (select 1 from fragmentos f where f.obra_id = p_obra_id) then
    return query select 'omitida', 'sin_fragmentos', null::uuid, null::text;
    return;
  end if;
  insert into auditoria_canarios (tipo, creador_id, obra_id, idioma, secreto, entropia_bits, texto_canario,
                                  siembra, sembrado, sembrado_en)
  values ('real', v_obra.creador_id, p_obra_id, p_idioma, p_secreto, p_entropia_bits, p_texto_canario,
          'simulada', true, now())
  returning id into v_id;
  return query select 'nuevo', null::text, v_id, p_texto_canario;
end $$;

-- ---------------------------------------------------------------------
-- Preparar el retiro del canario activo de una obra.
-- estado:
--   sin_canario           la obra no tiene canario activo.
--   listo                 servido: contenido_restaurado = contenido sin el sufijo, con el hash anterior.
--   sin_fragmento         simulado, publicado, o fragmento borrado: no hay contenido que restaurar.
--   contenido_modificado  el fragmento ya no termina en el sufijo o el hash no coincide: no se toca.
-- ---------------------------------------------------------------------
create or replace function public.auditoria_retiro_preparar(p_obra_id uuid)
returns table (estado text, canario_id uuid, fragmento_id bigint, contenido_restaurado text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_canario    auditoria_canarios;
  v_fragmento  fragmentos;
  v_restaurado text;
begin
  select * into v_canario from auditoria_canarios c
   where c.obra_id = p_obra_id and c.tipo = 'real' and c.retirado_en is null
   for update;
  if not found then
    return query select 'sin_canario', null::uuid, null::bigint, null::text;
    return;
  end if;
  if v_canario.siembra <> 'servido' or v_canario.fragmento_id is null then
    return query select 'sin_fragmento', v_canario.id, null::bigint, null::text;
    return;
  end if;
  select * into v_fragmento from fragmentos where id = v_canario.fragmento_id;
  if not found then
    return query select 'sin_fragmento', v_canario.id, null::bigint, null::text;
    return;
  end if;
  if right(v_fragmento.contenido, length(v_canario.sufijo_anexado)) <> v_canario.sufijo_anexado then
    -- intento de siembra que nunca escribió el fragmento: nada que quitar si el hash coincide
    if not v_canario.sembrado and auditoria_sha256(v_fragmento.contenido) = v_canario.hash_contenido_anterior then
      return query select 'sin_fragmento', v_canario.id, null::bigint, null::text;
      return;
    end if;
    update auditoria_canarios set error = 'contenido_modificado' where id = v_canario.id;
    return query select 'contenido_modificado', v_canario.id, v_fragmento.id, null::text;
    return;
  end if;
  v_restaurado := left(v_fragmento.contenido, length(v_fragmento.contenido) - length(v_canario.sufijo_anexado));
  if auditoria_sha256(v_restaurado) <> v_canario.hash_contenido_anterior then
    update auditoria_canarios set error = 'contenido_modificado' where id = v_canario.id;
    return query select 'contenido_modificado', v_canario.id, v_fragmento.id, null::text;
    return;
  end if;
  return query select 'listo', v_canario.id, v_fragmento.id, v_restaurado;
end $$;

-- ---------------------------------------------------------------------
-- Aplicar el retiro preparado.
-- p_contenido_restaurado: null si retiro_preparar devolvió sin_fragmento.
-- p_embedding: vector del contenido restaurado, o null (queda para /obras/reindexar).
-- Verifica otra vez, con el fragmento bloqueado, que el contenido sea restaurado + sufijo.
-- estado: retirado | ya_retirado | contenido_modificado
-- ---------------------------------------------------------------------
create or replace function public.auditoria_retiro_aplicar(
  p_canario_id           uuid,
  p_contenido_restaurado text,
  p_embedding            text
)
returns table (estado text, embedding_pendiente boolean)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_canario   auditoria_canarios;
  v_fragmento fragmentos;
  v_pendiente boolean := false;
begin
  select * into v_canario from auditoria_canarios where id = p_canario_id for update;
  if not found or v_canario.tipo <> 'real' then
    raise exception 'auditoria_retiro_aplicar: canario % no existe o no es real', p_canario_id
      using errcode = '22023';
  end if;
  if v_canario.retirado_en is not null then
    return query select 'ya_retirado', false;
    return;
  end if;

  if p_contenido_restaurado is not null then
    select * into v_fragmento from fragmentos where id = v_canario.fragmento_id for update;
    if not found
       or v_fragmento.contenido is distinct from p_contenido_restaurado || v_canario.sufijo_anexado
       or auditoria_sha256(p_contenido_restaurado) <> v_canario.hash_contenido_anterior then
      update auditoria_canarios set error = 'contenido_modificado' where id = p_canario_id;
      return query select 'contenido_modificado', false;
      return;
    end if;
    update fragmentos
       set contenido = p_contenido_restaurado,
           embedding = case when p_embedding is null then null else p_embedding::extensions.vector end
     where id = v_fragmento.id;
    v_pendiente := p_embedding is null;
  end if;

  update obras set canario = null, canario_insertado_en = null
   where id = v_canario.obra_id and canario = v_canario.texto_canario;
  update auditoria_canarios set retirado_en = now(), retiro_pedido = false, error = null where id = p_canario_id;
  return query select 'retirado', v_pendiente;
end $$;

-- ---------------------------------------------------------------------
-- Permisos: solo service_role
-- ---------------------------------------------------------------------
do $$
declare
  v_funcion record;
begin
  for v_funcion in
    select p.oid::regprocedure as firma
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('auditoria_siembra_preparar', 'auditoria_siembra_aplicar', 'auditoria_siembra_simulada',
                         'auditoria_retiro_preparar', 'auditoria_retiro_aplicar')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', v_funcion.firma);
    execute format('grant execute on function %s to service_role', v_funcion.firma);
  end loop;
end $$;
