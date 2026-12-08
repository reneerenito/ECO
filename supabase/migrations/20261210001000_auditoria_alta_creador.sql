-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Corrección de alta_creador (CAMBIO EN MÓDULO AJENO: P1)
-- Spec: .kiro/specs/auditoria-canarios/design.md §16; requirements R19.
-- Registro: docs/auditoria/cambios-en-otros-modulos.md.
--
-- Problema: la versión de P1 (20261201000100_esquema_inicial.sql) enlaza el usuario nuevo con el titular
-- que tenga su email aunque el email NO esté confirmado. Quien se registre con el email de un titular
-- precargado (por el operador o por RSS) toma sus obras, sus pagos y su informe de auditoría.
--
-- Corrección:
--   * alta_creador(): si new.email_confirmed_at es nulo, crea un titular propio con email = null y no
--     enlaza nada. Si está confirmado, llama a auditoria_enlazar_creador_confirmado.
--   * Trigger nuevo auditoria_al_confirmar_correo (after update of email_confirmed_at on auth.users):
--     cuando pasa de nulo a no nulo, llama a la misma función.
--   * auditoria_enlazar_creador_confirmado(user_id, email, nombre):
--       1. titular precargado con ese email y sin usuario: si el titular propio del usuario no tiene
--          obras, se borra el propio y se enlaza el precargado; si tiene obras, no se fusiona nada y se
--          emite un warning (lo resuelve el operador);
--       2. nadie tiene el email: se pone en el titular propio, o se crea uno;
--       3. el email es de otro usuario: no se toca nada.
--
-- Número 0600 (fijado en design §5). En una base local donde ya se aplicó 0800, usar `supabase db reset`
-- (no `migration up`), porque la CLI no aplica una migración con número menor que la última aplicada.
-- Ninguna de estas migraciones se ha subido a un proyecto remoto.
-- Idempotente: "create or replace" y "drop trigger if exists".
--
-- Reversión (restaura la versión de P1):
--   drop trigger if exists auditoria_al_confirmar_correo on auth.users;
--   drop function if exists public.auditoria_al_confirmar_correo();
--   drop function if exists public.auditoria_enlazar_creador_confirmado(uuid, text, text);
--   create or replace function public.alta_creador()
--   returns trigger language plpgsql security definer set search_path = public as $$
--   begin
--     insert into public.creadores (user_id, email, nombre)
--     values (new.id, new.email,
--             coalesce(new.raw_user_meta_data ->> 'nombre', split_part(new.email, '@', 1)))
--     on conflict (email) do update
--       set user_id = excluded.user_id
--       where public.creadores.user_id is null;
--     return new;
--   end $$;
-- =====================================================================

create or replace function public.auditoria_enlazar_creador_confirmado(
  p_user_id uuid,
  p_email   text,
  p_nombre  text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_propio     creadores;
  v_precargado creadores;
  v_obras      integer;
begin
  if p_user_id is null then
    return;
  end if;
  select * into v_propio from creadores where user_id = p_user_id for update;
  if p_email is null or p_email = '' then
    if v_propio.id is null then
      insert into creadores (user_id, email, nombre) values (p_user_id, null, coalesce(p_nombre, 'titular'));
    end if;
    return;
  end if;

  select * into v_precargado from creadores where email = p_email for update;

  if v_precargado.id is not null then
    if v_precargado.user_id = p_user_id then
      return;                                   -- ya enlazado
    end if;
    if v_precargado.user_id is not null then
      return;                                   -- caso 3: el email es de otro usuario
    end if;
    -- caso 1: titular precargado sin usuario
    if v_propio.id is not null then
      select count(*) into v_obras from obras where creador_id = v_propio.id;
      if v_obras > 0 then
        raise warning 'auditoria_enlazar_creador_confirmado: el titular % del usuario % tiene % obras; no se fusiona con el titular precargado %',
          v_propio.id, p_user_id, v_obras, v_precargado.id;
        return;
      end if;
      delete from creadores where id = v_propio.id;
    end if;
    update creadores set user_id = p_user_id where id = v_precargado.id;
    return;
  end if;

  -- caso 2: nadie tiene el email
  if v_propio.id is not null then
    update creadores set email = p_email where id = v_propio.id and email is null;
  else
    insert into creadores (user_id, email, nombre) values (p_user_id, p_email, coalesce(p_nombre, split_part(p_email, '@', 1)));
  end if;
end $$;

create or replace function public.alta_creador()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nombre text := coalesce(new.raw_user_meta_data ->> 'nombre', split_part(coalesce(new.email, ''), '@', 1), 'titular');
begin
  if new.email_confirmed_at is null then
    -- sin confirmar: titular propio, sin email y sin enlazar con nadie
    insert into public.creadores (user_id, email, nombre)
    values (new.id, null, case when v_nombre = '' then 'titular' else v_nombre end)
    on conflict (user_id) do nothing;
  else
    perform public.auditoria_enlazar_creador_confirmado(new.id, new.email, v_nombre);
  end if;
  return new;
end $$;

create or replace function public.auditoria_al_confirmar_correo()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    perform public.auditoria_enlazar_creador_confirmado(
      new.id, new.email,
      coalesce(new.raw_user_meta_data ->> 'nombre', split_part(coalesce(new.email, ''), '@', 1)));
  end if;
  return new;
end $$;

drop trigger if exists auditoria_al_confirmar_correo on auth.users;
create trigger auditoria_al_confirmar_correo
  after update of email_confirmed_at on auth.users
  for each row execute function public.auditoria_al_confirmar_correo();

-- Solo service_role ejecuta las funciones auditoria_* nuevas (Supabase concede EXECUTE por defecto).
revoke all on function public.auditoria_enlazar_creador_confirmado(uuid, text, text) from public, anon, authenticated;
grant execute on function public.auditoria_enlazar_creador_confirmado(uuid, text, text) to service_role;
revoke all on function public.auditoria_al_confirmar_correo() from public, anon, authenticated;
grant execute on function public.auditoria_al_confirmar_correo() to service_role;
