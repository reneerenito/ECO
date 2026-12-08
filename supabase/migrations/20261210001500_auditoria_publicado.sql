-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Siembra en modo `publicado` (T34) [EXTENSION]
-- Spec: .kiro/specs/auditoria-canarios/design.md §7.3; requirements R1.13.
--
-- auditoria_siembra_publicada(...): para titulares con `auditoria_preferencias.modo_siembra = 'publicado'`.
-- Registra el canario con siembra = 'publicado', escribe obras.canario y obras.canario_insertado_en, y NO toca
-- `fragmentos`: el titular publica el canario por su cuenta con la nota de GET /auditoria/canarios/nota/{obra}.
-- Si la obra ya tiene un canario activo sembrado, lo devuelve ('existente'); uno simulado se retira antes.
-- El retiro usa las funciones de la migración 0450: retiro_preparar responde 'sin_fragmento' y retiro_aplicar
-- limpia obras.canario.
-- Solo `service_role`. Número 1500: después de 1400, la última ya aplicada. Idempotente: "create or replace".
--
-- Reversión:
--   drop function if exists public.auditoria_siembra_publicada(uuid, text, text, numeric, text);
-- =====================================================================

create or replace function public.auditoria_siembra_publicada(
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
  if p_texto_canario is null or btrim(p_texto_canario) = ''
     or p_secreto is null or p_secreto = ''
     or position(p_secreto in replace(p_texto_canario, '-', '')) = 0 then
    raise exception 'auditoria_siembra_publicada: el texto del canario debe contener el secreto'
      using errcode = '22023';
  end if;
  select * into v_obra from obras where id = p_obra_id for update;
  if not found then
    return query select 'omitida', 'obra_inexistente', null::uuid, null::text;
    return;
  end if;
  select * into v_activo from auditoria_canarios c
   where c.obra_id = p_obra_id and c.tipo = 'real' and c.retirado_en is null;
  if found then
    if v_activo.siembra = 'simulada' then
      update auditoria_canarios set retirado_en = now() where id = v_activo.id;
    else
      return query select 'existente', null::text, v_activo.id, v_activo.texto_canario;
      return;
    end if;
  end if;
  if v_obra.tipo <> 'texto' then
    return query select 'omitida', 'obra_no_texto', null::uuid, null::text;
    return;
  end if;
  if v_obra.estado <> 'lista' then
    return query select 'omitida', 'obra_no_lista', null::uuid, null::text;
    return;
  end if;
  if v_obra.canario is not null then
    return query select 'omitida', 'canario_ajeno', null::uuid, null::text;
    return;
  end if;
  insert into auditoria_canarios (tipo, creador_id, obra_id, idioma, secreto, entropia_bits, texto_canario,
                                  siembra, sembrado, sembrado_en)
  values ('real', v_obra.creador_id, p_obra_id, p_idioma, p_secreto, p_entropia_bits, p_texto_canario,
          'publicado', true, now())
  returning id into v_id;
  update obras set canario = p_texto_canario, canario_insertado_en = now() where id = p_obra_id;
  return query select 'nuevo', null::text, v_id, p_texto_canario;
end $$;

revoke execute on function public.auditoria_siembra_publicada(uuid, text, text, numeric, text)
  from public, anon, authenticated;
grant execute on function public.auditoria_siembra_publicada(uuid, text, text, numeric, text) to service_role;
