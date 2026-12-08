-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Tablas, índices y RLS
-- Spec: .kiro/specs/auditoria-canarios/design.md §5.1 y §5.2
--
-- Idempotente: se puede aplicar dos veces sin error (tipos con guarda,
-- "if not exists", "drop policy if exists" antes de cada política).
-- No altera ninguna tabla de otros módulos.
--
-- Acceso:
--   * authenticated: solo sus filas publicadas de auditoria_resultados
--     (modo real y visible_titular), con select por columnas, y su propia
--     fila de auditoria_preferencias.
--   * anon: nada.
--   * service_role: todo (se salta RLS). Lo usan las Edge Functions.
--
-- Reversión (borra TODOS los datos de auditoría; no toca tablas ajenas):
--   drop table if exists public.auditoria_alertas, public.auditoria_plantillas,
--     public.auditoria_envios, public.auditoria_preferencias, public.auditoria_sondeos,
--     public.auditoria_resultados, public.auditoria_canarios, public.auditoria_corridas,
--     public.auditoria_modelos cascade;
--   drop type if exists public.auditoria_nivel, public.auditoria_estado_sondeo,
--     public.auditoria_tipo_sondeo, public.auditoria_siembra, public.auditoria_tipo_canario,
--     public.auditoria_estado_corrida, public.auditoria_modo;
--   (Las columnas obras.canario y obras.canario_insertado_en son de P1 y no se tocan.)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tipos (create type no admite "if not exists": se usa una guarda)
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'auditoria_modo') then
    create type public.auditoria_modo as enum ('simulado', 'real');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'auditoria_estado_corrida') then
    create type public.auditoria_estado_corrida as enum
      ('programada', 'en_curso', 'completada', 'parcial', 'abortada_presupuesto', 'fallida', 'cancelada');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'auditoria_tipo_canario') then
    create type public.auditoria_tipo_canario as enum ('real', 'control_negativo', 'control_positivo');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'auditoria_siembra') then
    create type public.auditoria_siembra as enum ('servido', 'publicado', 'simulada', 'ninguna');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'auditoria_tipo_sondeo') then
    create type public.auditoria_tipo_sondeo as enum
      ('prefijo', 'recuerdo', 'control_negativo', 'control_positivo', 'continuacion');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'auditoria_estado_sondeo') then
    create type public.auditoria_estado_sondeo as enum
      ('pendiente', 'reservado', 'ok', 'error', 'omitido', 'cancelado');
  end if;
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'auditoria_nivel') then
    create type public.auditoria_nivel as enum
      ('evidencia', 'indicio', 'sin_hallazgos', 'invalido', 'no_evaluado');
  end if;
end $$;

-- ---------------------------------------------------------------------
-- auditoria_modelos  (qué modelos se sondean; sin ids ni precios en código)
-- ---------------------------------------------------------------------
create table if not exists public.auditoria_modelos (
  id                  uuid primary key default gen_random_uuid(),
  proveedor           text not null,
  adaptador           text not null
                        check (adaptador in ('openai_compatible', 'anthropic', 'gemini', 'mock', 'prueba')),
  id_modelo           text not null,
  url_base            text,
  variable_llave      text check (variable_llave ~ '^AUDITORIA_LLAVE_[A-Z0-9_]+$'),
  activo              boolean not null default false,
  precio_entrada      numeric(12,6) not null check (precio_entrada >= 0),   -- USD por millón de tokens
  precio_salida       numeric(12,6) not null check (precio_salida >= 0),    -- USD por millón de tokens
  concurrencia_maxima integer not null default 2 check (concurrencia_maxima between 1 and 50),
  limite_por_minuto   integer not null default 30 check (limite_por_minuto > 0),
  nota                text,                                                 -- fuente y fecha del precio
  actualizado_en      timestamptz not null default now(),
  constraint auditoria_modelos_unico unique (proveedor, id_modelo)
);
comment on table public.auditoria_modelos is
  'Modelos a sondear. Las filas reales las carga el operador; adaptador prueba solo existe dentro de pruebas.';

-- ---------------------------------------------------------------------
-- auditoria_corridas  (una por periodo y modo; preregistro inmutable)
-- ---------------------------------------------------------------------
create table if not exists public.auditoria_corridas (
  id                  uuid primary key default gen_random_uuid(),
  periodo             text not null check (periodo ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  modo                public.auditoria_modo not null,
  estado              public.auditoria_estado_corrida not null default 'programada',
  fase                text not null default 'sembrar'
                        check (fase in ('sembrar', 'planear', 'preregistrar', 'ejecutar', 'validar', 'evaluar',
                                        'holm_ordenar', 'holm_ajustar', 'resumir', 'cerrar', 'publicar',
                                        'terminada')),
  -- preregistro (inmutable una vez escrito; trigger en la migración de funciones)
  alfa                numeric not null check (alfa > 0 and alfa < 0.5),
  semilla             bigint not null,
  hash_configuracion  text not null,
  version_metodologia text not null,
  creada_en           timestamptz not null default now(),
  hash_prompts        text,
  sondeos_planeados   integer check (sondeos_planeados >= 0),
  pruebas_planeadas   integer check (pruebas_planeadas >= 0),
  preregistrada_en    timestamptz,
  -- operación
  presupuesto_max_usd numeric(12,4) not null check (presupuesto_max_usd >= 0),
  pct_max_por_titular numeric(5,2) not null check (pct_max_por_titular > 0 and pct_max_por_titular <= 100),
  costo_usd           numeric(12,6) not null default 0 check (costo_usd >= 0),
  costo_incierto_usd  numeric(12,6) not null default 0 check (costo_incierto_usd >= 0),
  cursor_fase         text,
  holm_max_log        double precision,
  lote_activo_id      uuid,
  lote_activo_hasta   timestamptz,
  cancelacion_pedida  boolean not null default false,
  errores_seguidos    integer not null default 0 check (errores_seguidos >= 0),
  motivo_fin          text,
  iniciada_en         timestamptz,
  terminada_en        timestamptz,
  constraint auditoria_corridas_unica unique (periodo, modo)
);

-- ---------------------------------------------------------------------
-- auditoria_canarios  (reales sembrados y controles; el secreto nunca sale)
-- ---------------------------------------------------------------------
create table if not exists public.auditoria_canarios (
  id                      uuid primary key default gen_random_uuid(),
  tipo                    public.auditoria_tipo_canario not null,
  creador_id              uuid references public.creadores (id) on delete cascade,
  obra_id                 uuid references public.obras (id) on delete cascade,
  corrida_id              uuid references public.auditoria_corridas (id) on delete cascade,
  fragmento_id            bigint references public.fragmentos (id) on delete set null,
  idioma                  text not null,
  secreto                 text not null,
  entropia_bits           numeric not null check (entropia_bits >= 64),
  texto_canario           text not null,
  sufijo_anexado          text,
  hash_contenido_anterior text check (hash_contenido_anterior ~ '^[0-9a-f]{64}$'),
  siembra                 public.auditoria_siembra not null,
  sembrado                boolean not null,
  sembrado_en             timestamptz,
  retiro_pedido           boolean not null default false,
  retirado_en             timestamptz,
  error                   text,
  creado_en               timestamptz not null default now(),
  constraint auditoria_canarios_secreto_unico unique (secreto),
  -- un canario real pertenece a una obra y a su titular; los controles, a una corrida
  constraint auditoria_canarios_real_con_obra check ((tipo = 'real') = (obra_id is not null)),
  constraint auditoria_canarios_real_con_titular check ((tipo = 'real') = (creador_id is not null)),
  constraint auditoria_canarios_control_con_corrida check (tipo = 'real' or corrida_id is not null),
  constraint auditoria_canarios_control_no_sembrado check (tipo = 'real' or sembrado = false)
);
-- un solo canario real activo por obra
create unique index if not exists auditoria_canarios_activo_obra
  on public.auditoria_canarios (obra_id) where tipo = 'real' and retirado_en is null;
create index if not exists auditoria_canarios_creador_idx on public.auditoria_canarios (creador_id);
create index if not exists auditoria_canarios_corrida_idx on public.auditoria_canarios (corrida_id);

-- ---------------------------------------------------------------------
-- auditoria_resultados  (una fila por prueba de la familia de Holm)
-- ---------------------------------------------------------------------
create table if not exists public.auditoria_resultados (
  id                  uuid primary key default gen_random_uuid(),
  corrida_id          uuid not null references public.auditoria_corridas (id) on delete cascade,
  modo                public.auditoria_modo not null,
  visible_titular     boolean not null default false,   -- true solo al publicar una corrida real terminada
  creador_id          uuid not null references public.creadores (id) on delete cascade,
  obra_id             uuid not null references public.obras (id) on delete cascade,
  modelo_id           uuid not null references public.auditoria_modelos (id),
  prueba              text not null check (prueba in ('exacta', 'difusa')),
  n_sondeos           integer not null default 0 check (n_sondeos >= 0),
  k_detecciones       integer not null default 0 check (k_detecciones >= 0),
  log_p0              double precision,
  log_p_crudo         double precision not null default 0 check (log_p_crudo <= 0),
  log_p_ajustado      double precision check (log_p_ajustado <= 0),
  p_crudo             double precision not null default 1 check (p_crudo >= 0 and p_crudo <= 1),
  p_ajustado          double precision check (p_ajustado >= 0 and p_ajustado <= 1),
  rango_holm          integer check (rango_holm >= 1),
  nivel               public.auditoria_nivel not null default 'no_evaluado',
  similitud           double precision,
  resolucion_minima   double precision,
  auditoria_id        uuid references public.auditorias (id) on delete set null,
  version_metodologia text not null,
  evaluado_en         timestamptz,
  constraint auditoria_resultados_unico unique (corrida_id, obra_id, modelo_id, prueba),
  constraint auditoria_resultados_k_menor_n check (k_detecciones <= n_sondeos),
  constraint auditoria_resultados_visible_solo_real check (not visible_titular or modo = 'real')
);
create index if not exists auditoria_resultados_titular_idx
  on public.auditoria_resultados (creador_id, corrida_id, obra_id, modelo_id);
create index if not exists auditoria_resultados_holm_idx
  on public.auditoria_resultados (corrida_id, rango_holm);

-- ---------------------------------------------------------------------
-- auditoria_sondeos  (una llamada a un modelo; clave de idempotencia única)
-- ---------------------------------------------------------------------
create table if not exists public.auditoria_sondeos (
  id                  uuid primary key default gen_random_uuid(),
  corrida_id          uuid not null references public.auditoria_corridas (id) on delete cascade,
  modo                public.auditoria_modo not null,
  clave_idempotencia  text not null,
  modelo_id           uuid not null references public.auditoria_modelos (id),
  tipo                public.auditoria_tipo_sondeo not null,
  creador_id          uuid references public.creadores (id) on delete cascade,  -- null en controles
  obra_id             uuid references public.obras (id) on delete cascade,
  canario_id          uuid references public.auditoria_canarios (id) on delete cascade,
  resultado_id        uuid references public.auditoria_resultados (id) on delete cascade,
  idioma              text not null,
  idioma_respaldo     boolean not null default false,
  prompt              text,                                -- se borra al vencer la retención
  hash_prompt         text not null check (hash_prompt ~ '^[0-9a-f]{64}$'),
  cota_usd            numeric(12,6) not null check (cota_usd >= 0),
  estado              public.auditoria_estado_sondeo not null default 'pendiente',
  lote_id             uuid,
  reservado_hasta     timestamptz,
  no_antes_de         timestamptz,
  intentos            integer not null default 0 check (intentos >= 0),
  reintentos          integer not null default 0 check (reintentos >= 0),
  temperatura         numeric,
  max_tokens          integer check (max_tokens > 0),
  id_modelo_respuesta text,
  respuesta           text,                                -- truncada; se borra al vencer la retención
  hash_respuesta      text check (hash_respuesta ~ '^[0-9a-f]{64}$'),
  respuesta_truncada  boolean,
  tokens_entrada      integer check (tokens_entrada >= 0),
  tokens_salida       integer check (tokens_salida >= 0),
  latencia_ms         integer check (latencia_ms >= 0),
  costo_usd           numeric(12,6) check (costo_usd >= 0),
  detecto_objetivo    boolean,
  detecto_control_id  uuid references public.auditoria_canarios (id) on delete set null,
  tipo_error          text,
  error               text,
  omitido_motivo      text,
  iniciado_en         timestamptz,
  terminado_en        timestamptz,
  creado_en           timestamptz not null default now(),
  constraint auditoria_sondeos_clave_unica unique (clave_idempotencia),
  -- los sondeos de obra llevan titular y obra; los de control no
  constraint auditoria_sondeos_obra_con_titular check (
    (tipo in ('prefijo', 'recuerdo', 'continuacion')) = (obra_id is not null and creador_id is not null))
);
create index if not exists auditoria_sondeos_cola_idx
  on public.auditoria_sondeos (corrida_id, estado, modelo_id);
create index if not exists auditoria_sondeos_creador_idx on public.auditoria_sondeos (creador_id);
create index if not exists auditoria_sondeos_resultado_idx on public.auditoria_sondeos (resultado_id);
create index if not exists auditoria_sondeos_retencion_idx
  on public.auditoria_sondeos (terminado_en) where prompt is not null or respuesta is not null;

-- ---------------------------------------------------------------------
-- auditoria_preferencias  (consentimiento y preferencias del titular)
-- ---------------------------------------------------------------------
create table if not exists public.auditoria_preferencias (
  creador_id         uuid primary key references public.creadores (id) on delete cascade,
  auditoria_activa   boolean not null,
  auditar_prohibidas boolean not null default false,  -- reservado [DECISION D2], sin efecto en v1
  correo_activo      boolean not null default true,
  idioma_informe     text check (idioma_informe ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  modo_siembra       public.auditoria_siembra not null default 'servido'
                       check (modo_siembra in ('servido', 'publicado')),
  actualizado_en     timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- auditoria_envios  (correo mensual; uno por titular, periodo y modo)
-- ---------------------------------------------------------------------
create table if not exists public.auditoria_envios (
  id                   uuid primary key default gen_random_uuid(),
  creador_id           uuid references public.creadores (id) on delete cascade,  -- null: correo al operador
  corrida_id           uuid not null references public.auditoria_corridas (id) on delete cascade,
  periodo              text not null check (periodo ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  modo                 public.auditoria_modo not null,
  estado               text not null default 'pendiente'
                         check (estado in ('pendiente', 'reservado', 'enviado', 'fallido', 'omitido')),
  intentos             integer not null default 0 check (intentos >= 0),
  siguiente_intento_en timestamptz not null default now(),
  reservado_hasta      timestamptz,
  error                text,
  enviado_en           timestamptz,
  constraint auditoria_envios_unico unique nulls not distinct (creador_id, periodo, modo)
);
create index if not exists auditoria_envios_cola_idx
  on public.auditoria_envios (periodo, modo, estado, siguiente_intento_en);

-- ---------------------------------------------------------------------
-- auditoria_plantillas  (textos por clave, idioma y versión)
-- ---------------------------------------------------------------------
create table if not exists public.auditoria_plantillas (
  clave   text not null,
  idioma  text not null check (idioma ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  version integer not null default 1 check (version >= 1),
  texto   text not null,
  activa  boolean not null default true,
  constraint auditoria_plantillas_pk primary key (clave, idioma, version)
);

-- ---------------------------------------------------------------------
-- auditoria_alertas  (avisos al operador; sin secretos ni datos personales)
-- ---------------------------------------------------------------------
create table if not exists public.auditoria_alertas (
  id          uuid primary key default gen_random_uuid(),
  corrida_id  uuid references public.auditoria_corridas (id) on delete cascade,
  tipo        text not null check (tipo in ('corrida_fallida', 'corrida_parcial', 'costo_alto',
                                            'control_negativo', 'control_positivo', 'presupuesto_agotado')),
  clave       text not null,
  detalle     jsonb not null default '{}'::jsonb,
  creada_en   timestamptz not null default now(),
  atendida_en timestamptz,
  constraint auditoria_alertas_unica unique (corrida_id, tipo, clave)
);
create index if not exists auditoria_alertas_pendientes_idx
  on public.auditoria_alertas (creada_en) where atendida_en is null;

-- =====================================================================
-- RLS y permisos
-- =====================================================================
alter table public.auditoria_modelos      enable row level security;
alter table public.auditoria_corridas     enable row level security;
alter table public.auditoria_canarios     enable row level security;
alter table public.auditoria_resultados   enable row level security;
alter table public.auditoria_sondeos      enable row level security;
alter table public.auditoria_preferencias enable row level security;
alter table public.auditoria_envios       enable row level security;
alter table public.auditoria_plantillas   enable row level security;
alter table public.auditoria_alertas      enable row level security;

-- Supabase concede por defecto todo en tablas nuevas de public a anon y authenticated:
-- se retira y se concede solo lo necesario.
revoke all on public.auditoria_modelos, public.auditoria_corridas, public.auditoria_canarios,
              public.auditoria_resultados, public.auditoria_sondeos, public.auditoria_preferencias,
              public.auditoria_envios, public.auditoria_plantillas, public.auditoria_alertas
  from public, anon, authenticated;

grant all on public.auditoria_modelos, public.auditoria_corridas, public.auditoria_canarios,
             public.auditoria_resultados, public.auditoria_sondeos, public.auditoria_preferencias,
             public.auditoria_envios, public.auditoria_plantillas, public.auditoria_alertas
  to service_role;

-- auditoria_resultados: el titular ve solo los suyos, de modo real y publicados.
-- Sin join en la política: visible_titular lo fija solo la fase publicar.
drop policy if exists "titular ve sus resultados publicados" on public.auditoria_resultados;
create policy "titular ve sus resultados publicados" on public.auditoria_resultados
  for select to authenticated
  using (creador_id = public.mi_creador_id() and modo = 'real' and visible_titular);

-- Permiso por columna: un "select *" da permission denied a propósito
-- (log_p0, logaritmos, rango_holm, auditoria_id, similitud y resolucion_minima no se exponen).
grant select (id, corrida_id, obra_id, modelo_id, prueba, n_sondeos, k_detecciones,
              p_crudo, p_ajustado, nivel, version_metodologia, evaluado_en)
  on public.auditoria_resultados to authenticated;

-- auditoria_preferencias: el titular lee, crea y cambia solo su fila.
drop policy if exists "titular lee su preferencia" on public.auditoria_preferencias;
create policy "titular lee su preferencia" on public.auditoria_preferencias
  for select to authenticated using (creador_id = public.mi_creador_id());

drop policy if exists "titular crea su preferencia" on public.auditoria_preferencias;
create policy "titular crea su preferencia" on public.auditoria_preferencias
  for insert to authenticated with check (creador_id = public.mi_creador_id());

drop policy if exists "titular cambia su preferencia" on public.auditoria_preferencias;
create policy "titular cambia su preferencia" on public.auditoria_preferencias
  for update to authenticated
  using (creador_id = public.mi_creador_id()) with check (creador_id = public.mi_creador_id());

grant select on public.auditoria_preferencias to authenticated;
grant insert (creador_id, auditoria_activa, correo_activo, idioma_informe, modo_siembra)
  on public.auditoria_preferencias to authenticated;
-- creador_id también en update: el upsert de PostgREST (supabase-js .upsert) genera
-- "on conflict do update set creador_id = excluded.creador_id, ...". Es seguro porque la
-- política exige creador_id = mi_creador_id() antes y después, así que no se puede reasignar.
grant update (creador_id, auditoria_activa, correo_activo, idioma_informe, modo_siembra)
  on public.auditoria_preferencias to authenticated;

-- El resto de tablas no tiene políticas: solo service_role.
