# ECO · Panel del creador (Persona 3)

Next.js 16 (App Router, TypeScript, Tailwind) + Supabase Auth con `@supabase/ssr`.

Visión general del módulo, recorrido de demo, despliegue y seguridad: [`docs/p3/README.md`](../docs/p3/README.md).

## Cómo correrlo en local

```bash
# 1. Base local (desde la raíz del repo; requiere Docker)
npx supabase start

# 2. Variables del panel
cp web/.env.example web/.env.local
#    NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY salen de: npx supabase status

# 3. Panel
cd web
npm install
npm run dev -- -H 127.0.0.1      # abrir http://127.0.0.1:3000
```

> **Usa `127.0.0.1:3000`, no `localhost:3000`, contra la base local.** El `site_url` de
> `supabase/config.jsonc` es `http://127.0.0.1:3000`, y el navegador trata `localhost` y
> `127.0.0.1` como sitios distintos, así que la cookie de sesión no se comparte entre ellos.
> Contra la nube, P1 configura las Redirect URLs con `http://localhost:3000`.

Correos de la base local (confirmación, enlace mágico): Mailpit en http://127.0.0.1:54324.

Para la sección Auditoría, además, las funciones con las variables de desarrollo de P4
(`docs/auditoria/como-correr-y-probar.md` §2):
`npx supabase functions serve --no-verify-jwt --env-file supabase/functions/.env` (desde la raíz).

Node: Next 16 pide 20.9 o más. supabase-js ya avisa que dejará Node 20; conviene Node 22 (el que usa el CI de auditoría).

## Despliegue (Vercel)

Root Directory `web`; variables `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
(nada más). P1 agrega `https://<dominio>/**` a las Redirect URLs de Auth. Detalle en `docs/p3/README.md` §4.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm test` | Pruebas unitarias (Vitest) de `lib/` |
| `npm run lint` | ESLint |
| `npm run build` | Build de producción (también revisa tipos) |

## Cómo funciona la autenticación

1. **Registro** (`app/registro`, Server Action `registrar`): llama a `supabase.auth.signUp` con
   `nombre` en los metadatos. El trigger de la base `alta_creador` crea la fila en `creadores`.
   * Nube ("Confirm email" activo): no hay sesión hasta confirmar; se muestra "Revisa tu correo".
     Al confirmar, `auditoria_al_confirmar_correo` enlaza la cuenta con un creador precargado del
     mismo correo (por ejemplo, el que creó el RSS).
   * Local (confirmación desactivada): la sesión se crea al momento y se entra directo al panel.
2. **Confirmación** (`app/auth/confirmar/route.ts`): acepta `?token_hash=&type=` (`verifyOtp`) o
   `?code=` (PKCE, `exchangeCodeForSession`). Redirige con un `Location` **relativo**, para no cambiar de host.
3. **Inicio de sesión** (`app/ingresar`, Server Action `ingresar`): `signInWithPassword` y redirección
   a `?next=`, que antes pasa por `rutaSegura()` para evitar redirecciones abiertas.
4. **Cierre de sesión** (Server Action `salir`): `signOut({ scope: "local" })`, que solo cierra este navegador.
5. **Sesión en cookies**: `@supabase/ssr` guarda la sesión en cookies. `proxy.ts` (el antiguo
   middleware) corre antes de cada página, **renueva el token** si venció (`getClaims()`) y:
   * sin sesión en `/panel/*` → `/ingresar?next=...`
   * con sesión en `/ingresar` o `/registro` → `/panel`
6. **Defensa en profundidad**: `app/panel/layout.tsx` vuelve a comprobar la sesión en el servidor.

## Identificar al creador: `obtenerTitular()`

`lib/titular.ts`. Lee `creadores` con el JWT del creador. La RLS ("creador ve su perfil":
`user_id = auth.uid()`) solo devuelve su propia fila. **Nunca** se usa un id que venga del
navegador. Resultados posibles: `sin_sesion`, `sin_titular` (cuenta sin fila de creador) u `ok`.
`requerirTitular()` es la variante que usan las páginas que necesitan al titular, sí o sí.

## Obras y perfil (Etapa 2)

| Acción | Cómo se hace | Quién garantiza la seguridad |
|---|---|---|
| Ver obras | `select` con `COLUMNAS_OBRAS` | RLS "creador ve sus obras" |
| Registrar obra | El **navegador** llama a `POST /functions/v1/obras` con `supabase.functions.invoke` (JWT del creador). Archivo (multipart, ≤ 20 MB), texto o URL. Nunca envía `creador_id`. | `/obras` (P1) toma el creador de la sesión; calcula hash, sello y fragmentos |
| Editar título, regla, precio, tema e idioma | Server Action `guardarObra` → `update` con la sesión | RLS + `grant update (titulo, regla, precio_por_consulta, tema, idioma, estado)` + check `obra_de_pago_con_precio` |
| Retirar / volver a publicar | Server Action `cambiarEstado` | Trigger `obras_transiciones_estado` (P1): solo `lista ↔ retirada` |
| Editar perfil | Server Action `guardarPerfil`; el id sale de `obtenerTitular()` | RLS + `grant update (nombre, bio, rss_url, regla_por_defecto, precio_por_defecto)` |

Por qué el archivo no pasa por el servidor de Next: las Server Actions aceptan por defecto cuerpos de
1 MB, y reenviar 20 MB solo duplicaría el tráfico. La Edge Function ya autentica y valida.

Reglas de precio (iguales a `/obras`): una obra `de_pago` necesita precio > 0; `libre` y `prohibido`
se guardan con precio 0. Hasta 4 decimales (`numeric(10,4)`). En el perfil, si la regla por defecto es
`de_pago`, el precio por defecto debe ser > 0; si no, las obras que entren por RSS fallarían en `/obras`.

Los formularios de edición usan `useAccionFormulario` (`components/usar-accion.ts`), que envía a la
Server Action sin que React 19 reinicie el formulario: si hay un error, no se pierde lo escrito.

### Comportamiento de `/obras` (P1)

El problema de CPU que dejaba obras atascadas en `procesando`
([`docs/p3/reporte-p1-obras-procesando.md`](../docs/p3/reporte-p1-obras-procesando.md)) lo corrigió P1
(commit `1a17457`, migración `20261211000300_ingesta_robusta.sql`):

* La obra queda **lista** al instante; los embeddings se calculan en segundo plano y, si algo se corta,
  los termina el cron `obras_reindexar`. `/consulta` la encuentra en 1 o 2 minutos: la ficha de una
  obra recién subida lo avisa (`?nueva=1`, cuando `/obras` responde `fragmentos_sin_embedding > 0`).
* Volver a subir una obra en `error`, o atascada más de 10 minutos en `procesando`, **reemplaza** el
  registro fallido. El panel ya no pide evitar la resubida y usa el mismo umbral (`MINUTOS_ATASCADA = 10`).
* `url_no_soportada` (422): redes sociales y plataformas de video. El panel lo explica y sugiere un
  artículo público o subir el archivo. `rss_url` solo acepta `http(s)://` también en la base.

El panel sigue enlazando a la obra existente con `obra_duplicada` y mostrando `obras.error`.

## Consultas e ingresos (Etapa 3)

**Consultas** (`/panel/consultas`): historial paginado (25 por página, `range` + `count`) con filtros
por obra y resultado, validados contra listas cerradas (`lib/consultas.ts`). Solo lee
`COLUMNAS_CONSULTAS`: nunca la pregunta, el comprador ni la llave (decisión de P2).

| `resultado` / `pagada` | Se muestra como | ¿Es ingreso? |
|---|---|---|
| `respondida` + `pagada = true` | Cobrada | Sí |
| `respondida` + `pagada = false` | Libre | No |
| `pago_requerido` | Pago requerido (precio tachado) | No: la IA no pagó |
| `prohibida` / `error` | Bloqueada / Error | No |

**Ingresos** (`/panel/ingresos`, `lib/ingresos.ts`):
* **Regla de ingreso** (confirmada por P2): `resultado = 'respondida' AND pagada = true`, sumando `costo`.
* **Dinero en enteros** de diezmilésimas de USD (`0.02` → `200`): `costo` es `numeric(10,4)`, así que
  las sumas son exactas. La comisión es `round(total × pct / 100, 4)` con aritmética entera, el mismo
  redondeo que hará SQL en el reparto (Etapa 4); `neto = total − comisión`.
* **Meses** en `America/Mexico_City` (decisión provisional del equipo). Sin horario de verano desde
  2022: desfase fijo −06:00.
* Cada mes se muestra **liquidado** (montos de su fila en `pagos`) o **estimado** (calculado desde
  `consultas`). La comisión estimada es la de la última liquidación o 15 (el valor por defecto de `pagos.comision_pct`).
* Las consultas cobradas se leen en páginas de 1000 (límite `max_rows` de PostgREST).

Probar en local con datos vivos (`/consulta` de P2; en local la pasarela exige un JWT, así que se
agrega la llave **anon** pública):

```bash
eval "$(npx supabase status -o env | grep ^ANON_KEY=)"
curl -X POST http://127.0.0.1:54321/functions/v1/consulta \
  -H "x-api-key: eco_test_demo_0000000000000000" -H "Authorization: Bearer $ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"pregunta":"…","aceptar_pago":true,"precio_maximo":1}'
```

Ojo: las obras del seed no tienen embeddings en local, así que `/consulta` no las encuentra. Usa una
obra registrada desde el panel (corta, ver «Fallos de `/obras`»).

## Auditoría (Etapa 5)

`/panel/auditoria` integra el módulo de P4 (`docs/auditoria/informe-contrato.md` y `contexto-para-p3.md`):

* **Consentimiento** (`auditoria_preferencias`, §8 del contrato). Sin fila no se audita (`opt_in`).
  Para activar hay que marcar «Leí el aviso». El aviso es el texto de `docs/auditoria/privacidad.md` §7,
  copiado en `lib/auditoria.ts` y mostrado con la etiqueta **«Borrador. Requiere revisión legal»**.
  La Server Action `cambiarConsentimiento` solo escribe `creador_id` (de la sesión) y `auditoria_activa`.
* **Informe** (`lib/informe.ts`, solo servidor): `GET /functions/v1/informe/v1/{creador}` con el **JWT
  del titular**. Recorre las páginas con `siguiente_cursor` (200 por página, tope 10 páginas). Nunca
  usa `x-eco-ingesta-key`/`INGESTA_SECRET` ni pide `modo=simulado`.
* Se muestran siempre el `resumen` y los `limites[]` completos; los resultados se agrupan por obra
  (primero las que tienen hallazgos), con el p-valor ajustado en notación científica.
* `404 informe_no_disponible` → **«Aún no hay informe de auditoría»**. Otros errores muestran un
  mensaje propio, nunca el del servidor. `lib/auditoria.ts` copia solo los campos conocidos del JSON.
* No se muestra ningún canario. Modo `publicado` (`canarios/nota`) y las opciones de correo/idioma no
  están en el panel todavía.

Probar en local (necesita las funciones con las variables de desarrollo de P4,
`docs/auditoria/como-correr-y-probar.md` §2):

```bash
npx supabase functions serve --no-verify-jwt --env-file supabase/functions/.env   # desde la raíz
```

Para ver un informe con resultados en local hay que generar una corrida (`demo.ts` de P4). Esa corrida
es `simulado` y un titular nunca la ve; para probar la vista se puede relabelar a `real` **solo en la
base local** (se deshace con `npx supabase db reset`).

## Reglas de seguridad del panel

* Solo la llave **publishable**. En `web/` nunca van `service_role`/secret ni `INGESTA_SECRET`.
* Toda lectura usa las listas de `lib/columnas.ts`, nunca `select *`. Una prueba garantiza que ninguna
  lista pida `canario`, `canario_insertado_en`, `pregunta`, `comprador_id`, `api_key_id`, etc.
* `cacheComponents` está desactivado a propósito (`next.config.ts`): toda página que lee la sesión se
  renderiza dinámicamente, sin caché compartida entre usuarios.

## Estructura

```
web/
├── proxy.ts                  refresco de sesión + protección de rutas
├── app/
│   ├── auth/acciones.ts      Server Actions: registrar, ingresar, salir
│   ├── auth/confirmar/       callback del correo
│   ├── ingresar/ registro/   formularios (Client Components con useActionState)
│   └── panel/                layout protegido, resumen, obras, perfil, consultas, ingresos y auditoría
├── components/               Campo, Aviso, insignias, selector de regla, paginación
└── lib/
    ├── supabase/             clientes navegador/servidor, entorno y sesión del proxy
    ├── titular.ts            obtenerTitular()
    ├── columnas.ts           columnas permitidas por tabla
    ├── obras.ts perfil.ts ingesta.ts       reglas de negocio de obras, perfil y /obras
    ├── consultas.ts ingresos.ts            historial, regla de ingreso, comisión y meses
    ├── auditoria.ts informe.ts             contrato de /informe (P4), aviso de consentimiento
    ├── errores-bd.ts formato.ts            mensajes de error y formato es-MX
    ├── rutas.ts errores.ts validacion.ts   funciones puras (con pruebas *.test.ts)
```

## Estado por etapas

| Etapa | Contenido | Estado |
|---|---|---|
| 1 | Next.js + Auth + estructura del panel | ✅ |
| 2 | Obras, reglas y perfil | ✅ |
| 3 | Consultas e ingresos | ✅ |
| 4 | Reparto de pagos (migración SQL + pg_cron, PR a P1): ver [`docs/p3/pagos-reparto.md`](../docs/p3/pagos-reparto.md) | ✅ fusionado en `main` (PR #2) |
| 5 | Auditoría (P4) | ✅ |
| 6 | Documentación ([`docs/p3/README.md`](../docs/p3/README.md)) | ✅ |
