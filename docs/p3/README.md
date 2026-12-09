# Persona 3 · Panel del creador y reparto de pagos

| Documento | Contenido |
|---|---|
| Este archivo | Qué entrega P3, recorrido de demo, despliegue, seguridad y pendientes con el equipo |
| [`web/README.md`](../../web/README.md) | Detalle técnico del panel: autenticación, cada sección, estructura y comandos |
| [`pagos-reparto.md`](pagos-reparto.md) | Motor de reparto (migración SQL + pg_cron): fórmula, garantías y operación |
| [`reporte-p1-obras-procesando.md`](reporte-p1-obras-procesando.md) | Fallo de `/obras` (límite de CPU) reportado a P1 |

## 1. Qué entrega P3

| Pieza | Dónde | Estado |
|---|---|---|
| Registro, inicio y cierre de sesión (Supabase Auth, cookies) | `web/app/registro`, `ingresar`, `auth/` | ✅ |
| Obras: lista, alta (archivo, texto o URL vía `/obras`), regla y precio, retirar/publicar | `web/app/panel/obras` | ✅ |
| Perfil: nombre, bio, feed RSS y reglas por defecto | `web/app/panel/perfil` | ✅ |
| Historial de consultas (sin la pregunta ni el comprador) | `web/app/panel/consultas` | ✅ |
| Ingresos: mes en curso estimado, resumen mensual e historial de liquidaciones | `web/app/panel/ingresos` | ✅ |
| Auditoría: consentimiento e informe de P4 | `web/app/panel/auditoria` | ✅ |
| Reparto mensual: comisión 15%, proporcional al uso, idempotente, pg_cron | `supabase/migrations/20261211000200_pagos_reparto.sql` | ✅ local · ⏳ PR `p3/reparto` en revisión de P1 |

Pruebas: 103 de Vitest (`cd web && npm test`) y 29 de pgTAP (`npx supabase test db`).

## 2. Cómo encaja con los demás módulos

```
            ┌──────────── Panel (Next.js, web/) ─────────────┐
 Creador ──▶│ sesión (cookies, JWT del creador)               │
            │  • obras, perfil ........ tablas de P1 (RLS)    │
            │  • alta de obra ......... POST /obras (P1)      │
            │  • consultas ............ tabla consultas (P2)  │
            │  • ingresos ............. consultas + pagos     │
            │  • auditoría ............ auditoria_preferencias│
            │                           GET /informe (P4)     │
            └─────────────────────────────────────────────────┘
 pg_cron (día 1, 06:15 UTC) ──▶ pagos_liquidar_mes_anterior() ──▶ pagos (pendiente)
 Operador (SQL) ─────────────▶ pagos_marcar_pagados_simulado() ─▶ pagos (pagado, SIM-…)
```

* El panel solo usa la llave **publishable** y la sesión del creador. Todo lo que ve lo filtra la RLS
  de la base. No hay ids fijos: el creador sale de `obtenerTitular()`.
* El reparto corre dentro de Postgres, sin pasar por el panel. El panel solo lee `pagos`.
* La estimación del panel y la liquidación SQL usan la misma fórmula y el mismo redondeo, así que
  coinciden al centavo (comprobado con el seed: noviembre de Ana 0.07 → comisión 0.0105 → neto 0.0595).

## 3. Recorrido de demo (local)

Requisitos: Docker, Node 20.9+ (mejor 22) y el repo en la rama `P3`.

```bash
# Base y funciones (desde la raíz)
npx supabase start
npx supabase db reset                     # migraciones + seed
# variables de las funciones: ver docs/auditoria/como-correr-y-probar.md §2 (archivo en .gitignore)
npx supabase functions serve --no-verify-jwt --env-file supabase/functions/.env   # otra terminal

# Panel
cp web/.env.example web/.env.local        # URL y llave publishable de: npx supabase status
cd web && npm install && npm run dev -- -H 127.0.0.1     # http://127.0.0.1:3000
```

| Paso | Qué hacer | Qué se ve |
|---|---|---|
| 1. Registro | `/registro` con `ana@ejemplo.com` | Entra al panel enlazada a la creadora del seed «Ana Morales» (en local la confirmación de correo está apagada) |
| 2. Obras | Cambiar una obra a «De pago» con precio 0.05; retirar y volver a publicar | Se guarda; `de_pago` sin precio se rechaza |
| 3. Nueva obra | Pegar un texto corto en «Nueva obra» | Queda «Lista» (textos largos: ver el reporte de `/obras`) |
| 4. Consulta de una IA | `curl` a `/consulta` (comando en `web/README.md`, sección Etapa 3) con y sin `aceptar_pago` | 402 con el precio y luego 200 «Con aporte de Ana Morales» |
| 5. Consultas | `/panel/consultas` | La consulta cobrada y la de «Pago requerido» (precio tachado), sin la pregunta |
| 6. Ingresos | `/panel/ingresos` | El mes en curso estimado: cobrado, comisión 15% y neto |
| 7. Reparto | En Studio (http://127.0.0.1:54323 → SQL): `select public.pagos_liquidar_periodo('2026-11-01','2026-11-30');` | Noviembre pasa a «Liquidado · Pendiente de pago» |
| 8. Pago simulado | `select public.pagos_marcar_pagados_simulado('2026-11-01','2026-11-30');` | «Pagado» con referencia `SIM-202611-…` |
| 9. Auditoría | `/panel/auditoria`: leer el aviso (Borrador), marcar la casilla y activar | «Activa» y «Aún no hay informe de auditoría» hasta que exista una corrida |

## 4. Despliegue del panel (Vercel)

1. Importar el repo en Vercel con **Root Directory = `web`** (Next.js se detecta solo).
2. Variables de entorno (las dos son públicas):
   `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` del proyecto en la nube.
   **No** agregar `service_role`/secret ni `INGESTA_SECRET`: el panel no los usa.
3. En Supabase (P1) → Authentication → URL Configuration: agregar `https://<dominio>/**` a las
   Redirect URLs (el correo de confirmación vuelve a `/auth/confirmar`).
4. Antes de la demo en la nube: P1 aplica la migración del reparto (PR `p3/reparto`) y comprueba
   `select jobname, schedule from cron.job;`.

## 5. Seguridad: qué se comprobó

| Regla | Cómo se cumple | Verificado |
|---|---|---|
| Sin llaves secretas en el panel | Solo `NEXT_PUBLIC_*`; ningún archivo de `web/` lee otra variable | Búsqueda en el HTML y en el código |
| Sin ids fijos | El creador sale de la sesión (`obtenerTitular`); los formularios no aceptan `creador_id` | Mandar el id de otro creador no lo afecta |
| RLS | Toda lectura y escritura va con el JWT del creador | La obra de Beto da 404 a Ana; Ana no puede insertar en `pagos` |
| Sin canarios | Columnas explícitas (`lib/columnas.ts`, con prueba); el informe solo copia campos conocidos | Ninguno de los canarios sembrados aparece en la página |
| Sin la pregunta de la IA | `consultas` se lee sin `pregunta`, `comprador_id` ni `api_key_id` | La palabra solo aparece en el aviso de privacidad |
| Sin simulaciones para el titular | El panel no pide `modo=simulado` ni usa la llave de ingesta | `/informe` con JWT y `modo=simulado` → 403 |
| Reparto solo del servidor | `execute` solo para `service_role` | Con la sesión de Ana o sin sesión: `permission denied` |
| Redirecciones seguras | `rutaSegura()` bloquea `//`, `/\` y otros orígenes en `?next=` | Pruebas de Vitest |

## 6. Decisiones y supuestos

| Tema | Decisión | Estado |
|---|---|---|
| Ingreso | `respondida` + `pagada = true`, sumando `costo` | Confirmado por P2 |
| Comisión | 15%, parámetro de la función, guardado en `pagos.comision_pct` | Confirmado por P1 |
| Zona horaria de los meses | `America/Mexico_City` | Provisional |
| Horario del reparto | Día 1 a las 06:15 UTC (15 min de margen sobre la medianoche local) | Provisional (se propuso 06:00) |
| Paso a «pagado» | Manual, por el operador | Provisional |
| Aviso de consentimiento | Texto de `docs/auditoria/privacidad.md` §7 con etiqueta «Borrador» | Pendiente de revisión legal |
| Fuera de alcance | Modo `publicado` de la auditoría (mostraría el canario), opciones de correo/idioma del informe, pagos reales | — |

## 7. Pendientes con otros módulos

* **P1:** revisar y aplicar el PR `p3/reparto`; el fallo de CPU de `/obras`
  ([reporte](reporte-p1-obras-procesando.md)); Redirect URLs del dominio del panel; documentar
  `pagos` y el reparto en `contratos.md`/`openapi.yaml`, y corregir allí que el enlace con el creador
  precargado ocurre al **confirmar** el correo.
* **P2:** en local, las obras del seed no tienen embeddings y `/consulta` no las encuentra.
* **P4:** el panel copia el texto del aviso de `privacidad.md` §7; si cambia, avisar a P3.
* **Equipo:** confirmar las decisiones provisionales (§6); cuenta de Vercel; Node 22.

## 8. Propuesta para el README de la raíz (lo edita P1)

El README de la raíz todavía dice que P3 no tiene avances. Texto sugerido:

* Tabla de responsables, fila P3: «✅ Panel completo en `web/` (Auth, obras, consultas, ingresos,
  auditoría). Reparto en el PR `p3/reparto`, pendiente de aplicar. Ver `docs/p3/README.md`.»
* Checklist de Persona 3: marcar el panel y la función de reparto (pendiente de aplicar en la nube).
* Contratos: `consultas` P2 → P3 «✅ la lee el panel»; `pagos` «✅ función de reparto en el PR
  `p3/reparto`»; `/informe` P4 → P3 «✅ lo muestra el panel».
* Historia de demo, pasos 1, 2 y 4: «✅ en el panel».
* Árbol del repo: `web/  panel Next.js (P3)`, sin «vacío».
