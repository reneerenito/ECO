-- =====================================================================
-- ECO · Transiciones de estado permitidas al creador (dueña: Persona 1)
--
-- Hueco que corrige (reportado por P3): la política "creador cambia reglas
-- de sus obras" solo revisa el estado NUEVO (lista o retirada). Una política
-- RLS no puede ver el valor anterior, así que un creador podía pasar una obra
-- de "error" o "procesando" a "lista" y hacerla consultable sin fragmentos
-- válidos.
--
-- Solución: un trigger que, cuando quien actualiza es un usuario del panel
-- (rol authenticated), solo permite:
--   lista    -> retirada   (retirar la obra)
--   retirada -> lista      (volver a publicarla)
-- Las Edge Functions (service_role) y las migraciones no se ven afectadas.
--
-- Reversión:
--   drop trigger if exists obras_transiciones_estado on public.obras;
--   drop function if exists public.obras_validar_transicion_estado();
-- =====================================================================

create or replace function public.obras_validar_transicion_estado()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.estado is distinct from old.estado
     and current_user = 'authenticated'
     and not ((old.estado = 'lista'    and new.estado = 'retirada')
           or (old.estado = 'retirada' and new.estado = 'lista')) then
    raise exception 'Solo puedes retirar una obra lista o volver a publicar una retirada (de % a % no está permitido).',
      old.estado, new.estado
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists obras_transiciones_estado on public.obras;
create trigger obras_transiciones_estado
  before update of estado on public.obras
  for each row execute function public.obras_validar_transicion_estado();
