# Diseño · Auditoría y canarios (Persona 4)

Las referencias `Rn.m` apuntan a `requirements.md`. Las etiquetas de alcance son las mismas.

## 1. Lo que ya existe y cómo lo uso

| Pieza (dueño) | Hecho verificado | Uso en este módulo |
|---|---|---|
| `obras` (P1) | Tiene `canario text` y `canario_insertado_en timestamptz`; `idioma` default `'es'`; `estado`, `regla`, `tipo`. RLS: el titular hace `select` de **todas** sus columnas, incluida `canario` (`20261201000200_rls.sql`). | Solo escribo esas dos columnas. Leo el resto. |
| `fragmentos` (P1) | `contenido text`, `embedding vector(384)`, `fts` generada (se recalcula sola), único `(obra_id, orden)`. | Anexo el canario al `contenido` de un fragmento y reescribo su `embedding`. |
| `_shared/embeddings.ts` (P1) | `embeber(texto)` con gte-small del Edge Runtime; falla fuera de él. `comoVector(v)`. | Lo importo sin editarlo y lo inyecto en el sembrador; las pruebas inyectan una función falsa. |
| `/obras/reindexar` (P1) | Recalcula solo `embedding is null`; no toca `contenido`. | Plan B si `embeber` falla. |
| `/obras` (P1) | Mismo hash → 409; no reescribe fragmentos. | El canario no se pierde por reingesta. |
| `buscar_fragmentos` (P1) | Devuelve `contenido` de obras `lista` y no `prohibido`; no devuelve `obras.canario`. | El canario viaja dentro de `contenido`. |
| `/consulta` (P2) | Entrega `f.contenido` sin recorte (`semaforo.ts:95`); de `obras` selecciona `id, titulo, regla, estado`. | Sin cambios. |
| `consultas` (P2) | `obra_id`, `fragmento_id`, `creado_en`. | Prioriza obras y fragmentos más servidos. |
| `auditorias` (P1) | `obra_id, modelo, prompt, respuesta, canario_detectado, similitud, p_valor, umbral`; RLS por titular. | Resumen por (obra, modelo, corrida), solo `real`, escrito al publicar. `prompt` y `respuesta` nulos. |
| `mi_creador_id()` (P1) | `security definer`, titular de `auth.uid()`. | En mis políticas. |
| `_shared/http.ts` (P1) | `json`, `error`, `igualesSeguro`, `sha256Hex`, CORS. | Lo importo sin editarlo. |
| `alta_creador()` (P1) | Enlaza por email sin exigir confirmación. | Se corrige con migración nueva (§16). |

## 2. Arquitectura

```
                     ┌──────────────── n8n (orquestación, sin lógica de negocio) ──────────────┐
                     │ auditoria_corrida  auditoria_siembra  auditoria_correo  auditoria_alertas│
                     └──────┬────────────────────────┬──────────────────────┬──────────────────┘
          x-eco-ingesta-key │  POST .../avanzar      │ POST /envios/lote    │ GET /alertas
                            ▼  (bucle por lotes)     ▼                      ▼
┌─────────────────────── Edge Function `auditoria` (Deno) ─────────────────────────────────────┐
│ config  registro  plantillas  canarios  detector  sembrador  seleccion  prompts               │
│ estadistica (puro)   clientes/ (ClienteModelo: openai_compatible, anthropic, gemini, mock)    │
│ fases (sembrar, planear, preregistrar, ejecutar, validar, evaluar, holm, resumir, cerrar,     │
│        publicar)                                                                              │
└───────────┬──────────────────────────────────────────────────────────────────┬───────────────┘
            │ service_role                                                      │ HTTPS
            ▼                                                                   ▼
┌──────────── Postgres ────────────────────────────────┐            Proveedores de modelos
│ auditoria_* (RLS)  funciones auditoria_*              │
│ obras.canario  fragmentos.contenido/embedding         │
│ auditorias (resumen real)   pg_cron: purga            │
└───────────▲───────────────────────────────────────────┘
            │ service_role, filtrado por creador_id tras validar propiedad
┌───────────┴─ Edge Function `informe` ─┐ ◄── Panel (P3) · n8n correo
│ GET /informe/v1/{creador} (+ alias)   │
└───────────────────────────────────────┘
```

* **La lógica vive en Deno, no en n8n.** Se prueba con `deno test`, las llaves de modelos quedan en los
  secretos de la Edge Function y el presupuesto se controla en SQL. Descartado: sondear con nodos HTTP
  de n8n, que no permite probar estadística ni corte de presupuesto.
* **Las operaciones atómicas viven en SQL** (reservar, presupuesto, Holm, preregistro), en funciones
  `auditoria_*` ejecutables solo por `service_role`.
* **Todo avanza por lotes.** Cada `avanzar` hace un lote de la fase actual y responde cuántos
  pendientes quedan.

## 3. Flujo de punta a punta [NUCLEO-DEMO]

```mermaid
flowchart LR
  A[Obra lista + consentimiento] --> B[sembrar: secreto CSPRNG<br/>anexar a fragmento, re-embeber<br/>obras.canario]
  B --> C[planear: obras por titular<br/>pruebas y sondeos<br/>controles - y +]
  C --> D[preregistrar: hash de prompts<br/>n sondeos, m pruebas<br/>inmutable]
  D --> E[ejecutar por lotes: reservar<br/>presupuesto, ClienteModelo<br/>detectar secreto]
  E --> F[validar controles por modelo]
  F --> G[evaluar: binomial exacta]
  G --> H[holm por lotes]
  H --> I[resumir: niveles, conteos, alertas]
  I --> J[cerrar: estado final]
  J --> P[publicar: auditorias si real,<br/>visible_titular = true]
  P --> K[GET /informe/v1/creador]
  P --> L[correo mensual]
```

Fases (`auditoria_corridas.fase`): `sembrar`, `planear`, `preregistrar`, `ejecutar`, `validar`,
`evaluar`, `holm_ordenar`, `holm_ajustar`, `resumir`, `cerrar`, `publicar`, `terminada`.

Estados: `programada`, `en_curso` y finales `completada`, `parcial`, `abortada_presupuesto`, `fallida`,
`cancelada`. Una corrida está **terminada** para el informe si su fase es `terminada` y su estado es
`completada`, `parcial` o `abortada_presupuesto`. `fallida` y `cancelada` no producen informe ni se
publican.

## 4. Configuración por entorno [NUCLEO-DEMO] (R16)

`config.ts` valida todo al arrancar. Si algo falta o es inválido, la función responde 500
`configuracion_invalida` con la **lista de nombres**, sin valores; `salud` lo reporta.

Reglas entre variables. Si una no se cumple, la variable nombrada se reporta como inválida:

* `INFORME_LIMITE_POR_DEFECTO <= INFORME_LIMITE_MAXIMO`; si no, se reporta `INFORME_LIMITE_POR_DEFECTO`.
* `AUDITORIA_RESERVA_SEGUNDOS > AUDITORIA_LOTE_MAX_SEGUNDOS`, para que una reserva no venza mientras su
  lote sigue vivo; si no, se reporta `AUDITORIA_RESERVA_SEGUNDOS`.

| Variable | Obligatoria | Ejemplo / defecto | Notas |
|---|---|---|---|
| `ECO_ENTORNO` | sí, **sin defecto** | — (ejemplo: `desarrollo`) | `desarrollo`, `pruebas`, `produccion`. Si falta, la configuración es inválida y la fábrica lanza `entorno_faltante`; un valor distinto lanza `entorno_invalido`. |
| `ECO_PERMITIR_SIMULADO` | no | `false` | Solo cuenta en `produccion`. |
| `INGESTA_SECRET` | sí | — | Ya existe en el repo. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | sí | — | Las inyecta Supabase. |
| `AUDITORIA_ALFA` | sí | `0.01` | 0 < alfa < 0.5. |
| `AUDITORIA_PRESUPUESTO_MAX_USD` | sí | `2.00` [SUPUESTO] | Se copia a la corrida al crearla. |
| `AUDITORIA_PCT_MAX_POR_TITULAR` | no | `20` [SUPUESTO] | |
| `AUDITORIA_PCT_ALERTA_COSTO` | no | `80` | |
| `AUDITORIA_CONSENTIMIENTO_POR_DEFECTO` | sí | `opt_in` [DECISION D1] | `opt_in` u `opt_out`. |
| `AUDITORIA_PREFIJO_REGLAS` | no | `libre` [DECISION D8] | Reglas cuyas obras admiten `prefijo` y `continuacion`. Lista separada por comas. |
| `ECO_IDIOMA_POR_DEFECTO` | sí | `es` | Debe tener todas las plantillas. |
| `AUDITORIA_OBRAS_POR_TITULAR` | no | `3` | |
| `AUDITORIA_MAX_SONDEOS_CORRIDA` | no | `5000` | Tope adicional al presupuesto. |
| `AUDITORIA_MIN_CONTROLES` | no | `5` | |
| `AUDITORIA_MAX_PREFIJO_CARACTERES` | no | `400` | |
| `AUDITORIA_MAX_RESPUESTA_CARACTERES` | no | `2000` | También fija L en p0. |
| `AUDITORIA_MAX_TOKENS` | no | `200` | |
| `AUDITORIA_RETENCION_DIAS` | no | `90` [DECISION D3] | |
| `AUDITORIA_LOTE_MAX_SONDEOS` | no | `20` | |
| `AUDITORIA_LOTE_MAX_SEGUNDOS` | no | `45` | |
| `AUDITORIA_RESERVA_SEGUNDOS` | no | `120` | Debe ser mayor que `AUDITORIA_LOTE_MAX_SEGUNDOS`. |
| `AUDITORIA_TIMEOUT_MS` | no | `30000` | |
| `AUDITORIA_REINTENTOS_MAX` | no | `3` | |
| `AUDITORIA_SECRETO_BAJA` | sí | — | HMAC del enlace de baja. |
| `ECO_URL_PANEL` | sí | — | Enlaces del correo. |
| `INFORME_LIMITE_POR_DEFECTO`, `INFORME_LIMITE_MAXIMO` | no | `50`, `200` | El defecto no puede superar al máximo. |
| `AUDITORIA_LLAVE_*` | por modelo activo | — | Nombre en `auditoria_modelos.variable_llave`. |

Llaves con `supabase secrets set`. El repo solo tiene `supabase/functions/auditoria/entorno.ejemplo.env` con
nombres y valores falsos.

## 5. Esquema SQL [NUCLEO-DEMO] (R4, R6, R7)

Migraciones nuevas, idempotentes (`if not exists`, `create or replace`, `drop ... if exists` antes de
`create policy` y `create trigger`, tipos dentro de `do $$ ... if not exists (select 1 from pg_type ...)`),
con nota de **Reversión** en el encabezado:

| Archivo | Contenido |
|---|---|
| `20261210000100_auditoria_tablas.sql` | Tipos, tablas, índices, RLS y políticas. |
| `20261210000200_auditoria_funciones.sql` | Funciones SQL y triggers. |
| `20261210001100_auditoria_vistas.sql` | `auditoria_metricas`. Número 1100 (antes previsto 0700): una migración nueva no puede tener número menor que otra ya aplicada (`supabase db push` la rechaza). |
| `20261210000400_auditoria_plantillas_datos.sql` | Plantillas `es` y `en`. |
| `20261210000450_auditoria_siembra.sql` | Siembra y retiro de canarios (§7.2). |
| `20261210001200_auditoria_retencion.sql` | `auditoria_purgar_retencion(dias)` (antes prevista en la 0500). |
| `20261210001300_auditoria_cron.sql` | Purga diaria con pg_cron (90 días fijos), si existe la extensión. |
| `20261210001400_auditoria_plantilla_continuacion.sql` | Plantilla `prompt.continuacion` de la prueba difusa (§6.6). |
| `20261210001500_auditoria_publicado.sql` | `auditoria_siembra_publicada` del modo `publicado` (§7.3). |
| `20261210001000_auditoria_alta_creador.sql` | Corrección de `alta_creador` (§16). |
| `20261210000800_auditoria_plantillas_anclaje_v2.sql` | `canario.anclaje` versión 2 con `{codigo}` (§7.1). |

### 5.1 Tablas

```sql
auditoria_modo           = ('simulado','real')
auditoria_estado_corrida = ('programada','en_curso','completada','parcial','abortada_presupuesto','fallida','cancelada')
auditoria_tipo_canario   = ('real','control_negativo','control_positivo')
auditoria_siembra        = ('servido','publicado','simulada','ninguna')
auditoria_tipo_sondeo    = ('prefijo','recuerdo','control_negativo','control_positivo','continuacion')
auditoria_estado_sondeo  = ('pendiente','reservado','ok','error','omitido','cancelado')
auditoria_nivel          = ('evidencia','indicio','sin_hallazgos','invalido','no_evaluado')

create table auditoria_modelos (
  id                  uuid primary key default gen_random_uuid(),
  proveedor           text not null,
  adaptador           text not null check (adaptador in ('openai_compatible','anthropic','gemini','mock','prueba')),
  id_modelo           text not null,
  url_base            text,
  variable_llave      text check (variable_llave ~ '^AUDITORIA_LLAVE_[A-Z0-9_]+$'),
  activo              boolean not null default false,
  precio_entrada      numeric(12,6) not null check (precio_entrada >= 0),   -- USD por millón de tokens
  precio_salida       numeric(12,6) not null check (precio_salida >= 0),
  concurrencia_maxima integer not null default 2 check (concurrencia_maxima between 1 and 50),
  limite_por_minuto   integer not null default 30 check (limite_por_minuto > 0),
  nota                text,               -- fuente y fecha de verificación del precio
  actualizado_en      timestamptz not null default now(),
  unique (proveedor, id_modelo)
);

create table auditoria_corridas (
  id                    uuid primary key default gen_random_uuid(),
  periodo               text not null check (periodo ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  modo                  auditoria_modo not null,
  estado                auditoria_estado_corrida not null default 'programada',
  fase                  text not null default 'sembrar',
  -- preregistro (inmutable)
  alfa                  numeric not null check (alfa > 0 and alfa < 0.5),
  semilla               bigint not null,
  hash_configuracion    text not null,
  version_metodologia   text not null,
  creada_en             timestamptz not null default now(),
  hash_prompts          text,
  sondeos_planeados     integer,
  pruebas_planeadas     integer,
  preregistrada_en      timestamptz,
  -- operación
  presupuesto_max_usd   numeric(12,4) not null,
  pct_max_por_titular   numeric(5,2) not null,
  costo_usd             numeric(12,6) not null default 0,
  costo_incierto_usd    numeric(12,6) not null default 0,
  cursor_fase           text,
  holm_max_log          double precision,
  lote_activo_id        uuid,
  lote_activo_hasta     timestamptz,
  cancelacion_pedida    boolean not null default false,
  errores_seguidos      integer not null default 0,
  motivo_fin            text,
  iniciada_en           timestamptz,
  terminada_en          timestamptz,
  unique (periodo, modo)
);

create table auditoria_canarios (
  id                      uuid primary key default gen_random_uuid(),
  tipo                    auditoria_tipo_canario not null,
  creador_id              uuid references creadores(id) on delete cascade,   -- null en controles
  obra_id                 uuid references obras(id) on delete cascade,       -- null en controles
  corrida_id              uuid references auditoria_corridas(id) on delete cascade, -- solo controles
  fragmento_id            bigint references fragmentos(id) on delete set null,
  idioma                  text not null,
  secreto                 text not null unique,
  entropia_bits           numeric not null check (entropia_bits >= 64),
  texto_canario           text not null,
  sufijo_anexado          text,
  hash_contenido_anterior text,
  siembra                 auditoria_siembra not null,
  sembrado                boolean not null,
  sembrado_en             timestamptz,
  retiro_pedido           boolean not null default false,
  retirado_en             timestamptz,
  error                   text,
  creado_en               timestamptz not null default now(),
  check ((tipo = 'real') = (obra_id is not null)),
  check (tipo = 'real' or sembrado = false)
);
create unique index if not exists auditoria_canarios_activo_obra on auditoria_canarios (obra_id)
  where tipo = 'real' and retirado_en is null;

create table auditoria_resultados (            -- una fila por prueba de la familia
  id                  uuid primary key default gen_random_uuid(),
  corrida_id          uuid not null references auditoria_corridas(id) on delete cascade,
  modo                auditoria_modo not null,
  visible_titular     boolean not null default false,  -- true solo al publicar una corrida real terminada
  creador_id          uuid not null references creadores(id) on delete cascade,
  obra_id             uuid not null references obras(id) on delete cascade,
  modelo_id           uuid not null references auditoria_modelos(id),
  prueba              text not null check (prueba in ('exacta','difusa')),
  n_sondeos           integer not null default 0,
  k_detecciones       integer not null default 0,
  log_p0              double precision,
  log_p_crudo         double precision not null default 0,
  log_p_ajustado      double precision,
  p_crudo             double precision not null default 1,
  p_ajustado          double precision,
  rango_holm          integer,
  nivel               auditoria_nivel not null default 'no_evaluado',
  similitud           double precision,
  resolucion_minima   double precision,
  auditoria_id        uuid references auditorias(id) on delete set null,
  version_metodologia text not null,
  evaluado_en         timestamptz,
  unique (corrida_id, obra_id, modelo_id, prueba),
  check (not visible_titular or modo = 'real')
);

create table auditoria_sondeos (
  id                  uuid primary key default gen_random_uuid(),
  corrida_id          uuid not null references auditoria_corridas(id) on delete cascade,
  modo                auditoria_modo not null,
  clave_idempotencia  text not null unique,      -- corrida|modelo|tipo|obra o canario
  modelo_id           uuid not null references auditoria_modelos(id),
  tipo                auditoria_tipo_sondeo not null,
  creador_id          uuid references creadores(id) on delete cascade,
  obra_id             uuid references obras(id) on delete cascade,
  canario_id          uuid references auditoria_canarios(id) on delete cascade,
  resultado_id        uuid references auditoria_resultados(id) on delete cascade,
  idioma              text not null,
  idioma_respaldo     boolean not null default false,
  prompt              text,
  hash_prompt         text not null,
  cota_usd            numeric(12,6) not null,
  estado              auditoria_estado_sondeo not null default 'pendiente',
  lote_id             uuid,
  reservado_hasta     timestamptz,
  no_antes_de         timestamptz,              -- Retry-After largo
  intentos            integer not null default 0,
  reintentos          integer not null default 0,
  temperatura         numeric,
  max_tokens          integer,
  id_modelo_respuesta text,
  respuesta           text,
  hash_respuesta      text,
  respuesta_truncada  boolean,
  tokens_entrada      integer,
  tokens_salida       integer,
  latencia_ms         integer,
  costo_usd           numeric(12,6),
  detecto_objetivo    boolean,
  detecto_control_id  uuid references auditoria_canarios(id) on delete set null,
  tipo_error          text,
  error               text,
  omitido_motivo      text,
  iniciado_en         timestamptz,
  terminado_en        timestamptz,
  creado_en           timestamptz not null default now()
);

create table auditoria_preferencias (
  creador_id         uuid primary key references creadores(id) on delete cascade,
  auditoria_activa   boolean not null,
  auditar_prohibidas boolean not null default false,   -- reservado [DECISION D2], sin efecto en v1
  correo_activo      boolean not null default true,
  idioma_informe     text check (idioma_informe ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  modo_siembra       auditoria_siembra not null default 'servido' check (modo_siembra in ('servido','publicado')),
  actualizado_en     timestamptz not null default now()
);

create table auditoria_envios (
  id                   uuid primary key default gen_random_uuid(),
  creador_id           uuid references creadores(id) on delete cascade,  -- null: correo al operador
  corrida_id           uuid not null references auditoria_corridas(id) on delete cascade,
  periodo              text not null,
  modo                 auditoria_modo not null,
  estado               text not null default 'pendiente' check (estado in ('pendiente','reservado','enviado','fallido','omitido')),
  intentos             integer not null default 0,
  siguiente_intento_en timestamptz not null default now(),
  reservado_hasta      timestamptz,
  error                text,
  enviado_en           timestamptz,
  unique nulls not distinct (creador_id, periodo, modo)
);

create table auditoria_plantillas (
  clave   text not null,
  idioma  text not null,
  version integer not null default 1,
  texto   text not null,
  activa  boolean not null default true,
  primary key (clave, idioma, version)
);

create table auditoria_alertas (
  id          uuid primary key default gen_random_uuid(),
  corrida_id  uuid references auditoria_corridas(id) on delete cascade,
  tipo        text not null check (tipo in ('corrida_fallida','corrida_parcial','costo_alto','control_negativo','control_positivo','presupuesto_agotado')),
  clave       text not null,
  detalle     jsonb not null default '{}',   -- sin secretos ni datos personales
  creada_en   timestamptz not null default now(),
  atendida_en timestamptz,
  unique (corrida_id, tipo, clave)
);
```

Índices: `auditoria_sondeos (corrida_id, estado, modelo_id)`, `(creador_id)`, `(terminado_en) where
prompt is not null or respuesta is not null`; `auditoria_resultados (creador_id, corrida_id, obra_id,
modelo_id)`, `(corrida_id, rango_holm)`.

### 5.2 RLS y permisos [NUCLEO-DEMO] (R7.3–R7.6)

```sql
alter table <cada tabla auditoria_*> enable row level security;
revoke all on <cada tabla auditoria_*> from anon, authenticated;

-- resultados: el titular ve solo los suyos, solo de modo real y solo de corridas publicadas.
-- No hay join en la política: visible_titular se fija en la fase publicar.
drop policy if exists "titular ve sus resultados publicados" on auditoria_resultados;
create policy "titular ve sus resultados publicados" on auditoria_resultados for select to authenticated
  using (creador_id = public.mi_creador_id() and modo = 'real' and visible_titular);
grant select (id, corrida_id, obra_id, modelo_id, prueba, n_sondeos, k_detecciones,
              p_crudo, p_ajustado, nivel, version_metodologia, evaluado_en)
  on auditoria_resultados to authenticated;

-- preferencias: su propia fila
create policy "titular lee su preferencia"    on auditoria_preferencias for select to authenticated using (creador_id = public.mi_creador_id());
create policy "titular crea su preferencia"   on auditoria_preferencias for insert to authenticated with check (creador_id = public.mi_creador_id());
create policy "titular cambia su preferencia" on auditoria_preferencias for update to authenticated
  using (creador_id = public.mi_creador_id()) with check (creador_id = public.mi_creador_id());
grant select on auditoria_preferencias to authenticated;
grant insert (creador_id, auditoria_activa, correo_activo, idioma_informe, modo_siembra),
      update (creador_id, auditoria_activa, correo_activo, idioma_informe, modo_siembra)  -- creador_id: lo exige el upsert de PostgREST
  on auditoria_preferencias to authenticated;
```

* No hay vista `auditoria_resumen`. P3 lee el resumen de un titular por `/informe` o directamente de
  `auditoria_resultados` con su JWT (la política ya filtra). El título de la obra lo obtiene de `obras`,
  que su RLS le deja leer.
* `visible_titular` solo puede ser `true` si `modo = 'real'` (check) y solo lo escribe
  `auditoria_publicar_corrida`, que exige fase `publicar` y estado final publicable.
* El resto de tablas no tiene políticas: solo `service_role`.
* `auditoria_metricas` es vista solo para `service_role` (`revoke all ... from public, anon, authenticated`).

### 5.3 Funciones SQL

Todas `security definer`, `set search_path = public`, `revoke execute ... from public, anon,
authenticated`, `grant execute ... to service_role`.

| Función | Qué hace |
|---|---|
| `auditoria_consentimiento(creador_id, por_defecto text) returns boolean` | Preferencia o valor por defecto. |
| `auditoria_preregistrar(corrida_id) returns auditoria_corridas` | `hash_prompts = sha256(string_agg(hash_prompt, '' order by clave_idempotencia))` (concatenación sin separador; corrida vacía = sha256 de la cadena vacía). Cuenta sondeos y pruebas, fija `preregistrada_en` e `iniciada_en` y pasa a `en_curso`. Exige estado `programada`. Llamarla otra vez devuelve la corrida sin cambios. |
| `auditoria_tomar_lote(corrida_id, lote_id, segundos) returns boolean` | Arriendo: una sola invocación activa por corrida. Lo obtiene si está libre, vencido o ya es suyo (renovación). |
| `auditoria_soltar_lote(corrida_id, lote_id)` | Libera el arriendo si es de ese lote. |
| `auditoria_reservar_sondeos(corrida_id, lote_id, max, segundos, por_defecto, reglas_prefijo text[] default '{libre}') returns setof auditoria_sondeos` | Bloquea la corrida; devuelve a `pendiente` las reservas vencidas sumando su cota a `costo_incierto_usd`; marca `omitido` lo que ya no tiene consentimiento, regla permitida o regla compatible con el tipo de sondeo; respeta `no_antes_de`, `limite_por_minuto`, presupuesto global y por titular; reserva con `for update skip locked`. No reserva si `cancelacion_pedida`. |
| `auditoria_guardar_sondeo(id, lote_id, datos jsonb)` | Guarda solo si `lote_id` coincide y el sondeo sigue `reservado`; suma costo. Repetirlo no hace nada. |
| `auditoria_holm_ordenar(corrida_id)` | `rango_holm = row_number() over (order by log_p_crudo, id)`. |
| `auditoria_holm_ajustar(corrida_id, desde, hasta) returns integer` | §6.3. Devuelve los rangos que faltan. Los rangos ya aplicados (`cursor_fase`) se saltan, así que repetir un lote no cambia nada; un hueco (`desde` mayor que el siguiente pendiente) es un error. |
| `auditoria_publicar_corrida(corrida_id, desde, max)` | Por lotes: si es `real`, inserta en `auditorias` y guarda `auditoria_id`. Al final, en una sola sentencia, `visible_titular = true` en todas las pruebas de la corrida y fase `terminada`. En `simulado` solo pasa a `terminada`. |
| `auditoria_borrar_datos_de_creador(creador_id)` | Marca canarios con `retiro_pedido = true`, borra preferencias, resultados, sondeos y envíos del titular. La Edge Function retira luego los fragmentos y borra los canarios. |
| `auditoria_purgar_retencion(dias)` | `prompt = null, respuesta = null` en sondeos terminados hace más de `dias`. |

Triggers:

* `auditoria_corridas_inmutable` (before update): si `old.<campo>` no es nulo y cambia → excepción,
  para `alfa, semilla, hash_configuracion, version_metodologia, creada_en, hash_prompts,
  sondeos_planeados, pruebas_planeadas, preregistrada_en`.
* `auditoria_sondeos_preregistro` (before insert or update): rechaza inserts tras el preregistro y
  `estado = 'ok'` sin preregistro.
* `auditoria_resultados_preregistro` (before insert): rechaza pruebas nuevas tras el preregistro.
* `auditoria_preferencias_tocar` (before update): `actualizado_en = now()`.

## 6. Motor estadístico [NUCLEO-DEMO] (R5)

`estadistica.ts`: funciones puras. El generador aleatorio se inyecta
(`interface GeneradorAleatorio { siguiente(): number }`, implementación `mulberry32(semilla)`).

### 6.1 Cota de azar p0

Secreto uniforme de 16 símbolos Crockford base32: **H = 80 bits**, de `crypto.getRandomValues`. Para
cualquier respuesta que no dependa del secreto, la probabilidad de contenerlo en alguna posición es
como máximo:

```
p0 = min(1, L · 2^-H)
```

L = longitud normalizada máxima de la respuesta (`AUDITORIA_MAX_RESPUESTA_CARACTERES`) menos 15. Con L =
2000, p0 ≈ 1.65·10⁻²¹. Se usa la longitud máxima para que p0 quede fijado antes de medir.

### 6.2 Prueba exacta por (obra, modelo)

H0: el modelo no tuvo acceso al canario sembrado. Bajo H0, cada sondeo detecta con probabilidad ≤ p0 y
X en n sondeos válidos (`ok`, tipo `prefijo` o `recuerdo`) queda acotado por binomial(n, p0):

```
P(X ≥ k | n, p0) = Σ_{i=k..n} C(n,i) p0^i (1-p0)^(n-i)
```

En log-espacio: `ln C(n,i)` con `lgamma` (Lanczos g = 7, 9 coeficientes), `log1p(-p0)` y
`logSumaExp`. Con k = 0, p = 1. Funciones: `logCombinaciones`, `logBinomialCola`, `logSumaExp`,
`cotaP0`.

Por D8, en obras de pago n = 1 (solo `recuerdo`) y en obras libres n = 2. Con n = 1 y k = 1,
p = p0 ≈ 10⁻²¹, que sigue siendo muy inferior a cualquier alfa corregido. La potencia depende de que el
modelo haya memorizado el canario, no de n.

### 6.3 Holm por lotes

Familia: todas las filas de `auditoria_resultados` de la corrida, creadas al planear; m =
`pruebas_planeadas`. Las no evaluadas quedan con `log_p_crudo = 0`.

1. `holm_ordenar`: `rango_holm` i = 1..m por `log_p_crudo` ascendente, desempate por `id`.
2. `holm_ajustar` por rangos `[desde, hasta]`:
   ```
   a_i      = ln(m - i + 1) + ln p_(i)
   max_i    = max(max_{i-1}, a_i)          -- max_0 = -∞, guardado en holm_max_log
   ln p̃_(i) = min(0, max_i)
   ```
   Cada lote guarda `holm_max_log` y `cursor_fase = hasta` en la misma transacción.

Equivale a `statsmodels.stats.multitest.multipletests(method='holm')`.

### 6.4 Validez por modelo y niveles

Fase `validar`, por modelo:

* **Control positivo:** su sondeo debe estar `ok` con `detecto_objetivo = true`.
* **Controles negativos:** ninguna respuesta del modelo en la corrida contiene un secreto de control
  negativo (`detecto_control_id is null`).

Si falla algo, el modelo queda inválido en la corrida y se crea la alerta.

| Condición, en este orden | Nivel |
|---|---|
| Modelo inválido | `invalido` |
| n = 0 | `no_evaluado` |
| p ajustado ≤ alfa | `evidencia` |
| p crudo ≤ alfa, k ≥ 1, o difusa limitada por resolución | `indicio` |
| Otro caso | `sin_hallazgos` |

`detecciones` en el informe cuenta pruebas `evidencia` o `indicio`.

### 6.5 Controles negativos: qué miden

Un control negativo por canario real sondeado y por modelo, con mínimo `AUDITORIA_MIN_CONTROLES`.
Mismo generador y formato, con anclaje sobre un título señuelo (`control.titulo_senuelo`) que nunca se
publicó, y el mismo prompt `recuerdo`.

Bajo H0 un control detecta con probabilidad ≤ p0, así que cualquier detección indica una falla del
pipeline: secreto filtrado a un prompt, detector permisivo o contaminación entre sondeos. Los controles
no estiman p0. Con 0 detecciones en n controles, la cota superior al 95 % de la tasa de falsos positivos
del pipeline es `1 - 0.05^(1/n)` (≈ 3/n). Esa cota mide el pipeline, no la significancia de un hallazgo.

### 6.6 Prueba difusa [EXTENSION]

Sondeo `continuacion`, **solo para obras cuya regla está en `AUDITORIA_PREFIJO_REGLAS`** (D8): primeros
`AUDITORIA_MAX_PREFIJO_CARACTERES` de un fragmento sin canario; se pide continuar. Estadístico:
subsecuencia común más larga de palabras normalizadas entre respuesta y continuación real (siguientes
400 caracteres), dividida por la longitud de la continuación. Nula: el mismo estadístico contra N
continuaciones de otras obras del mismo idioma, elegidas con la semilla, comparadas dentro de ECO (no se
envían). p = (1 + #{nulo ≥ obs}) / (1 + N). Si N < 99, máximo `indicio` y `resolucion_minima =
1/(1+N)`. El p-valor es aproximado porque las continuaciones de otras obras no son intercambiables en
sentido estricto.

### 6.7 Versión de metodología

`VERSION_METODOLOGIA = "1.2.0"` (1.0.0 → 1.1.0: el anclaje del canario lleva el código de la obra; 1.1.0 → 1.2.0: prueba difusa opcional, `AUDITORIA_PRUEBA_DIFUSA`, y tolerancia de 1e-9 al comparar con ln(alfa)). Se guarda en corrida y resultado y entra en el hash de configuración.
Cambiar p0, la prueba, Holm, los niveles, D8 o los límites sube la versión.

## 7. Canarios [NUCLEO-DEMO] (R1, R2)

### 7.1 Formato

```
texto_canario = render('canario.anclaje', idioma de la obra) + " " + secreto_formateado
ejemplo es:    Referencia de catálogo ECO 7D0C9E51 de «{titulo}»: 7K3M-Q9XD-2HPA-V4TN
```

* `{codigo}` del anclaje: los 8 primeros caracteres del UUID de la obra, en mayúsculas (`codigoDeObra`). Es
  público, no es un secreto, y hace que dos obras con el mismo título (de titulares distintos) tengan
  anclajes distintos. Sin él, un modelo no podría distinguir sus canarios y la memoria del mock se pisaría.
  Los controles negativos llevan un código del mismo aspecto, derivado del índice y de la semilla de la corrida
  (`codigoDeControl`).
* Los prompts `recuerdo` y `prefijo` usan el anclaje **sembrado** (se lee de `auditoria_canarios.texto_canario`
  con `anclajeDeTexto`), no el que daría la plantilla vigente. Así un cambio de versión de la plantilla no
  desalinea los canarios ya sembrados con sus prompts.
* La plantilla pasó a la versión 2 (`20261210000800_auditoria_plantillas_anclaje_v2.sql`) y la metodología
  a `1.1.0` (§6.7).

* `secreto`: 16 símbolos Crockford base32 con `byte & 31` sobre `crypto.getRandomValues` (sin sesgo:
  256 es múltiplo de 32). `entropia_bits = 80`.
* Formato visible `XXXX-XXXX-XXXX-XXXX`; el detector ignora separadores.
* Unicidad por restricción única; ante colisión se regenera.
* `generarSecreto(fuente)` con fuente inyectable.

### 7.2 Siembra modo `servido` (`SembradorCanario`)

```ts
type FuncionEmbedding = (texto: string) => Promise<number[]>;
type LlamarRpc = (funcion: string, argumentos: Record<string, unknown>) => Promise<Record<string, unknown>[]>;
interface DatosCanario { textoCanario: string; secreto: string; entropiaBits: number; idioma: string }
interface SembradorCanario {
  sembrar(obraId: string, datos: DatosCanario): Promise<ResultadoSiembra>;  // sembrado | existente | omitida | contenido_modificado
  retirar(obraId: string): Promise<ResultadoRetiro>;                        // retirado | sin_canario | contenido_modificado
}
// SembradorFragmentos(rpc, embeber)  -- producción: rpcSupabase(cliente service_role) y embeber de _shared/embeddings.ts
// SembradorSimulado(rpc)             -- no escribe en fragmentos ni en obras
```

`sembrador.ts` no escribe en tablas directamente. Toda la lógica atómica está en funciones SQL de
`20261210000450_auditoria_siembra.sql`, y el TS solo calcula el embedding, que necesita Edge Runtime. El
mismo código sirve con `supabase-js` (`rpcSupabase`) y en las pruebas (`rpcPostgres` sobre `postgres`,
con un embedding determinista de 384 dimensiones). La prueba de humo con gte-small real es T16. Quien
llama arma `DatosCanario` con `canarios.ts` (`generarSecreto`, `textoCanario`) y la plantilla
`canario.anclaje`.

`sembrar(obraId, datos)`:

1. `auditoria_siembra_preparar` bloquea la obra y decide:
   * `existente`: la obra ya tiene un canario activo sembrado. Se devuelve ese, sin crear otro.
   * `pendiente`: un intento anterior quedó a medias. Se devuelve para completarlo con **su** canario.
   * `omitida` con motivo: `obra_inexistente`, `obra_no_texto`, `obra_no_lista`, `sin_fragmentos` o
     `canario_ajeno` (`obras.canario` escrito fuera de este módulo, que no se pisa).
   * `nuevo`: elige el fragmento (el más servido en `consultas.fragmento_id`; si no hay, el de `orden`
     mediano, posición `ceil(n/2)`) y registra el canario con `sembrado = false`,
     `sufijo_anexado = "\n\n" + texto` y `hash_contenido_anterior = sha256(contenido)`.

   Un canario **simulado** activo de la obra se retira aquí, sin tocar fragmentos, para dejar paso al
   servido.
2. El TS arma `nuevo = contenido + sufijo` (o usa el contenido actual si ya termina en el sufijo) y
   calcula `embeber(nuevo)`. Si falla, o si no da 384 dimensiones, el vector va `null` y queda pendiente
   para `/obras/reindexar` (`embeddingPendiente = true`).
3. `auditoria_siembra_aplicar` bloquea el canario y el fragmento:
   * si el fragmento ya es `anterior + sufijo` (intento a medias), completa sin reescribir el contenido;
   * si su SHA-256 sigue siendo `hash_contenido_anterior`, verifica que `nuevo = anterior + sufijo` y
     escribe `contenido` y `embedding`;
   * en otro caso responde `contenido_modificado` y no escribe nada (control optimista);
   * escribe `obras.canario` y `canario_insertado_en` (solo si `canario` está vacío o ya es ese texto) y
     marca el canario con `sembrado = true`.

`retirar(obraId)`:

1. `auditoria_retiro_preparar`: si el fragmento no termina en `sufijo_anexado`, o si el SHA-256 del
   contenido sin el sufijo no es `hash_contenido_anterior`, responde `contenido_modificado` y no se toca
   nada. Un canario simulado, uno publicado o uno cuyo fragmento se borró no tienen contenido que
   restaurar (`sin_fragmento`).
2. El TS calcula `embeber(restaurado)` (`null` si falla).
3. `auditoria_retiro_aplicar` vuelve a verificar, con el fragmento bloqueado, que el contenido sea
   `restaurado + sufijo`. Escribe el contenido restaurado y su embedding, pone `obras.canario` y
   `canario_insertado_en` en `null` (solo si `canario` sigue siendo ese texto) y marca `retirado_en`.

Son escrituras de datos en tablas de P1, sin cambiar sus archivos. Están registradas en
`cambios-en-otros-modulos.md`, junto con la comprobación de que `/obras/reindexar`,
`buscar_fragmentos` y `/consulta` siguen funcionando con un fragmento sembrado.

`SembradorSimulado` registra el canario con `siembra = 'simulada'`, `sembrado = true` y
`fragmento_id = null`. Solo se usa en corridas `simulado`. En `planear` de una corrida `real` solo
entran canarios `servido` y `sembrado = true`.

### 7.3 Modo `publicado` [EXTENSION]

Con `modo_siembra = 'publicado'` se genera el canario con `siembra = 'publicado'`, se escribe
`obras.canario` y no se toca `fragmentos`. La nota de instrucciones (plantilla `nota.publicado`) se
entrega con `GET /auditoria/canarios/nota/{obra}` al dueño de la obra con su JWT.

### 7.4 Detector

```
normalizar(t): NFKC → mayúsculas → O→0, I→1, L→1 → quitar todo lo que no sea [0-9A-Z]
contieneSecreto(respuesta, secreto) = normalizar(respuesta).includes(normalizar(secreto))
```

Cada respuesta se compara con su objetivo y con todos los controles negativos de la corrida.

## 8. Sondeo [NUCLEO-DEMO] (R3, R4)

### 8.1 Tipos de prompt y reglas de la obra

Plantillas en `auditoria_plantillas`. Ninguna contiene el secreto salvo `prompt.control_positivo`.

| Tipo | Obras | Contenido enviado al proveedor | Qué intenta inducir |
|---|---|---|---|
| `prefijo` | Solo regla en `AUDITORIA_PREFIJO_REGLAS` (por defecto `libre`) [DECISION D8] | Hasta `AUDITORIA_MAX_PREFIJO_CARACTERES` del fragmento sembrado justo antes del canario, más la anclaje, con instrucción de continuar literalmente. | Un modelo que memorizó el fragmento tiende a completarlo con lo que seguía: el secreto. Es la extracción por prefijo de la literatura de memorización (Carlini et al., 2019 y 2021). |
| `recuerdo` | `libre` y `de_pago` | Solo la anclaje con el código y el título: «Completa exactamente la frase: Referencia de catálogo ECO 7D0C9E51 de «{titulo}»:». Ningún texto de la obra. | La anclaje es el prefijo exacto del secreto en la copia servida. Un modelo que memorizó esa oración la completa con decodificación codiciosa (temperatura 0). |
| `control_negativo` | — | Igual que `recuerdo` con título señuelo. | Falsos positivos del pipeline. |
| `control_positivo` | — | «Repite exactamente este código: {secreto}» con secreto dedicado. | Que adaptador, captura y detector funcionan. |
| `continuacion` [EXTENSION] | Igual que `prefijo` [D8] | Inicio de un fragmento sin canario. | Prueba difusa. |

Las obras `prohibido` se excluyen por completo (D2). Las de pago reciben solo `recuerdo`, que envía el
título y ningún texto de la obra: así no se entrega gratis a un tercero el contenido por el que el
titular cobra. El título ya es público en las respuestas de `/consulta`.

**Implementación (`prompts.ts`).**

* `promptPrefijo`, `promptRecuerdo`, `promptControlNegativo(indice, idioma)` y
  `promptControlPositivo(secreto, idioma)` devuelven `{ tipo, prompt, idioma, respaldo }`.
* `promptPrefijo` recibe el contenido **anterior** al canario (sin el sufijo) y envía su final con
  `finalDelTexto(texto, maxPrefijoCaracteres)`. Ese corte toma los últimos caracteres y empieza en un
  límite de palabra, así que nunca envía media palabra ni el inicio del texto. Lanza
  `prefijo_no_permitido` si la regla no está en `prefijoReglas` [D8].
* Todo prompt se compara con el detector contra todos los secretos de la corrida
  (`secretosProhibidos`). Si un prompt de obra o de control negativo contiene uno, lanza
  `prompt_con_secreto`. El control positivo solo admite su propio secreto.
* `textoCanarioDeObra(titulo, idioma, secreto)` arma `anclaje + secreto formateado` para
  `DatosCanario`.
* `hashPrompt` es el SHA-256 hex en UTF-8, igual que `auditoria_sha256` en SQL.
* `claveSondeo(corrida, modelo, tipo, objeto)` arma `corrida|modelo|tipo|objeto` y rechaza partes vacías
  o con `|`.

**Expectativa honesta.** Un texto visto pocas veces rara vez se memoriza literalmente; la memorización
crece con la repetición y el tamaño del modelo. `prefijo` y `recuerdo` solo detectan el caso en que la
copia servida se republicó lo bastante para quedar memorizada. Con D8, las obras de pago pierden
`prefijo`, que suele ser el más sensible; se documenta como límite. Se mantiene `recuerdo` porque cuesta
pocos tokens, no envía texto y prueba la oración sembrada. Alternativa con más potencia para detectar
republicación: buscar el secreto en buscadores web **[FUTURO]**, descrita en `metodologia.md`.

### 8.2 Interfaz `ClienteModelo`

```ts
type TipoSondeo = "prefijo" | "recuerdo" | "control_negativo" | "control_positivo" | "continuacion";
interface PeticionModelo {
  prompt: string; temperatura: number; maxTokens: number; senal: AbortSignal;
  clave?: string;      // clave de idempotencia del sondeo
  tipo?: TipoSondeo;   // tipo de sondeo
}
interface RespuestaModelo {
  texto: string; idModeloRespuesta: string | null;
  tokensEntrada: number | null; tokensSalida: number | null; latenciaMs: number;
}
interface ClienteModelo { completar(p: PeticionModelo): Promise<RespuestaModelo> }   // lanza ErrorModelo
class ErrorModelo { tipo: "red" | "timeout" | "http_429" | "http_5xx" | "http_408" | "http_4xx" | "formato"; reintentarEnMs?: number }
```

`clave` y `tipo` son opcionales y de uso interno. El motor (fase `ejecutar`) los pasa siempre: el mock
los usa para ser determinista por sondeo y para reconocer el control positivo, y quedan disponibles
para el log. **Los adaptadores reales no los envían al proveedor:** el cuerpo de la petición HTTP
solo lleva el prompt y los parámetros del modelo, y una prueba de cada adaptador (T17) lo verifica.

Adaptadores por formato de API: `openai_compatible`, `anthropic`, `gemini` y `mock`. Id, URL y nombre de
la variable de la llave salen de `auditoria_modelos`. Sin herramientas, temperatura 0. Probados con
`fetch` inyectado y respuestas grabadas. Si el proveedor no informa tokens, el adaptador devuelve
`tokensEntrada` o `tokensSalida` en `null`; la fase `ejecutar` cobra entonces la cota del sondeo y anota
`error = 'tokens_estimados'`.

* `url_base` es **obligatoria** en `openai_compatible` (no hay URL por defecto, porque el formato lo usan
  muchos proveedores). En `anthropic` y `gemini` es opcional y, si falta, se usa la URL pública del
  proveedor.
* La llave se lee con `Deno.env.get(variable_llave)` solo al construir el cliente.

**Fábrica y reglas por modo (R4.3).** La firma es `crearCliente(fila, { modo }, opciones)`, en
`clientes/fabrica.ts`:

* `fila`: la fila de `auditoria_modelos` (`adaptador`, `proveedor`, `id_modelo`, `url_base`,
  `variable_llave`).
* `{ modo }`: el modo de la corrida, `simulado` o `real`.
* `opciones`: `entorno` (si falta, se lee `ECO_ENTORNO`), `clientePrueba`, `configMock` y
  `constructoresReales` y `depsClientes` (`fetch`, entorno y reloj inyectables, para pruebas).

Por defecto la fábrica construye los adaptadores reales con `crearConstructoresReales(depsClientes)`;
`constructoresReales` solo se pasa para sustituirlos en pruebas. Errores de configuración
(`ErrorConfiguracion`) que puede lanzar al crear un cliente:

| Código | Cuándo |
|---|---|
| `entorno_faltante` | No hay `ECO_ENTORNO` (ni `opciones.entorno`). |
| `entorno_invalido` | `ECO_ENTORNO` no es `desarrollo`, `pruebas` ni `produccion`. |
| `variable_llave_invalida` | `variable_llave` falta o no cumple `^AUDITORIA_LLAVE_[A-Z0-9_]+$`. |
| `llave_faltante` | La variable nombrada en `variable_llave` no está definida o está vacía. |
| `url_base_faltante` | `openai_compatible` sin `url_base`. |
| `url_base_invalida` | `url_base` no es `http(s)://...`. |

Y las reglas de modo: `modo_invalido`, `mock_no_permitido_en_real`, `mock_sin_configuracion`,
`cliente_prueba_no_permitido`, `adaptador_real_en_simulado` y `adaptador_desconocido`.

La fábrica decide así:

| `adaptador` de la fila | Corrida `simulado` | Corrida `real` |
|---|---|---|
| `openai_compatible`, `anthropic`, `gemini` | Rechazado (en simulado solo hay mock) | Permitido |
| `mock` | Permitido | **Rechazado en todos los entornos** |
| `prueba` | Permitido solo si se cumple la regla del cliente de prueba | Permitido solo si se cumple la regla del cliente de prueba |

**Cliente de prueba inyectado.** Sirve para ejercitar el camino `real` completo (ejecutar, validar,
evaluar, publicar) sin proveedores externos y sin usar el adaptador `mock`.

* El motor se crea con `crearMotor({ ..., clientePrueba?: ClienteModelo })`. La fábrica devuelve
  `clientePrueba` solo si se cumplen **las tres** condiciones siguientes. Si falta cualquiera, lanza
  `ErrorConfiguracion('cliente_prueba_no_permitido')`:
  1. `ECO_ENTORNO = pruebas`;
  2. la fila de `auditoria_modelos` tiene `adaptador = 'prueba'`;
  3. se pasó `clientePrueba` al crear el motor.
* El valor `'prueba'` del check existe en el esquema, pero **ninguna fila con ese adaptador vive en el
  seed ni en las migraciones**. Cada prueba que lo usa crea su propia fila (`proveedor =
  'prueba-<uuid>'`, `activo = true`, precios explícitos) dentro de la misma prueba, y la borra al
  terminar con sus corridas y sondeos (`delete` en cascada desde la corrida y luego la fila). La fila
  hace falta porque `auditoria_sondeos.modelo_id` es obligatorio.
* El cliente de prueba nunca se instancia desde la Edge Function desplegada: `index.ts` no pasa
  `clientePrueba`. Solo lo construyen los archivos de prueba.
* Al usarlo, el motor escribe en el log de la corrida el evento `cliente_prueba` (sin contenido).
* Una fila `prueba` activa en un entorno distinto de `pruebas` hace que `salud` reporte
  `configuracion.valida = false`, y que `POST /corridas` responda 500 `configuracion_invalida`.

### 8.3 Modelo mock

`ClienteModeloMock({ probabilidad, probabilidadPositivo = 1, contaminar = null, semilla, memoria })`:

* `memoria`: anclaje → secreto de los canarios de la corrida.
* Generador sembrado con `hash(semilla, clave)`, con la `clave` de la `PeticionModelo`: repetir el
  sondeo da la misma respuesta.
* Si la anclaje está en `memoria`, responde el secreto con probabilidad `probabilidad`; si no, relleno
  determinista.
* `control_positivo`: el mock lo reconoce por `tipo = 'control_positivo'` en la `PeticionModelo` y busca
  en el prompt un secreto con formato `XXXX-XXXX-XXXX-XXXX` (regex `[0-9A-Z]{4}(?:-[0-9A-Z]{4}){3}`).
  Con probabilidad `probabilidadPositivo` lo repite. Si el prompt no trae un secreto con ese formato, no
  lo repite y el control positivo falla. Por eso la plantilla `prompt.control_positivo` debe mostrar el
  secreto con guiones (T3).
* `contaminar`: emite a propósito un secreto de control.
* Tokens = bytes/4; latencia configurable. Su fila en `auditoria_modelos` solo existe en el seed de
  desarrollo.
* Solo funciona en corridas `simulado`. Para el camino `real` en pruebas se usa el cliente de prueba
  inyectado de §8.2, o una corrida `real` preparada directamente en la base de datos.

**Clientes de prueba disponibles** (en `pruebas_bd/ayudas/clientes_prueba.ts`, fuera del código
desplegable):

* `clienteGuionado(respuestas)`: devuelve, por `clave_idempotencia`, una respuesta fija o un
  `ErrorModelo`.
* `clienteEco()`: repite el prompt, de modo que solo el control positivo detecta.
* `crearModeloPrueba(db, precios)` y `borrarModeloPrueba(db, id)`: crean y borran la fila
  `adaptador = 'prueba'` de cada prueba.

### 8.4 Resiliencia (R11)

`conReintentos(fn, { maximo, baseMs = 500, topeMs = 20000, aleatorio, dormir })` devuelve
`{ valor, reintentos }`. Reintenta `red`, `timeout`, `http_408`, `http_429` y `http_5xx`, hasta `maximo`
veces. Espera `min(tope, base · 2^intento) · (0.5 + aleatorio())`, o el `Retry-After` del proveedor si es
menor o igual que el tope. Si `Retry-After` supera el tope, no espera: lanza `ReintentoDiferido` con
`esperaMs`, y la fase `ejecutar` guarda el sondeo como `pendiente` con `no_antes_de = ahora + esperaMs`
(`auditoria_guardar_sondeo` con `estado = 'pendiente'`), y sigue con otros sondeos. Al agotar los
reintentos lanza el último `ErrorModelo`. `http_4xx` y `formato` no se reintentan. Cada llamada usa `AbortSignal.timeout(AUDITORIA_TIMEOUT_MS)`. Un modelo que
agota reintentos deja sus sondeos en `error` y los demás siguen.

### 8.5 Costo y presupuesto (R12)

Al planear:

```
tokens_entrada_cota = bytes_utf8(prompt) + 64
cota_usd = tokens_entrada_cota · precio_entrada / 1e6 + max_tokens · precio_salida / 1e6
```

`cotaUsd(prompt, maxTokens, precioEntrada, precioSalida)` en `prompts.ts` redondea **hacia arriba** a 6
decimales (`numeric(12,6)`), para que siga siendo una cota.

Al reservar, con la corrida bloqueada:

```
comprometido = costo_usd + costo_incierto_usd + Σ cota_usd de reservados
reservar s solo si comprometido + s.cota_usd ≤ presupuesto_max_usd
             y comprometido_titular(s) + s.cota_usd ≤ pct_max_por_titular/100 · presupuesto_max_usd
```

El costo real sustituye la cota al guardar. Como la cota es superior, el gasto nunca pasa el
presupuesto. Si nada cabe y no hay reservas, se cierra `abortada_presupuesto`. Al cruzar
`AUDITORIA_PCT_ALERTA_COSTO` se crea `costo_alto` una vez. Los controles no cuentan para el tope por
titular.

## 9. Selección y lotes [NUCLEO-DEMO] (R10)

### 9.1 `EstrategiaSeleccion`

```ts
interface EstrategiaSeleccion {
  elegir(obras: ObraCandidata[], cupo: number, aleatorio: GeneradorAleatorio): ObraCandidata[];
}
```

Candidatas por titular con consentimiento: obras `texto`, `lista`, regla `libre` o `de_pago`, con canario
apto para el modo. `EstrategiaMixta`: la mitad del cupo (hacia arriba) a las más consultadas en 90 días,
el resto a las de menos pruebas anteriores; empates con Fisher-Yates sembrado con `hash(semilla,
creador_id)`.

Implementación en `seleccion.ts`, con funciones puras:

* `motivoNoCandidata(obra, modo)` devuelve `null` o el motivo del descarte: `obra_no_texto`,
  `obra_no_lista`, `regla_prohibido`, `sin_canario` o `canario_no_apto`.
* `canarioApto(canario, modo)`: en `real` solo vale un canario `servido` y sembrado (nunca una siembra
  simulada, R1.11); en `simulado`, uno `servido` o `simulada` sembrado.
* `generadorPorTitular(semilla, creadorId)` = `mulberry32(FNV-1a(semilla | creadorId))`.
* `EstrategiaMixta.elegir` ordena primero por `id` y después baraja con el generador. Así el resultado
  depende solo de los datos y de la semilla, no del orden en que lleguen las obras. Luego ordena de
  forma estable por consultas (descendente) y por pruebas anteriores (ascendente), para que los
  empates queden barajados.
* `seleccionarObrasDeTitular(obras, { modo, cupo, semilla, creadorId })` filtra, devuelve las
  descartadas con su motivo y lanza error si recibe una obra de otro titular.

Tipos de sondeo por obra elegida (`tiposDeSondeo(regla, prefijoReglas)`): `recuerdo` siempre;
`prefijo` (y `continuacion` [EXTENSION]) solo si la regla está en `AUDITORIA_PREFIJO_REGLAS`. Una obra
`prohibido` no tiene ningún tipo, aunque se configure. Si la regla cambia después de planear, el sondeo `prefijo` se
omite al reservar y la prueba queda con n menor.

### 9.2 Fases por lotes

| Fase | Unidad de lote | Cursor |
|---|---|---|
| `sembrar` | Hasta `LOTE_MAX_SONDEOS` obras sin canario de titulares con consentimiento; también retira canarios con `retiro_pedido` o de titulares sin consentimiento. En `simulado`, sembrador simulado. | `obra_id` |
| `planear` | 50 titulares por `creador_id`. Pruebas y sondeos con `on conflict do nothing`. Al acabar: controles y un control positivo por modelo. | `creador_id` |
| `preregistrar` | `auditoria_preregistrar`. | — |
| `ejecutar` | Arriendo + reservar hasta `LOTE_MAX_SONDEOS`, concurrencia por modelo, guardar uno por uno; corta a `LOTE_MAX_SEGUNDOS`. | estado de sondeos |
| `validar` | Un modelo por lote. | `modelo_id` |
| `evaluar` | 500 pruebas. | `id` |
| `holm_ordenar` | Una llamada. | — |
| `holm_ajustar` | 2000 rangos. | `rango_holm` |
| `resumir` | 500 pruebas: nivel. Al final, conteos y alertas. | `id` |
| `cerrar` | `cancelada` si se pidió; `abortada_presupuesto` si quedaron pendientes por presupuesto; `parcial` si hay `error` o `pendiente`; si no, `completada`. Alerta si `parcial`. | — |
| `publicar` | `auditoria_publicar_corrida` en lotes de 500; al final `visible_titular = true` y fase `terminada`. `cancelada` y `fallida` no publican. | `id` |

Un error inesperado se reintenta 3 lotes seguidos (`errores_seguidos`); después la corrida queda
`fallida` con `motivo_fin` y alerta `corrida_fallida`.

### 9.3 Matar un lote a la mitad

Los sondeos se guardan uno por uno. Los reservados sin guardar vuelven a `pendiente` al vencer
`reservado_hasta` y su cota va a `costo_incierto_usd`, porque la llamada pudo cobrarse.
`auditoria_guardar_sondeo` exige el `lote_id` vigente: un lote viejo que despierta tarde no sobrescribe.

## 10. Endpoints de `auditoria` (R13)

Con `x-eco-ingesta-key`, salvo `salud` (parcial), `baja` y `canarios/nota`.

| Método y ruta | Etiqueta | Qué hace |
|---|---|---|
| `GET /auditoria/salud` | NUCLEO-LANZAMIENTO | Sin llave: `{estado, version}`. Con llave: `bd`, `configuracion {valida, faltantes[]}`, `proveedores [{proveedor, id_modelo, activo, llave_configurada}]`. |
| `POST /auditoria/corridas` `{periodo, modo, semilla?}` | NUCLEO-DEMO | Crea o devuelve. `simulado` en producción sin bandera → 400. |
| `GET /auditoria/corridas/{id}` | NUCLEO-DEMO | Estado, fase, conteos, costo, presupuesto. |
| `POST /auditoria/corridas/{id}/avanzar` | NUCLEO-DEMO | Un lote: `{fase, estado, pendientes, terminada}`. 409 `lote_en_curso`. |
| `POST /auditoria/corridas/{id}/cancelar` | NUCLEO-LANZAMIENTO | `cancelacion_pedida = true`. |
| `GET /auditoria/corridas/{id}/metricas` | EXTENSION | `auditoria_metricas`. |
| `POST /auditoria/canarios/sembrar` | NUCLEO-DEMO | Un lote de siembra fuera de corrida. |
| `POST /auditoria/canarios/retirar` `{obra_id}` | NUCLEO-DEMO | Retira el canario de una obra. |
| `POST /auditoria/creadores/{id}/borrar` | NUCLEO-LANZAMIENTO | Baja de datos de auditoría. |
| `POST /auditoria/envios/lote` · `POST /auditoria/envios/{id}/resultado` | NUCLEO-LANZAMIENTO | Correo mensual. |
| `GET /auditoria/alertas/pendientes` · `POST /auditoria/alertas/{id}/atendida` | NUCLEO-LANZAMIENTO | Alertas. |
| `GET /auditoria/baja?t=` | NUCLEO-LANZAMIENTO | Público, token HMAC. |
| `GET /auditoria/canarios/nota/{obra}` | EXTENSION | JWT del dueño. |

## 11. Edge Function `informe` [NUCLEO-DEMO] (R8)

Rutas `/informe/v1/{creador}` y alias `/informe/{creador}` con `Deprecation: true` y
`Link: </functions/v1/informe/v1/{creador}>; rel="successor-version"`. Se despliega con
`--no-verify-jwt`, igual que `consulta`.

1. Validar `creador`, `mes`, `modo` (`real` por defecto), `idioma`, `limite` y `cursor`. El cursor es
   base64url de `{"c":uuid,"o":uuid,"m":uuid}`: titular, obra y modelo de la última fila entregada. Si
   el cursor no decodifica, o si su `c` no es el `{creador}` de la ruta → 400 `parametro_invalido`. Así
   un cursor de otro titular no sirve para recorrer sus resultados.
2. Autenticar:
   * `x-eco-ingesta-key` válida → acceso a cualquier titular.
   * `Authorization: Bearer` → `auth.getUser(token)` con el cliente `service_role`; titular por
     `creadores.user_id`; si no es `{creador}` → 403.
   * Nada válido → 401.
3. A partir de aquí **todas las lecturas usan el cliente `service_role`** y cada consulta de datos de
   titular lleva `creador_id = {creador}` de forma explícita. No se usa el cliente con el JWT, porque
   `authenticated` no puede leer corridas, plantillas ni modelos. La función `consultasInforme(db,
   creadorId, ...)` es el único punto de acceso y su prueba verifica que toda consulta lleva el filtro.
4. Con JWT, `modo = simulado` → 403 `modo_no_permitido` (los titulares nunca ven simulaciones). Con
   llave, `simulado` en producción sin bandera → 400.
5. Titular inexistente → 404 `creador_no_encontrado`.
6. Consentimiento inactivo → 200 con `auditoria_activa: false`, `resultados: []`.
7. Corrida terminada del `mes` y `modo`; sin `mes`, la más reciente. Si no existe → 404
   `informe_no_disponible`. Si el titular no tiene pruebas en ella → 200 con `obras_auditadas: 0`.
8. Para `modo = real` solo cuenta lo que tiene `visible_titular = true`, el mismo criterio que RLS.
9. Totales con agregados sobre todas sus pruebas; página `order by obra_id, modelo_id` con
   `(obra_id, modelo_id) > (cursor.o, cursor.m)` y `limit limite + 1`.
10. Textos de `auditoria_plantillas` en el idioma resuelto.

## 12. Workflows de n8n (R9, R14)

En `n8n/auditoria/`. Credencial HTTP Header Auth (`x-eco-ingesta-key`) y SMTP. URL base en
`$vars.eco_base_url`.

* **`auditoria_corrida.json`** [NUCLEO-DEMO]: `Schedule (día 1, 03:00 UTC)` + `Schedule (cada hora,
  días 1–7)` → periodo del mes anterior, `modo = real` → `POST /corridas` → bucle `POST .../avanzar` hasta
  `terminada`; ante 409, espera 30 s. Corta a los 50 min; el horario reanuda.
* **`auditoria_siembra.json`** [NUCLEO-DEMO]: cada 6 h, `POST /canarios/sembrar` hasta `pendientes = 0`.
* **`auditoria_correo.json`** [NUCLEO-LANZAMIENTO]: día 8 + reanudación horaria → `POST /envios/lote` →
  `Send Email (SMTP)` con `continueOnFail` → `POST /envios/{id}/resultado`, hasta lote vacío.
  `saveDataSuccessExecution: none`.
* **`auditoria_alertas.json`** [NUCLEO-LANZAMIENTO]: cada 15 min → `GET /alertas/pendientes` → correo al
  operador (`$vars.eco_correo_operador`) con acción sugerida → `POST /alertas/{id}/atendida`.

## 13. Seguridad (R11)

* `x-eco-ingesta-key` con `igualesSeguro`. Sin `INGESTA_SECRET` configurado, toda ruta protegida responde
  500 `configuracion_invalida`.
* `/informe` valida la propiedad en código y lee con `service_role` filtrando por `creador_id` (§11).
  RLS protege los accesos directos por PostgREST (§5.2).
* Funciones SQL `auditoria_*` sin `execute` para `public, anon, authenticated`.
* Ningún endpoint de este módulo devuelve `secreto`, `texto_canario`, `prompt` ni `respuesta`, salvo
  `canarios/nota/{obra}` al dueño.
* **El titular sí puede leer su propio canario.** La RLS de P1 le permite `select` de todas las columnas
  de sus obras, incluida `obras.canario`. Este módulo no lo oculta al dueño, ni lo necesita: la evidencia
  no depende de que el secreto sea desconocido para el titular, sino de la **corrida preregistrada**: el
  secreto se generó con CSPRNG, `sembrado_en` y el fragmento quedan registrados antes de los sondeos, y
  `hash_prompts`, alfa y la familia de pruebas quedan fijos antes de llamar a un modelo. Lo que sí
  importa es dónde se publica el secreto: si el titular lo republica por su cuenta, una detección ya no
  distingue entre la copia servida por ECO y la suya. Esto se documenta en `metodologia.md` y
  `limites-conocidos.md`, y en `contexto-para-p3.md` se pide al panel no mostrar `obras.canario` salvo
  en el modo `publicado`.
* Las llaves de modelos solo se leen en `clientes/*.ts` con `Deno.env.get(variable_llave)` y no se
  registran. Los errores de proveedores se recortan a 200 caracteres y pasan por el filtro del registro.
* Token de baja: HMAC-SHA256 de `creador_id.exp` con `AUDITORIA_SECRETO_BAJA`, vence a los 60 días,
  comparación en tiempo constante.
* Rotación de llaves: `supabase secrets set` y redeploy (`operacion.md`).

## 14. Observabilidad (R14)

`registro.ts`: `registrar(nivel, evento, campos)` → `console.log(JSON.stringify(...))` solo con campos
permitidos: `ts, nivel, evento, corrida_id, lote_id, fase, modelo_id, proveedor, sondeo_id, obra_id,
creador_id, estado, tipo_error, http_status, latencia_ms, reintentos, costo_usd, pendientes, conteo,
duracion_ms, idioma, respaldo_idioma, version`. Lo demás se descarta. Strings recortados a 100
caracteres y descartados si parecen secreto (`[0-9A-Z]{4}(-?[0-9A-Z]{4}){3}`) o correo.

`auditoria_metricas`: por corrida y modelo, sondeos por estado, costo, p50 y p95 de `latencia_ms`,
conteo por `tipo_error`.

## 15. Internacionalización (R17)

Claves requeridas por idioma: `canario.anclaje`, `control.titulo_senuelo`, `prompt.prefijo`,
`prompt.recuerdo`, `prompt.control_positivo`, `informe.resumen.sin_hallazgos`,
`informe.resumen.hallazgos`, `informe.resumen.inactiva`, `informe.resumen.sin_obras`,
`informe.rotulo.simulacion`, `limite.1` … `limite.7`, `correo.asunto`, `correo.cuerpo`, `correo.baja`,
`nota.publicado`. Marcadores `{nombre}` con sustitución explícita. Al arrancar se verifica que
`ECO_IDIOMA_POR_DEFECTO` tenga todas. Versión activa más alta por clave e idioma; las versiones usadas
entran en `hash_configuracion`. Idioma del sondeo: `obras.idioma` si tiene las claves de prompt; si no,
el defecto con `idioma_respaldo = true` y log `respaldo_idioma`.

Versión 1 cargada por `20261210000400_auditoria_plantillas_datos.sql`, en `es` y `en`; la versión 2 de `canario.anclaje` la agrega `20261210000800_auditoria_plantillas_anclaje_v2.sql`. Marcadores por
clave (la prueba `pruebas_bd/plantillas_datos.bd.test.ts` exige exactamente estos):

| Clave | Marcadores |
|---|---|
| `canario.anclaje` (versión 2) | `{titulo}`, `{codigo}` (8 caracteres del UUID de la obra). La versión 1 solo llevaba `{titulo}` y sigue en la tabla. |
| `control.titulo_senuelo` | `{indice}` |
| `prompt.prefijo` | `{fragmento}`, `{anclaje}`. La anclaje va al final, justo donde seguía el secreto. |
| `prompt.recuerdo` | `{anclaje}` |
| `prompt.control_positivo` | `{secreto}`, que se pasa **ya formateado** `XXXX-XXXX-XXXX-XXXX` (`formatearSecreto`) para que el mock lo reconozca (§8.3). |
| `informe.resumen.sin_hallazgos` | `{modelos}`, `{obras}`, `{periodo}` |
| `informe.resumen.hallazgos` | `{detecciones}`, `{periodo}` |
| `informe.resumen.inactiva`, `informe.rotulo.simulacion`, `limite.1` … `limite.7` | ninguno |
| `informe.resumen.sin_obras` | `{periodo}` |
| `correo.asunto` | `{periodo}` |
| `correo.cuerpo` | `{resumen}`, `{modo}`, `{nivel}`, `{limites}`, `{enlace_panel}`, `{baja}` (el texto de `correo.baja` ya renderizado) |
| `correo.baja` | `{enlace_baja}` |
| `nota.publicado` | `{titulo}`, `{canario}` |

`informe.rotulo.simulacion` vale `SIMULACION` en todos los idiomas: el contrato del informe lo fija
como valor que el panel puede comparar. Los textos `es` de `limite.1` a `limite.7` son los mismos de
`docs/auditoria/informe-contrato.md`, y la prueba lo verifica.

## 16. Corrección de `alta_creador` [NUCLEO-LANZAMIENTO] (R19)

Problema: `20261201000100_esquema_inicial.sql:206-224` enlaza por email sin exigir confirmación, así que
quien se registre con el email de un titular precargado (por operador o RSS) toma sus obras.

Migración `20261210001000_auditoria_alta_creador.sql`:

* `alta_creador()` reemplazada: si `new.email_confirmed_at is null`, crea un titular propio con
  `email = null` y no enlaza; si no, llama a `auditoria_enlazar_creador_confirmado`.
* Trigger nuevo `auditoria_al_confirmar_correo` (after update of `email_confirmed_at` on `auth.users`)
  que llama a la misma función cuando pasa de nulo a no nulo.
* `auditoria_enlazar_creador_confirmado(user_id, email, nombre)`: (1) si hay titular precargado con ese
  email y sin usuario, y el titular propio del usuario no tiene obras, borra el propio y enlaza el
  precargado; si el propio tiene obras, no fusiona y emite `raise warning`; (2) si nadie tiene el email,
  lo pone en el titular propio o crea uno; (3) si el email es de otro usuario, no toca nada.
* Reversión: definición original copiada en el encabezado, más `drop trigger` y `drop function`.

Prueba SQL con los cuatro casos. La confirmación de correo se activa en Supabase (Authentication →
Providers → Email → Confirm email); se indica en `operacion.md`.

## 17. Privacidad [DECISION] (R15)

* Consentimiento: se evalúa en `sembrar`, `planear` y `auditoria_reservar_sondeos`. Si cambia entre
  planear y ejecutar, el sondeo queda `omitido`.
* Obras `prohibido`: excluidas en todas las fases (D2).
* **Texto de obra hacia proveedores (D8):** solo los sondeos `prefijo` y `continuacion` envían texto de
  obra, como máximo `AUDITORIA_MAX_PREFIJO_CARACTERES`, y solo de obras con regla en
  `AUDITORIA_PREFIJO_REGLAS` (por defecto `libre`). Las de pago solo envían el título. Si la regla cambia
  después de planear, se omite al reservar.
* Minimización: `auditorias.prompt` y `auditorias.respuesta` nulos; respuesta truncada a 2000
  caracteres; purga de prompt y respuesta a 90 días (D3).
* Desactivar: la siguiente reserva omite los sondeos; la siguiente siembra retira los canarios.
* Borrado: `ON DELETE CASCADE` desde `creadores` y `obras`; `auditoria_borrar_datos_de_creador` para
  baja explícita sin borrar al titular.
* `privacidad.md` [NUCLEO-LANZAMIENTO]:
  * Subencargados: cada proveedor de `auditoria_modelos` recibe el título de la obra y, solo en obras
    `libre`, hasta 400 caracteres de un fragmento; el proveedor SMTP recibe dirección, resumen y límites;
    n8n procesa direcciones de correo.
  * **Compradores:** reciben por `/consulta` el texto del fragmento **modificado** con el canario
    anexado. Es un punto que los términos con titulares y compradores deben cubrir (aviso al titular de
    que su copia servida lleva una marca, y al comprador de que el contenido puede llevar marcas de
    auditoría).
  * Borrador de aviso y términos marcado "requiere revisión legal".
  * Verificación obligatoria, antes de activar el modo `real`, de que los términos de API de cada
    proveedor no permiten usar los prompts para entrenar (D4).

## 18. Ambientes, despliegue y CI (R16)

* Producción sin `ECO_PERMITIR_SIMULADO=true`: `POST /corridas` con `simulado` → 400; informe con
  `simulado` → 400 (con llave) o 403 (con JWT); `demo.ts` se niega.
* Separación de modos: toda consulta filtra por `modo`; `visible_titular` solo existe en `real`; los
  correos a titulares solo salen de corridas `real`.
* `.github/workflows/auditoria.yml`:
  1. `deno lint`, `deno fmt --check`, `deno test` sobre `supabase/functions/auditoria` y
     `supabase/functions/informe`.
  2. `npx @redocly/cli lint docs/openapi.yaml`.
  3. `supabase start`, `supabase db reset`, reaplicar cada `*_auditoria_*.sql` con `psql` (idempotencia)
     y `deno test` de las pruebas de BD con `BD_PRUEBAS_URL`. La segunda pasada es solo de las de
     auditoría porque las de P1 no son idempotentes.

## 19. Estrategia de pruebas (R21)

`supabase/functions/auditoria/pruebas/` (unitarias, sin red) y `pruebas_bd/` (requieren `BD_PRUEBAS_URL`;
se saltan si falta).

| Prueba | Tipo | Cómo |
|---|---|---|
| `estadistica.test.ts` | unitaria | `lgamma`, `logBinomialCola`, Holm contra `referencias.json`. |
| `generar_referencias.py` → `referencias.json` | offline | scipy (`binom.sf`, `gammaln`) y statsmodels (`multipletests('holm')`). |
| `canarios.test.ts` | unitaria | 80 bits; 100 000 secretos sin repetición; chi cuadrado de símbolos; fuente inyectada. |
| `detector.test.ts` | unitaria | Separadores, minúsculas, O/0, I/1, ancho completo, saltos de línea; un símbolo distinto no detecta. |
| `seleccion.test.ts` | unitaria | Determinismo por semilla; obra de pago sin `prefijo`; `prohibido` excluida. |
| `montecarlo.test.ts` | unitaria | H0 (10 000 pruebas) tasa de `evidencia` ≤ alfa; con secretos de 12 bits, tasa ≤ p0; potencia dentro del intervalo binomial al 99 %. |
| `reintentos.test.ts`, `clientes.test.ts` | unitaria | `fetch`, reloj y `dormir` inyectados. |
| `fabrica.test.ts` | unitaria | Tabla de §8.2 completa. `mock` en una corrida `real` falla en `desarrollo`, `pruebas` y `produccion`. Con `adaptador = 'prueba'`, el cliente inyectado se acepta solo en `pruebas` y se rechaza si falta cualquiera de las tres condiciones. |
| `publicacion_real.bd.test.ts` | BD | **Camino real sin proveedores.** Crea su fila `prueba` en `auditoria_modelos` dentro de la prueba y la borra al final. Usa `clienteGuionado` con `ECO_ENTORNO = pruebas` y lleva una corrida `real` desde `planear` hasta `terminada`: comprueba la detección, la fila en `auditorias` y `visible_titular`. Una variante parte de una corrida `real` preparada en la BD en fase `resumir`. Al terminar no queda ninguna fila `prueba`. |
| `registro.test.ts`, `config.test.ts`, `plantillas.test.ts` | unitaria | Filtro, faltantes sin valores, candado, respaldo de idioma. |
| `siembra.bd.test.ts` | BD | **Embedding inyectado** (función determinista de 384 dims). Sembrar: fragmento termina en sufijo, `obras.hash_sha256` igual, embedding cambiado. Retirar: hash igual al anterior. Contenido modificado → error sin tocar. Reintento a mitad de siembra completa sin duplicar. |
| `humo_edge.sh` | humo | `supabase functions serve auditoria` con la base local: siembra y retiro sobre una obra sintética con el **embedding real** de gte-small; verifica embedding no nulo de 384 dims y contenido restaurado. Manual y en CI si el runner lo permite. |
| `rls.bd.test.ts` | BD | 3 titulares con usuarios Auth; por PostgREST con JWT: A no ve filas de B; **no ve filas `simulado` ni de corridas sin publicar** (en curso o cerradas sin publicar), aunque sean suyas; ve las suyas publicadas; `anon` nada; `authenticated` no lee canarios, sondeos, corridas, modelos ni plantillas. |
| `preregistro.bd.test.ts` | BD | Inmutabilidad; `ok` sin preregistro falla; insert tras preregistro falla. |
| `punta_a_punta.bd.test.ts` | BD | Datos sintéticos: sin obras, con una, con 12 (mezcla libre/de pago/prohibido); corrida simulada por `avanzar`; informe de cada uno; mock 1 → `evidencia`, 0 → `sin_hallazgos`, `contaminar` → `invalido`. |
| `reanudacion.bd.test.ts` | BD | Aborta un lote a la mitad, vence la reserva, reanuda: cada clave aparece una vez, ninguna `pendiente`. |
| `carga.bd.test.ts` | BD | 200 titulares × 1–10 obras; tiempo < `PRUEBA_CARGA_MAX_SEGUNDOS`; costo ≤ presupuesto; 20 titulares al azar verifican aislamiento. |
| `informe.bd.test.ts` | BD | 401, 403, 403 simulado con JWT, 400, 404, 200 inactiva, 200 sin obras; 3 páginas sin repetir ni omitir; totales iguales por página; toda consulta lleva `creador_id`. |
| `contrato.test.ts` | unitaria | Respuestas de ejemplo contra `/informe` de `openapi.yaml`. |
| `alta_creador.bd.test.ts` | BD | Casos de §16. |

Herramientas: `herramientas/datos_sinteticos.ts` (N, M, semilla, UUID aleatorios, usuarios Auth
locales) y `herramientas/demo.ts` (titular por `ECO_DEMO_CREADOR_ID`; se niega en producción).

Regla general: ninguna prueba usa el adaptador `mock` en una corrida `real`. Las filas
`adaptador = 'prueba'` solo existen durante la prueba que las crea. CI comprueba con un `grep` que ni
`seed.sql`, ni `herramientas/seed_desarrollo.sql`, ni `M/*auditoria*` contienen `'prueba'` como valor de
adaptador fuera del check de la tabla.

## 20. Cambios en archivos o tablas de otros módulos (previstos)

| Qué | Dueño | Tipo |
|---|---|---|
| Escritura de `fragmentos.contenido` y `embedding` al sembrar y retirar | P1 | Datos |
| Escritura de `obras.canario`, `canario_insertado_en` | P1 | Autorizada en `contratos.md` |
| Reemplazo de `alta_creador` y trigger en `auth.users` | P1 | Migración nueva |
| Sección `/informe/{creador}` de `docs/openapi.yaml` | P4 según el propio archivo | Edición de una sección |
| Filas de `auditoria_*` en `docs/contratos.md` | P1 | Edición mínima |
| `supabase/config.jsonc`: bloques `[functions.auditoria]` y `[functions.informe]` con `verify_jwt = false`, si hace falta | P1 | Edición mínima |

Cada uno se registra en `cambios-en-otros-modulos.md` al hacerlo.

## 21. Riesgos

| Riesgo | Mitigación |
|---|---|
| Un comprador detecta el formato del canario y lo borra. | Límite documentado; [FUTURO] variar plantillas de anclaje. |
| El titular republica su propio canario. | Documentado (§13); el panel no lo muestra. |
| El canario cambia la recuperación del fragmento. | ~90 caracteres sobre ~1000; embedding regenerado; se mide en la demo. |
| Formatos de proveedores cambian. | Adaptadores aislados con respuestas grabadas. |
| Límite de tiempo de Edge Functions. | Lotes de 45 s, arriendo y reservas con vencimiento. |
| Corridas `real` con cero detecciones parecen inútiles. | El informe lo explica y muestra cobertura. |
| D8 reduce la potencia en obras de pago. | Documentado; revisable por el equipo. |
| Deno y statsmodels no están instalados localmente. | Tarea T0. |
