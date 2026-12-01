-- =====================================================================
-- ECO · Seguridad a nivel de fila (RLS)
-- Regla general:
--   * Un creador autenticado solo ve lo suyo (obras, fragmentos, consultas,
--     pagos, auditorías).
--   * compradores y api_keys no tienen políticas: solo el service_role
--     (las Edge Functions) puede leerlas o escribirlas.
--   * Las Edge Functions usan service_role, que se salta RLS.
-- =====================================================================

-- Devuelve el id del creador del usuario que hace la petición.
create or replace function public.mi_creador_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.creadores where user_id = auth.uid()
$$;
revoke execute on function public.mi_creador_id() from public, anon;
grant  execute on function public.mi_creador_id() to authenticated, service_role;

alter table public.creadores   enable row level security;
alter table public.obras       enable row level security;
alter table public.fragmentos  enable row level security;
alter table public.compradores enable row level security;
alter table public.api_keys    enable row level security;
alter table public.consultas   enable row level security;
alter table public.pagos       enable row level security;
alter table public.auditorias  enable row level security;

-- creadores ------------------------------------------------------------
create policy "creador ve su perfil" on public.creadores
  for select to authenticated using (user_id = auth.uid());

create policy "creador edita su perfil" on public.creadores
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Solo estas columnas son editables desde el panel.
revoke update on public.creadores from authenticated;
grant  update (nombre, bio, rss_url, regla_por_defecto, precio_por_defecto)
  on public.creadores to authenticated;

-- obras ----------------------------------------------------------------
-- Las obras se crean SOLO por POST /obras (para garantizar hash y sello).
create policy "creador ve sus obras" on public.obras
  for select to authenticated using (creador_id = public.mi_creador_id());

create policy "creador cambia reglas de sus obras" on public.obras
  for update to authenticated
  using (creador_id = public.mi_creador_id())
  with check (creador_id = public.mi_creador_id() and estado in ('lista', 'retirada'));

revoke insert, update, delete on public.obras from authenticated;
grant  update (titulo, regla, precio_por_consulta, tema, idioma, estado)
  on public.obras to authenticated;

-- fragmentos -----------------------------------------------------------
create policy "creador ve fragmentos de sus obras" on public.fragmentos
  for select to authenticated
  using (exists (select 1 from public.obras o
                 where o.id = obra_id and o.creador_id = public.mi_creador_id()));
revoke insert, update, delete on public.fragmentos from authenticated;

-- consultas ------------------------------------------------------------
create policy "creador ve consultas de sus obras" on public.consultas
  for select to authenticated
  using (exists (select 1 from public.obras o
                 where o.id = obra_id and o.creador_id = public.mi_creador_id()));
revoke insert, update, delete on public.consultas from authenticated;

-- pagos ----------------------------------------------------------------
create policy "creador ve sus pagos" on public.pagos
  for select to authenticated using (creador_id = public.mi_creador_id());
revoke insert, update, delete on public.pagos from authenticated;

-- auditorias -----------------------------------------------------------
create policy "creador ve auditorias de sus obras" on public.auditorias
  for select to authenticated
  using (exists (select 1 from public.obras o
                 where o.id = obra_id and o.creador_id = public.mi_creador_id()));
revoke insert, update, delete on public.auditorias from authenticated;

-- El rol anónimo no toca ninguna tabla.
revoke all on public.creadores, public.obras, public.fragmentos, public.compradores,
              public.api_keys, public.consultas, public.pagos, public.auditorias
  from anon;
