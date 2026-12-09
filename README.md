# ECO · el medidor independiente de la IA

ECO es una plataforma donde el creador independiente registra su obra, define sus reglas (libre, de
pago o prohibida) y cobra cuando una IA, agente o app la consulta. Además audita de forma
independiente que esas reglas se respeten.

**Meta del MVP:** una demo funcional de punta a punta con Ana, la creadora del ejemplo:
registrar obra → publicar reglas (semáforo) → consulta de una IA por API → medir y repartir pagos →
auditar. Precios y cifras son supuestos a validar; los pagos son simulados.

> Última actualización: 8 de diciembre de 2026.

---

## Estado del proyecto

| Persona | Módulo | Estado |
|---|---|---|
| **1 · Leslie** | Datos e ingesta | ✅ **Terminado.** Esquema, datos de prueba, `buscar_fragmentos`, `POST /obras`, workflow n8n RSS con el blog de Ana e integración con `/consulta` probada en la nube. |
| 2 · *Seldon* | API de acceso y medidor | ✅ **Terminado.** `POST /consulta` con semáforo, 402, límites de uso y registro en `consultas`. Agente de prueba en n8n. |
| 3 · *Kevin* | Pagos y panel del creador | ⚠️ **Sin avances en el repo.** La carpeta `web/` está vacía y no existe la función de reparto. Es lo único que falta para la demo completa. |
| 4 · *Marco* | Auditoría y canarios | ✅ **Terminado.** Canarios, sondeo de modelos, prueba estadística, `GET /informe`, correo mensual y CI. |

**Lo que ya se puede mostrar hoy (probado el 8 dic en la nube):** Ana publica en su blog → n8n lo
registra en ECO → una app pregunta → ECO pide pago (402) → la app paga → recibe el texto con
*"Con aporte de Ana Morales"*. Ver [Demo rápida](#demo-rápida-con-curl).

**Proyecto compartido en Supabase:** `https://nezmzvsqlqgiecuhmpxn.supabase.co`
(pide a la Persona 1 la invitación a la organización). Las llaves están en
*Project Settings → API Keys*: la **publishable** es para el panel; la **secret** y el
`INGESTA_SECRET` nunca van en el frontend ni en el repo.

---

## Stack

* **Supabase**: Postgres, pgvector (búsqueda de fragmentos), Auth, Storage (originales),
  Edge Functions (API) y pg_cron (tareas periódicas).
* **n8n**: orquestación lenta (RSS, sondeo de modelos, informes mensuales). No se usa para
  `/consulta` por la latencia.
* **Next.js en Vercel**: panel del creador.
* **Kiro** (spec de cada módulo) y **Claude Code** (implementación): herramientas de desarrollo,
  no forman parte del sistema.

---

## Roles y responsabilidades

### Persona 1 · Datos e ingesta (dueña del esquema) — Lesli
- [x] Proyecto Supabase (local y nube), migraciones, tablas, RLS y pgvector
- [x] Bucket privado `originales` en Storage
- [x] Función SQL `buscar_fragmentos(pregunta, n)` para la Persona 2
- [x] Datos de prueba (seed) con Ana, Beto, un comprador y una API key de prueba
- [x] Edge Function `POST /obras`: sube a Storage, fragmenta, calcula hash y sello de tiempo y
      genera embeddings
- [x] `POST /obras/reindexar` para embeddings pendientes (de 10 en 10)
- [x] Contratos: `docs/contratos.md` y `docs/openapi.yaml`
- [x] Repo con carpetas `/supabase`, `/web`, `/n8n`, `/docs`
- [x] Workflow n8n de RSS que llama a `/obras`, probado con el blog de Ana (2 artículos
      registrados; la segunda corrida responde `obra_duplicada`)
- [x] Integración con la Persona 2: un artículo que entró por RSS se consulta con `/consulta`
      (402 → pago → respuesta con atribución)
- [x] "Confirm email" activado en Auth (pedido por P4)
- [x] Corrección del reporte de P3: `/obras` ya no deja obras en «procesando» (embeddings en
      segundo plano, reindexar con pg_cron, reemplazo de registros fallidos, bloqueo de redes
      sociales y video, `rss_url` solo http/https)
- [ ] Opcional: probar `/obras` con un PDF o Word y con una URL

### Persona 2 · API de acceso y medidor
- [x] Edge Function `POST /consulta`: valida API key, aplica el semáforo (libre, de pago,
      prohibido) y responde 402 con precio cuando corresponde
- [x] Límites de uso por minuto y por día (429)
- [x] Registro de cada consulta en `consultas`
- [x] Agente de prueba: `n8n/agente_prueba_consulta.json`, `docs/postman_consulta.json` y
      `pruebas/consulta_curls.txt`

### Persona 3 · Pagos y panel del creador
- [ ] Next.js con Supabase Auth: registro, obras, reglas, consultas e ingresos
- [ ] Función SQL de reparto: cobrado, 15% de comisión y reparto proporcional al uso; corre con
      pg_cron y escribe en `pagos`
- [ ] Stripe en modo prueba (opcional); para el MVP basta un ledger simulado

Ya hay datos reales para trabajar: la tabla `consultas` tiene cobros de prueba, incluido el del
artículo del aguinaldo de Ana. Lo que expone la auditoría para el panel está en
[docs/auditoria/contexto-para-p3.md](docs/auditoria/contexto-para-p3.md).

### Persona 4 · Auditoría y canarios
- [x] Workflows n8n: siembra de canarios, corrida de sondeo, alertas y correo mensual
      (`n8n/auditoria/`)
- [x] Prueba estadística con umbral fijado antes de medir (Holm para comparaciones múltiples)
- [x] `GET /informe/v1/{creador}` y correo mensual desde n8n
- [x] Consentimiento, retiro, borrado de datos y retención
- [x] CI en GitHub Actions (`.github/workflows/auditoria.yml`)

Documentación completa del módulo: [docs/auditoria/README.md](docs/auditoria/README.md).

---

## Cronograma

| Etapa | Qué | Estado |
|---|---|---|
| **Día 1** · arranque | Esquema compartido, contratos OpenAPI, mocks y repo | ✅ Hecho (30 nov) |
| **Semana 1** · cada módulo con mocks | P1: tablas, RLS y `/obras` · P2: `/consulta` con semáforo y 402 · P3: login y vistas · P4: sondeo y prueba estadística | ✅ P1, P2 y P4 · ⚠️ P3 sin avances |
| **Semana 2** · integración | 1 → 2: registrar una obra y consultarla de verdad · 2 → 3: las consultas generan cobros, comisión y reparto visibles en el panel | ✅ 1 → 2 (8 dic) · ⬜ 2 → 3 (depende de P3) |
| **Semana 3** · cierre | P4 integra auditoría e informe · pruebas de punta a punta · ensayo de demo y exposición | ✅ Auditoría lista · ⬜ ensayo de demo |

Fechas exactas: **por definir en equipo**.

---

## Contratos entre módulos

| De | Para | Contrato | Estado |
|---|---|---|---|
| P1 | P2 | Función `buscar_fragmentos(pregunta, n)` y tabla `fragmentos` | ✅ En uso por `/consulta` |
| P2 | P3 | Tabla `consultas` (comprador, obra, fecha, costo) | ✅ La llena `/consulta`; falta que P3 la lea |
| P3 | Todos | Tabla `pagos` y reglas de reparto | ⬜ Tabla creada; falta la función de reparto |
| P1 | P4 | Tabla `obras` para insertar canarios | ✅ En uso (`canario`, `canario_insertado_en`) |
| P4 | P3 | `GET /informe/v1/{creador}` y tablas `auditorias` y `auditoria_*` | ✅ Implementado; falta que P3 lo muestre |

Detalle de qué tabla escribe cada quien, valores de los enums e IDs fijos de prueba:
**[docs/contratos.md](docs/contratos.md)**. Endpoints: **[docs/openapi.yaml](docs/openapi.yaml)**.

### Datos de prueba fijos (para los mocks de todos)

| Qué | ID o valor |
|---|---|
| Ana Morales | `a0000000-0000-4000-8000-000000000001` |
| Beto Ramírez | `a0000000-0000-4000-8000-000000000002` |
| Comprador FinApp Demo | `c0000000-0000-4000-8000-000000000001` |
| API key de prueba (en claro) | `eco_test_demo_0000000000000000` |
| Obras de Ana (seed) | `b0000000-…-000000000001` a `…005` (de pago, libres y una prohibida) |
| Blog de Ana (feed RSS) | `https://finanzasconana-eco.blogspot.com/feeds/posts/default?alt=rss` |

---

## Acuerdos de trabajo

1. Cada carpeta tiene un dueño único; nadie edita código de otro módulo.
2. Los cambios de esquema solo los hace la Persona 1; los demás los piden por issue o PR.
3. Todo cambio que cruce módulos va por PR con revisión del dueño. Los cambios de P4 en módulos
   ajenos están registrados en
   [docs/auditoria/cambios-en-otros-modulos.md](docs/auditoria/cambios-en-otros-modulos.md).
4. Un proyecto Supabase compartido; cada quien trabaja local con Supabase CLI.
5. Una sola instancia de n8n con credenciales compartidas; los workflows se exportan como JSON al repo.
   La credencial se llama **`ECO · x-eco-ingesta-key`** en todos los workflows.
6. Cada módulo tiene su spec en Kiro y su `CLAUDE.md` para trabajar solo en su carpeta.
7. Sincronización corta 2 veces por semana: qué terminé, qué me bloquea, qué necesito de otro módulo.

**Definición de terminado:** el endpoint o función cumple el contrato OpenAPI, tiene al menos una
prueba con datos reales de otro módulo, está documentado en `/docs` y fue revisado por PR.

---

## Demo de punta a punta (Ana)

| Paso | Quién | Estado |
|---|---|---|
| 1. Ana se registra y conecta su feed | P1, P3 | ✅ Feed conectado y funcionando · ⬜ registro en el panel (P3) |
| 2. Marca artículos como "de pago" y resúmenes como "libres" | P3 | ⬜ Falta el panel (hoy se puede cambiar con SQL) |
| 3. Una app consulta: lo libre responde, lo de pago devuelve 402 y luego responde con pago | P2 | ✅ Probado en la nube |
| 4. El panel de Ana muestra la consulta, el cobro, la comisión de 15% y su ingreso | P3 | ⬜ Falta el panel y el reparto |
| 5. Ana recibe su informe de auditoría | P4 | ✅ Informe y correo implementados |

**Para la demo:** Ana usa un correo falso (`ana@ejemplo.com`) y con "Confirm email" activo nadie
puede enlazarse a ella. Antes de la demo, cámbienle a Ana un correo real que alguien del equipo
pueda abrir (SQL Editor de la nube):
```sql
update creadores set email = 'correo-real@gmail.com'
where id = 'a0000000-0000-4000-8000-000000000001';
```
Luego esa persona se registra en el panel con ese correo, lo confirma y queda enlazada a Ana.

### Demo rápida con curl
```bash
BASE=https://nezmzvsqlqgiecuhmpxn.supabase.co/functions/v1
KEY=eco_test_demo_0000000000000000

# Sin pagar → 402 con el precio del artículo de Ana
curl -s -X POST "$BASE/consulta" -H "x-api-key: $KEY" -H "Content-Type: application/json" \
  -d '{"pregunta":"¿Qué hago con mi aguinaldo?"}'; echo

# Aceptando el pago → 200 con el texto y "Con aporte de Ana Morales"
curl -s -X POST "$BASE/consulta" -H "x-api-key: $KEY" -H "Content-Type: application/json" \
  -d '{"pregunta":"¿Qué hago con mi aguinaldo?","aceptar_pago":true,"precio_maximo":1}'; echo
```
Momento "en vivo": publicar una entrada nueva en el blog de Ana, correr el workflow de n8n y
consultarla al instante.

---

## Cómo trabajar en tu computadora (todo el equipo)

Probado en Windows con **Git Bash**. En Mac o Linux, los mismos comandos en la Terminal.

**Una sola vez:**
1. Instala Git, Node.js 20+ y **Docker Desktop**.
2. Clona el repo en una ruta **sin OneDrive, espacios ni acentos**:
   ```bash
   mkdir -p /c/proyectos && cd /c/proyectos
   git clone https://github.com/reneerenito/ECO.git eco
   cd eco
   ```

**Cada vez que trabajes:**
```bash
# 1. Abre Docker Desktop
cd /c/proyectos/eco
git pull
npx supabase start        # levanta la base local con migraciones y datos de prueba
# Studio (ver tablas y correr SQL): http://127.0.0.1:54323
```
Para reiniciar la base local desde cero: `npx supabase db reset`.
Al terminar: `npx supabase stop`.

**Para probar Edge Functions en local:**
```bash
cp supabase/functions/.env.example supabase/functions/.env   # y pon tu secreto local
npx supabase functions serve --no-verify-jwt --env-file supabase/functions/.env
```

**Ojo con la versión nueva del CLI (3.x):**
* La configuración está en `supabase/config.jsonc` (no en `config.toml`).
* `db push` apunta a la base **local** por defecto; para la nube agrega `--remote`.
* Para publicar una función sin Docker: `--use-api --project-ref nezmzvsqlqgiecuhmpxn`.
* En las preguntas Yes/No, la opción marcada por defecto suele ser **No**: muévela con las flechas.
* En Git Bash, los comandos de Docker con rutas llevan `MSYS_NO_PATHCONV=1` al inicio.

**Diferencias entre local y nube (Auth):**
* Local (`supabase/config.jsonc`): `site_url` es `http://127.0.0.1:3000` y la confirmación de correo
  está **apagada**, así que un registro se enlaza con su creador al instante.
* Nube: la confirmación de correo está **encendida**; el usuario se enlaza al creador solo después
  de confirmar. Redirect URLs: `http://localhost:3000/**` y el dominio de Vercel del panel.

---

## Guía del módulo de la Persona 1 (ingesta)

### Registrar una obra
```bash
# Nube: https://nezmzvsqlqgiecuhmpxn.supabase.co/functions/v1   Local: http://127.0.0.1:54321/functions/v1
curl -X POST "$BASE/obras" -H "x-eco-ingesta-key: $SECRETO" -H "Content-Type: application/json" \
  -d '{"creador_id":"a0000000-0000-4000-8000-000000000001","titulo":"Mi artículo","contenido":"Texto o HTML…","regla":"de_pago","precio_por_consulta":0.02}'
```
Con archivo: `-F creador_id=… -F titulo="…" -F regla=libre -F archivo=@ruta/al/archivo.pdf`.
Acepta PDF, Word (.docx), Markdown, texto, HTML y URL. Audio, video e imagen se registran con
huella y sello, pero no se transcriben (fase posterior).

Respuestas: `201` obra registrada · `409 obra_duplicada` · `400` datos inválidos · `401` llave mala.

### Calcular embeddings pendientes
```bash
curl -X POST "$BASE/obras/reindexar?limite=10" -H "x-eco-ingesta-key: $SECRETO"
```
Procesa hasta agotar su presupuesto de tiempo (`PRESUPUESTO_EMBEDDINGS_MS`, 700 ms por defecto) y
guarda cada embedding en cuanto lo calcula, así nunca pierde trabajo. En la nube no hace falta
llamarlo a mano: el trabajo de pg_cron `obras_reindexar` lo llama cada minuto mientras haya
pendientes. Necesita dos secretos en Vault (una sola vez, en el SQL Editor):
```sql
select vault.create_secret('https://nezmzvsqlqgiecuhmpxn.supabase.co/functions/v1', 'eco_base_url');
select vault.create_secret('<INGESTA_SECRET>', 'eco_ingesta_secret');
```
Si cambia el `INGESTA_SECRET`, también se actualiza en Vault:
`select vault.update_secret((select id from vault.secrets where name = 'eco_ingesta_secret'), '<nuevo>');`

### Publicar cambios de la función o del esquema en la nube
```bash
npx supabase functions deploy obras --no-verify-jwt
npx supabase db push --remote
npx supabase migration list --remote   # comprobar que local y nube coinciden
```

### Cuando alguien pida un cambio de esquema
Nunca se edita una migración ya aplicada. Se crea una nueva:
```bash
npx supabase migration new agrega_columna_x
# escribe el SQL y prueba con: npx supabase db reset
```
Avisar al equipo antes de `db push --remote`.

### Workflow de n8n (RSS → /obras)
Archivo: `n8n/rss_a_obras.json`. Corre cada 6 horas o a mano.

1. **n8n en Docker** (una sola vez; Git Bash):
   ```bash
   MSYS_NO_PATHCONV=1 docker run -d --name n8n --restart unless-stopped -p 5678:5678 -v n8n_data:/home/node/.n8n docker.n8n.io/n8nio/n8n
   ```
   Abrir http://localhost:5678 y crear la cuenta local.
2. **Importar:** menú **⋯ → Import JSON** → `n8n/rss_a_obras.json`.
3. **Credencial:** en el nodo *Feeds de creadores* → **Connect to Header Auth** → Name
   `x-eco-ingesta-key`, Value = `INGESTA_SECRET` de la nube. Nombre de la credencial:
   `ECO · x-eco-ingesta-key`. Elegirla también en *POST /obras* y *Completar embeddings*.
4. **Config:** `base_url` ya trae `https://nezmzvsqlqgiecuhmpxn.supabase.co/functions/v1`.
5. **Feed de un creador** (SQL Editor de la nube):
   ```sql
   update creadores set rss_url = 'https://…/feeds/posts/default?alt=rss' where id = '…';
   ```
6. **Ejecutar** con el botón *Execute*. Los artículos nuevos entran con la regla por defecto del
   creador (`de_pago` para Ana); los repetidos responden `obra_duplicada` y se ignoran.
7. Si se cambia el workflow: **⋯ → Export JSON** y reemplazar `n8n/rss_a_obras.json` en el repo.
   El export no incluye el valor del secreto.

En el nodo *POST /obras*, la vista previa del JSON se ve en rojo con `undefined`: es normal, solo
se resuelve al ejecutar.

---

## Decisiones técnicas

* **Embeddings con gte-small** de Supabase (384 dimensiones): gratis y sin llave de OpenAI. P1 y P2
  usan el mismo `supabase/functions/_shared/embeddings.ts`, así los vectores son comparables.
* **Búsqueda híbrida**: combina significado (pgvector) y palabras en español. Nunca devuelve obras
  prohibidas; el cobro (402) lo decide `/consulta`, que además descarta lo poco relevante
  (`SIMILITUD_MINIMA = 0.86`).
* **Sello de tiempo** = hora del servidor (`sellado_en`) + hash SHA-256 del original. Mejora futura:
  sello externo verificable (OpenTimestamps).
* **Seguridad**: RLS en todas las tablas; el creador solo ve lo suyo; `compradores` y `api_keys` solo
  las tocan las Edge Functions; `buscar_fragmentos` solo la ejecuta el servidor. Un usuario nuevo
  solo se enlaza a un creador precargado después de confirmar su correo (migración de P4).
* **Canarios**: la auditoría anexa una marca a un fragmento de la copia que sirve ECO, sin tocar el
  original ni su hash.
* **Precios** en USD por consulta con 4 decimales (`0.0200`). Supuestos a validar.
* **Embeddings después de responder**: `/obras` guarda la obra y sus fragmentos, la deja `lista` y
  responde; los embeddings se calculan en segundo plano y lo pendiente lo termina `obras_reindexar`
  (pg_cron). Antes se calculaban antes de responder y el límite de CPU dejaba obras atascadas en
  «procesando» (reporte de P3, `docs/p3/reporte-p1-obras-procesando.md`).

---

## Estructura del repo

```
eco/
├── supabase/
│   ├── migrations/            2026120100xx: esquema, RLS, Storage, buscar_fragmentos   (P1)
│   │                          2026121000xx: tablas y funciones de auditoría             (P4)
│   ├── seed.sql               datos de prueba de Ana                                    (P1)
│   ├── functions/obras/       POST /obras, /obras/feeds, /obras/reindexar               (P1)
│   ├── functions/_shared/     fragmentar, extraer texto, embeddings                     (P1; los usan P2 y P4)
│   ├── functions/consulta/    POST /consulta y semáforo                                 (P2)
│   ├── functions/auditoria/   canarios, corridas, estadística, envíos                   (P4)
│   ├── functions/informe/     GET /informe/v1/{creador}                                 (P4)
│   ├── config.jsonc           configuración del CLI
│   └── CLAUDE.md              instrucciones para Claude Code del módulo P1
├── web/                       panel Next.js                                             (P3, vacío)
├── n8n/
│   ├── rss_a_obras.json       RSS → /obras                                              (P1)
│   ├── agente_prueba_consulta.json  agente de prueba de /consulta                       (P2)
│   └── auditoria/             siembra, corrida, alertas y correo                        (P4)
├── pruebas/consulta_curls.txt pruebas manuales de /consulta                             (P2)
├── docs/
│   ├── contratos.md           quién escribe cada tabla e IDs de prueba                  (todos)
│   ├── openapi.yaml           contratos de la API                                       (todos)
│   ├── postman_consulta.json  colección de Postman                                      (P2)
│   └── auditoria/             metodología, operación, privacidad, contrato del informe  (P4)
├── .github/workflows/         CI de auditoría                                           (P4)
└── .kiro/specs/               spec de cada módulo para Kiro
```

---

## Riesgos y mitigación

* **Integración tardía**: mocks desde el día 1 y contratos fijos. ✅ 1 → 2 integrado.
* **Panel y pagos (P3) sin avances**: es el riesgo principal para la demo. Hay que confirmar quién
  lo hace y repartir ayuda si hace falta. Los datos que necesita ya existen.
* **Cambios de esquema que rompen a otros**: solo la Persona 1 migra, con aviso previo. ✅ Local y
  nube coinciden (16 migraciones).
* **Auditoría frágil**: es módulo opcional; si no alcanza, la demo se sostiene sin ella. ✅ Lista.
* **Costos de API de modelos al sondear**: muestreo y pocas consultas; modo `simulado` para demos.
* **n8n depende de una computadora prendida** (Docker local): para la demo, correr el workflow a mano.

## Pendientes del equipo

- [ ] Cambiar el correo de Ana a uno real antes de la demo
- [ ] Fechas exactas de la exposición y del ensayo de la demo
- [ ] Proteger la rama `main` en GitHub para que todo entre por PR