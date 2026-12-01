-- =====================================================================
-- ECO · Esquema inicial compartido (dueña: Persona 1)
-- Tablas: creadores, obras, fragmentos, compradores, api_keys,
--         consultas, pagos, auditorias
-- Cualquier cambio a este esquema se pide por PR a la Persona 1.
-- =====================================================================

create extension if not exists vector   with schema extensions;  -- pgvector
create extension if not exists pgcrypto with schema extensions;  -- digest(), gen_random_bytes()

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------
create type public.regla_obra as enum ('libre', 'de_pago', 'prohibido');   -- el semáforo
create type public.tipo_obra as enum ('texto', 'audio', 'video', 'imagen');
create type public.origen_obra as enum ('subida', 'rss', 'enlace');
create type public.estado_obra as enum ('procesando', 'lista', 'error', 'retirada');
create type public.resultado_consulta as enum ('respondida', 'pago_requerido', 'prohibida', 'error');
create type public.estado_pago as enum ('pendiente', 'pagado', 'cancelado');

-- ---------------------------------------------------------------------
-- Utilidad: mantener actualizado_en
-- ---------------------------------------------------------------------
create or replace function public.tocar_actualizado_en()
returns trigger language plpgsql as $$
begin
  new.actualizado_en := now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- creadores  (dueños de las obras; se enlazan a auth.users al registrarse)
-- ---------------------------------------------------------------------
create table public.creadores (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid unique references auth.users (id) on delete set null,
  nombre             text not null,
  email              text unique,
  bio                text,
  rss_url            text,                                   -- feed que sondea n8n
  regla_por_defecto  public.regla_obra not null default 'de_pago',
  precio_por_defecto numeric(10,4) not null default 0.0200 check (precio_por_defecto >= 0),  -- USD por consulta (supuesto)
  verificado         boolean not null default false,
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now()
);
comment on table public.creadores is 'Creadores registrados en ECO. user_id es null para creadores de prueba o aún sin cuenta.';

create trigger creadores_actualizado before update on public.creadores
  for each row execute function public.tocar_actualizado_en();

-- ---------------------------------------------------------------------
-- obras  (registro de autoría + regla del semáforo)
-- ---------------------------------------------------------------------
create table public.obras (
  id                   uuid primary key default gen_random_uuid(),
  creador_id           uuid not null references public.creadores (id) on delete cascade,
  titulo               text not null,
  tipo                 public.tipo_obra   not null default 'texto',
  origen               public.origen_obra not null default 'subida',
  url_origen           text,
  guid_rss             text,                                 -- evita duplicar artículos del feed
  storage_path         text,                                 -- ruta en el bucket "originales"
  mime_type            text,
  hash_sha256          text not null check (hash_sha256 ~ '^[0-9a-f]{64}$'),  -- huella del original
  sellado_en           timestamptz not null default now(),   -- sello de tiempo del registro en ECO
  publicado_en         timestamptz,                          -- fecha original de publicación (p. ej. del feed)
  regla                public.regla_obra not null,
  precio_por_consulta  numeric(10,4) not null default 0 check (precio_por_consulta >= 0),
  idioma               text not null default 'es',
  tema                 text,
  estado               public.estado_obra not null default 'procesando',
  error                text,
  num_fragmentos       integer not null default 0,
  canario              text,                                 -- lo escribe la Persona 4
  canario_insertado_en timestamptz,                          -- lo escribe la Persona 4
  creado_en            timestamptz not null default now(),
  actualizado_en       timestamptz not null default now(),
  constraint obra_de_pago_con_precio check (regla <> 'de_pago' or precio_por_consulta > 0),
  constraint obra_hash_unico unique (creador_id, hash_sha256),
  constraint obra_guid_unico unique (creador_id, guid_rss)
);
comment on column public.obras.hash_sha256 is 'SHA-256 en hex de los bytes del original. Junto con sellado_en es la prueba de autoría.';
comment on column public.obras.regla is 'Semáforo: libre, de_pago o prohibido. Lo aplica /consulta (Persona 2).';

create index obras_creador_idx on public.obras (creador_id);
create index obras_estado_regla_idx on public.obras (estado, regla);

create trigger obras_actualizado before update on public.obras
  for each row execute function public.tocar_actualizado_en();

-- ---------------------------------------------------------------------
-- fragmentos  (trozos consultables con embedding y búsqueda de texto)
-- Embeddings: gte-small de Supabase Edge Runtime = 384 dimensiones.
-- ---------------------------------------------------------------------
create table public.fragmentos (
  id             bigint generated always as identity primary key,
  obra_id        uuid not null references public.obras (id) on delete cascade,
  orden          integer not null,
  contenido      text not null,
  num_caracteres integer generated always as (char_length(contenido)) stored,
  embedding      extensions.vector(384),
  fts            tsvector generated always as (to_tsvector('spanish', contenido)) stored,
  creado_en      timestamptz not null default now(),
  constraint fragmento_orden_unico unique (obra_id, orden)
);

create index fragmentos_obra_idx on public.fragmentos (obra_id);
create index fragmentos_fts_idx on public.fragmentos using gin (fts);
create index fragmentos_embedding_idx on public.fragmentos
  using hnsw (embedding extensions.vector_cosine_ops);
create index fragmentos_sin_embedding_idx on public.fragmentos (id) where embedding is null;

-- ---------------------------------------------------------------------
-- compradores  (apps, agentes o empresas de IA que consultan ECO)
-- ---------------------------------------------------------------------
create table public.compradores (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null,
  email      text unique,
  tipo       text not null default 'app' check (tipo in ('app', 'agente', 'empresa')),
  activo     boolean not null default true,
  creado_en  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- api_keys  (la lógica es de la Persona 2; aquí solo la tabla)
-- Nunca se guarda la llave en claro: solo su SHA-256.
-- ---------------------------------------------------------------------
create table public.api_keys (
  id                uuid primary key default gen_random_uuid(),
  comprador_id      uuid not null references public.compradores (id) on delete cascade,
  nombre            text not null default 'principal',
  prefijo           text not null,                            -- primeros caracteres, para mostrar
  key_hash          text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  activa            boolean not null default true,
  limite_por_minuto integer not null default 60  check (limite_por_minuto > 0),
  limite_por_dia    integer not null default 1000 check (limite_por_dia > 0),
  ultimo_uso_en     timestamptz,
  revocada_en       timestamptz,
  creado_en         timestamptz not null default now()
);
create index api_keys_comprador_idx on public.api_keys (comprador_id);

-- ---------------------------------------------------------------------
-- consultas  (una fila por obra usada en cada llamada a /consulta)
-- Contrato P2 → P3: comprador, obra, fecha, costo.
-- ---------------------------------------------------------------------
create table public.consultas (
  id            bigint generated always as identity primary key,
  solicitud_id  uuid not null default gen_random_uuid(),     -- agrupa filas de una misma llamada
  comprador_id  uuid not null references public.compradores (id),
  api_key_id    uuid references public.api_keys (id) on delete set null,
  obra_id       uuid references public.obras (id) on delete set null,
  fragmento_id  bigint references public.fragmentos (id) on delete set null,
  pregunta      text,
  resultado     public.resultado_consulta not null,
  costo         numeric(10,4) not null default 0 check (costo >= 0),
  pagada        boolean not null default false,
  creado_en     timestamptz not null default now()
);
create index consultas_obra_fecha_idx on public.consultas (obra_id, creado_en);
create index consultas_comprador_fecha_idx on public.consultas (comprador_id, creado_en);
create index consultas_api_key_fecha_idx on public.consultas (api_key_id, creado_en);  -- límites de uso

-- ---------------------------------------------------------------------
-- pagos  (la lógica de reparto es de la Persona 3)
-- ---------------------------------------------------------------------
create table public.pagos (
  id                 uuid primary key default gen_random_uuid(),
  creador_id         uuid not null references public.creadores (id) on delete cascade,
  periodo_inicio     date not null,
  periodo_fin        date not null,
  num_consultas      integer not null default 0,
  total_cobrado      numeric(12,4) not null default 0,
  comision_pct       numeric(5,2)  not null default 15.00,
  comision           numeric(12,4) not null default 0,
  monto_creador      numeric(12,4) not null default 0,
  estado             public.estado_pago not null default 'pendiente',
  referencia_externa text,                                    -- p. ej. id de Stripe en modo prueba
  creado_en          timestamptz not null default now(),
  constraint pago_periodo_valido check (periodo_fin >= periodo_inicio),
  constraint pago_periodo_unico unique (creador_id, periodo_inicio, periodo_fin)
);

-- ---------------------------------------------------------------------
-- auditorias  (la escribe la Persona 4 desde n8n)
-- ---------------------------------------------------------------------
create table public.auditorias (
  id                uuid primary key default gen_random_uuid(),
  obra_id           uuid not null references public.obras (id) on delete cascade,
  modelo            text not null,
  prompt            text,
  respuesta         text,
  canario_detectado boolean,
  similitud         numeric,
  p_valor           numeric,
  umbral            numeric,           -- fijado ANTES de medir
  creado_en         timestamptz not null default now()
);
create index auditorias_obra_idx on public.auditorias (obra_id, creado_en);

-- ---------------------------------------------------------------------
-- Alta automática: al registrarse en Auth se crea (o se enlaza) su creador
-- ---------------------------------------------------------------------
create or replace function public.alta_creador()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.creadores (user_id, email, nombre)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'nombre', split_part(new.email, '@', 1))
  )
  on conflict (email) do update
    set user_id = excluded.user_id
    where public.creadores.user_id is null;   -- enlaza un creador de prueba ya existente
  return new;
end $$;

create trigger al_registrarse_crear_creador
  after insert on auth.users
  for each row execute function public.alta_creador();
