# ECO · el medidor independiente de la IA

ECO es una plataforma donde un creador independiente registra su obra, decide si es **libre, de pago o
prohibida**, y cobra cuando una IA, un agente o una app la consulta. Además audita de forma
independiente si algún modelo externo reproduce su contenido.

Proyecto final de **Administración de Empresas de Software** · Facultad de Ciencias, UNAM · diciembre de 2026.

- **Panel en producción:** https://eco-panel-eight.vercel.app
- **Repositorio:** https://github.com/reneerenito/ECO

---

## Objetivo

Construir un MVP funcional con una demo de punta a punta: **registrar obra → publicar reglas → consulta de
una IA por API → cobrar y repartir → auditar**, con datos reales en la nube. Los pagos son simulados y los
precios son supuestos a validar.

## Funcionalidades principales

| Módulo | Qué hace |
|---|---|
| **Datos e ingesta** | `POST /obras` registra obras desde texto, HTML, PDF, Word, URL o RSS; guarda el original en Storage, calcula huella SHA-256 y sello de tiempo, parte el texto en fragmentos y calcula sus embeddings. Un workflow de n8n lee el RSS de cada creador cada 6 horas. |
| **API de acceso y medidor** | `POST /consulta` valida la API key, busca los fragmentos más relevantes (búsqueda híbrida con pgvector), aplica el semáforo, responde `402` con el precio cuando hay contenido de pago y registra cada uso. Agente de prueba en Telegram (n8n). |
| **Pagos y panel** | Panel web del creador (obras, reglas, consultas, ingresos y auditoría) y liquidación mensual con 15% de comisión mediante pg_cron. |
| **Auditoría y canarios** | Siembra marcas en la copia que sirve ECO, sondea modelos de IA, aplica una prueba estadística (Holm) y genera un informe mensual (`GET /informe/v1/{creador}`). |

## Tecnologías

| Herramienta | Uso |
|---|---|
| **Supabase** | Postgres, pgvector, Row Level Security, Auth, Storage, Edge Functions (Deno) y pg_cron |
| **Next.js + Tailwind** (TypeScript) | Panel del creador, publicado en **Vercel** |
| **n8n** | Workflows de RSS, agente de prueba y auditoría |
| **gte-small** | Embeddings de 384 dimensiones, sin costo por token |
| **GitHub Actions** | Integración continua de la auditoría |
| **Deno test, Vitest, pgTAP** | Pruebas automáticas |
| **Kiro y Claude Code** | Especificación e implementación asistida (no forman parte del sistema) |

---

## Integrantes y responsabilidades

| Integrante | Rol | Responsabilidades |
|---|---|---|
| **Leslie Renée López Rodríguez** | P1 · Datos e ingesta | Esquema de la base, RLS, Storage, `buscar_fragmentos`, `POST /obras`, workflow RSS en n8n, contratos, despliegue en Supabase y Vercel |
| **Seldon Sautto Ramírez** | P2 · API de acceso y medidor | `POST /consulta`, semáforo y 402, API keys y límites de uso, registro de consultas, agente de prueba |
| **Kevin Jonathan Garduño Escobar** | P3 · Pagos y panel | Panel en Next.js con Supabase Auth, reparto mensual de pagos, rediseño visual |
| **Marco Antonio Raya García** | P4 · Auditoría y canarios | Canarios, sondeo de modelos, prueba estadística, informe y correo mensual, CI |

---

## Requisitos previos

- **Git**, **Node.js 20+** y **Docker Desktop** (Supabase local corre en Docker).
- **Supabase CLI**: se usa con `npx supabase …`, no hace falta instalarla.
- Opcional: **Deno** para las pruebas de las Edge Functions (`npx deno` también funciona).
- En Windows, usar **Git Bash** y una ruta sin OneDrive, espacios ni acentos (por ejemplo `C:\proyectos`).

## Instalación y ejecución local

```bash
git clone https://github.com/reneerenito/ECO.git eco
cd eco
```

### 1. Base de datos
```bash
npx supabase start        # levanta Supabase local y aplica migraciones + datos de prueba
```
- Studio (tablas y SQL): http://127.0.0.1:54323
- Reiniciar desde cero: `npx supabase db reset`
- Apagar: `npx supabase stop`

Los scripts de la base están en `supabase/migrations/` (esquema, RLS, Storage, búsqueda, auditoría,
reparto) y los datos de prueba en `supabase/seed.sql` (creadora Ana, creador Beto, un comprador y una API
key de prueba).

### 2. Edge Functions (API)
```bash
cp supabase/functions/.env.example supabase/functions/.env   # pon tu propio secreto local
npx supabase functions serve --no-verify-jwt --env-file supabase/functions/.env
```

### 3. Panel web
```bash
cd web
cp .env.example .env.local    # NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
npm install
npm run dev                   # http://localhost:3000
```

### 4. Pruebas
```bash
npx supabase test db                    # pruebas de base de datos (pgTAP)
deno test supabase/functions/_shared/   # utilidades de ingesta
cd web && npm test                      # panel (Vitest)
```

## Variables de entorno

Cada parte tiene su archivo de ejemplo; los valores reales **nunca** se suben al repositorio.

| Archivo | Variables | Para qué |
|---|---|---|
| `supabase/functions/.env.example` | `INGESTA_SECRET`, `PRESUPUESTO_EMBEDDINGS_MS` | Llave de n8n para `/obras` y tiempo máximo para embeddings |
| `web/.env.example` | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Conexión del panel (solo valores públicos) |

En la nube, los secretos se guardan con `npx supabase secrets set …` y en **Supabase Vault**
(`eco_base_url`, `eco_ingesta_secret`, que usa pg_cron). La configuración de la auditoría está en
`docs/auditoria/`.

## Despliegue en la nube

| Pieza | Dónde | Cómo se publica |
|---|---|---|
| Base de datos y API | Supabase | `npx supabase db push --remote` y `npx supabase functions deploy <función>` |
| Panel | Vercel (carpeta `web`) | Automático con cada push a `main` |
| Workflows | n8n | Importando los JSON de `n8n/` |
| Tareas periódicas | pg_cron | `obras_reindexar` (cada minuto si hay pendientes), `pagos_reparto_mensual` (día 1), `auditoria_purgar_retencion` (diaria) |

---

## Evidencias de funcionamiento

- **Panel publicado:** https://eco-panel-eight.vercel.app (registro, obras, consultas, ingresos y auditoría).
- **Flujo completo probado en la nube (8 al 10 de diciembre):** un artículo publicado en el blog de Ana
  entra solo a ECO por RSS → una app pregunta *"¿Qué hago con mi aguinaldo?"* → ECO responde `402` con
  precio de 0.02 USD → la app acepta y recibe el texto con *"Con aporte de Ana Morales"* → el cobro aparece
  en el panel de ingresos de Ana con su comisión.
- **Probar la API** (con la llave de prueba del seed):

```bash
BASE=https://nezmzvsqlqgiecuhmpxn.supabase.co/functions/v1
KEY=eco_test_demo_0000000000000000
curl -s -X POST "$BASE/consulta" -H "x-api-key: $KEY" -H "Content-Type: application/json" \
  -d '{"pregunta":"¿Qué son los CETES?"}'
curl -s -X POST "$BASE/consulta" -H "x-api-key: $KEY" -H "Content-Type: application/json" \
  -d '{"pregunta":"¿Qué son los CETES?","aceptar_pago":true,"precio_maximo":1}'
```

- Pruebas manuales de `/consulta`: `pruebas/consulta_curls.txt` y `docs/postman_consulta.json`.

## Documentación

| Documento | Contenido |
|---|---|
| `docs/contratos.md` | Quién escribe cada tabla, enums, IDs de prueba y trabajos de pg_cron |
| `docs/openapi.yaml` | Contrato de la API (`/obras`, `/consulta`, `/informe`) |
| `docs/p3/` | Panel y reparto de pagos |
| `docs/auditoria/` | Metodología, operación, privacidad y límites de la auditoría |
| `.kiro/specs/` | Especificación de cada módulo |

## Estructura del repositorio

```
eco/
├── supabase/
│   ├── migrations/          esquema, RLS, Storage, búsqueda, auditoría y reparto
│   ├── seed.sql             datos de prueba
│   ├── functions/obras/     POST /obras (P1)
│   ├── functions/consulta/  POST /consulta (P2)
│   ├── functions/informe/   GET /informe (P4)
│   ├── functions/auditoria/ canarios, corridas y estadística (P4)
│   ├── functions/_shared/   fragmentar, extraer texto y embeddings
│   └── tests/               pruebas pgTAP
├── web/                     panel Next.js (P3)
├── n8n/                     workflows exportados (RSS, agente, auditoría)
├── docs/                    contratos, OpenAPI y documentación por módulo
├── pruebas/                 pruebas manuales con curl
└── .kiro/specs/             especificaciones
```

## Límites conocidos

- Los pagos son simulados (ledger interno, sin pasarela real).
- Solo se consultan obras de texto; audio, video e imagen se registran pero no se transcriben.
- La auditoría se probó con un modelo simulado; no resuelve el aspecto legal de la IA y los derechos de autor.
