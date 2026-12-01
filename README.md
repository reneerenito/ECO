# ECO · el medidor independiente de la IA

ECO es una plataforma donde el creador independiente registra su obra, define sus reglas (libre, de
pago o prohibida) y cobra cuando una IA, agente o app la consulta. Además audita de forma
independiente que esas reglas se respeten.

**Meta del MVP:** una demo funcional de punta a punta con Ana, la creadora del ejemplo:
registrar obra → publicar reglas (semáforo) → consulta de una IA por API → medir y repartir pagos →
auditar. Precios y cifras son supuestos a validar; los pagos son simulados.

> Última actualización: 30 de noviembre de 2026 (Día 1 cerrado por la Persona 1).

---

## Estado del proyecto

| Persona | Módulo | Estado |
|---|---|---|
| **1 · Lesli** | Datos e ingesta | ✅ Día 1 terminado: esquema, datos de prueba, `buscar_fragmentos` y `POST /obras` en local y en la nube. Falta: n8n RSS y pruebas con archivo y URL. |
| 2 · *por asignar* | API de acceso y medidor | ⬜ Desbloqueado: ya puede programar `/consulta` contra datos reales. |
| 3 · *por asignar* | Pagos y panel del creador | ⬜ Desbloqueado: ya puede programar login y vistas con los datos de Ana. |
| 4 · *por asignar* | Auditoría y canarios | ⬜ Desbloqueado: tabla `obras` (con columnas de canario) y `auditorias` listas. |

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
- [x] Edge Function `POST /obras`: sube a Storage, fragmenta, calcula hash y sello de tiempo,
      genera embeddings. Probada con JSON en local y en la nube.
- [x] `POST /obras/reindexar`: embeddings pendientes (12 de 12 en la nube)
- [x] Contratos: `docs/contratos.md` y `docs/openapi.yaml`
- [x] Repo con carpetas `/supabase`, `/web`, `/n8n`, `/docs`
- [ ] Probar `/obras` con archivo (PDF/Word) y con URL
- [ ] Workflow n8n de RSS que llama a `/obras` (`n8n/rss_a_obras.json` ya está escrito)
- [ ] Integración con la Persona 2 (semana 2)

### Persona 2 · API de acceso y medidor
- [ ] Edge Function `POST /consulta`: valida API key, aplica el semáforo (libre, de pago,
      prohibido) y responde 402 con precio cuando corresponde
- [ ] Tabla `api_keys` (ya existe) y limitación de uso
- [ ] Registro de cada consulta en `consultas`
- [ ] Agente de prueba (SDK o script) para la demo

### Persona 3 · Pagos y panel del creador
- [ ] Next.js con Supabase Auth: registro, obras, reglas, consultas e ingresos
- [ ] Función SQL de reparto: cobrado, 15% de comisión y reparto proporcional al uso; corre con
      pg_cron y escribe en `pagos`
- [ ] Stripe en modo prueba (opcional); para el MVP basta un ledger simulado

### Persona 4 · Auditoría y canarios (módulo opcional pero vistoso)
- [ ] Workflows n8n: inserta canarios, sondea 2 o 3 modelos y guarda resultados en `auditorias`
- [ ] Prueba estadística con umbral fijado antes de medir
- [ ] `GET /informe/{creador}` y correo mensual desde n8n

---

## Cronograma

| Etapa | Qué | Estado |
|---|---|---|
| **Día 1** · arranque | Esquema compartido de 8 tablas, contratos OpenAPI, mocks y repo | ✅ Hecho (30 nov) |
| **Semana 1** · cada módulo con mocks | P1: tablas, RLS y `/obras` · P2: `/consulta` con semáforo y 402 · P3: login y vistas · P4: prototipo de sondeo y prueba estadística | 🔄 En curso |
| **Semana 2** · integración | 1 → 2: registrar una obra y consultarla de verdad · 2 → 3: las consultas generan cobros, comisión y reparto visibles en el panel | ⬜ |
| **Semana 3** · cierre | P4 integra auditoría e informe · pruebas de punta a punta · ensayo de demo y exposición | ⬜ |

Fechas exactas: **por definir en equipo**.

---

## Contratos entre módulos

| De | Para | Contrato | Estado |
|---|---|---|---|
| P1 | P2 | Función `buscar_fragmentos(pregunta, n)` y tabla `fragmentos` | ✅ Listo |
| P2 | P3 | Tabla `consultas` (comprador, obra, fecha, costo) | ✅ Tabla creada, la llena P2 |
| P3 | Todos | Tabla `pagos` y reglas de reparto | ✅ Tabla creada, la llena P3 |
| P1 | P4 | Tabla `obras` para insertar canarios | ✅ Listo (`canario`, `canario_insertado_en`) |
| P4 | P3 | `GET /informe/{creador}` y tabla `auditorias` | ✅ Tabla creada; endpoint propuesto en `openapi.yaml` |

Detalle de qué tabla escribe cada quien, valores de los enums e IDs fijos de prueba:
**[docs/contratos.md](docs/contratos.md)**. Endpoints: **[docs/openapi.yaml](docs/openapi.yaml)**.

### Datos de prueba fijos (para los mocks de todos)

| Qué | ID |
|---|---|
| Ana Morales (`ana@ejemplo.com`) | `a0000000-0000-4000-8000-000000000001` |
| Beto Ramírez | `a0000000-0000-4000-8000-000000000002` |
| Comprador FinApp Demo | `c0000000-0000-4000-8000-000000000001` |
| API key de prueba (en claro) | `eco_test_demo_0000000000000000` |
| Obras de Ana | `b0000000-…-000000000001` a `…005` (de pago, libres y una prohibida) |

---

## Acuerdos de trabajo

1. Cada carpeta tiene un dueño único; nadie edita código de otro módulo.
2. Los cambios de esquema solo los hace la Persona 1; los demás los piden por issue o PR.
3. Todo cambio que cruce módulos va por PR con revisión del dueño.
4. Un proyecto Supabase compartido; cada quien trabaja local con Supabase CLI.
5. Una sola instancia de n8n con credenciales compartidas; los workflows se exportan como JSON al repo.
6. Cada módulo tiene su spec en Kiro y su `CLAUDE.md` para trabajar solo en su carpeta.
7. Sincronización corta 2 veces por semana: qué terminé, qué me bloquea, qué necesito de otro módulo.

**Definición de terminado:** el endpoint o función cumple el contrato OpenAPI, tiene al menos una
prueba con datos reales de otro módulo, está documentado en `/docs` y fue revisado por PR.

---

## Demo de punta a punta (Ana)

1. Ana se registra y conecta su feed (P1, P3).
2. Marca artículos como "de pago" y resúmenes como "libres" (P3).
3. Una app de prueba consulta a ECO: lo libre responde, lo de pago devuelve 402 y luego responde
   con pago (P2).
4. El panel de Ana muestra la consulta, el cobro, la comisión de 15% y su ingreso (P3).
5. Ana recibe su informe de auditoría (P4).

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
* En las preguntas Yes/No, la opción marcada por defecto suele ser **No**: muévela con las flechas.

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
curl -X POST "$BASE/obras/reindexar?limite=50" -H "x-eco-ingesta-key: $SECRETO"
```

### Publicar cambios de la función o del esquema en la nube
```bash
npx supabase functions deploy obras --no-verify-jwt
npx supabase db push --remote
```

### Cuando alguien pida un cambio de esquema
Nunca se edita una migración ya aplicada. Se crea una nueva:
```bash
npx supabase migration new agrega_columna_x
# escribe el SQL y prueba con: npx supabase db reset
```
Avisar al equipo antes de `db push --remote`.

### Workflow de n8n (RSS → /obras) — pendiente
1. En n8n: *Import from file* → `n8n/rss_a_obras.json`.
2. Crea una credencial **Header Auth** llamada `ECO ingesta`: Name `x-eco-ingesta-key`,
   Value = `INGESTA_SECRET` de la nube. Asígnala a los 3 nodos HTTP.
3. En el nodo **Config**, pon `base_url` = `https://nezmzvsqlqgiecuhmpxn.supabase.co/functions/v1`.
4. Ponle un feed a Ana: `update creadores set rss_url = 'https://…/feed' where email = 'ana@ejemplo.com';`
5. Ejecuta el workflow a mano. Los artículos repetidos responden 409 y se ignoran.
6. Si lo cambias, expórtalo y súbelo al repo.

---

## Decisiones técnicas

* **Embeddings con gte-small** de Supabase (384 dimensiones): gratis y sin llave de OpenAI. La
  Persona 2 debe usar `supabase/functions/_shared/embeddings.ts` para la pregunta, si no los
  vectores no son comparables.
* **Búsqueda híbrida**: combina significado (pgvector) y palabras en español. Nunca devuelve obras
  prohibidas; el cobro (402) lo decide `/consulta`.
* **Sello de tiempo** = hora del servidor (`sellado_en`) + hash SHA-256 del original. Mejora futura:
  sello externo verificable (OpenTimestamps).
* **Seguridad**: RLS en todas las tablas; el creador solo ve lo suyo; `compradores` y `api_keys` solo
  las tocan las Edge Functions; `buscar_fragmentos` solo la ejecuta el servidor.
* **Precios** en USD por consulta con 4 decimales (`0.0200`). Supuestos a validar.
* **Embeddings en línea**: los primeros 20 fragmentos de cada obra se calculan al subirla; el resto
  lo completa `/obras/reindexar`, para no rebasar el límite de tiempo de la Edge Function.

---

## Estructura del repo

```
eco/
├── supabase/
│   ├── migrations/         esquema, RLS, Storage y buscar_fragmentos      (P1)
│   ├── seed.sql            datos de prueba de Ana                          (P1)
│   ├── functions/obras/    POST /obras                                     (P1)
│   ├── functions/_shared/  fragmentar, extraer texto, embeddings           (P1; P2 reutiliza embeddings.ts)
│   ├── functions/consulta/ POST /consulta                                  (P2, por crear)
│   ├── config.jsonc        configuración del CLI
│   └── CLAUDE.md           instrucciones para Claude Code del módulo P1
├── web/                    panel Next.js                                   (P3)
├── n8n/                    workflows exportados como JSON                  (P1 y P4)
├── docs/                   contratos.md y openapi.yaml                     (todos)
└── .kiro/specs/            spec de cada módulo para Kiro
```

---

## Riesgos y mitigación

* **Integración tardía**: mocks desde el día 1 y contratos fijos. ✅ Mocks listos.
* **Cambios de esquema que rompen a otros**: solo la Persona 1 migra, con aviso previo.
* **Auditoría frágil**: es módulo opcional; si no alcanza, la demo se sostiene sin ella.
* **Costos de API de modelos al sondear**: muestreo y pocas consultas en el MVP.
* **Dependencia de una sola persona (P1)**: esquema y contratos listos en el día 1. ✅ Cumplido.

## Pendientes por definir en equipo

- [ ] Quién es cada persona (asignar roles 2 a 4)
- [ ] Fechas exactas de las semanas y de la exposición
- [ ] Herramienta de comunicación y día de las sincronizaciones
- [ ] Proteger la rama `main` en GitHub para que todo entre por PR