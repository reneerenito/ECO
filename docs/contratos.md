# Contratos de datos (dueña: Persona 1)

Este documento explica qué puede usar cada módulo de la base de datos. Si necesitas un cambio en
una tabla, ábrelo como PR o issue para la Persona 1; no edites las migraciones.

## Tablas y quién escribe en cada una

| Tabla | La escribe | La leen | Notas |
|---|---|---|---|
| `creadores` | Trigger de Auth (alta), P3 (perfil) | Todos | `user_id` es null en creadores de prueba. Un usuario nuevo se enlaza con el creador precargado de su mismo email **solo cuando confirma su correo** (migración `20261210001000` de P4). `rss_url` solo acepta `http://` o `https://`. |
| `obras` | **P1** (`POST /obras`) · P3 (solo `regla`, `precio_por_consulta`, `titulo`, `tema`, `idioma`, `estado`) · P4 (solo `canario`, `canario_insertado_en`) | Todos | `hash_sha256` + `sellado_en` = prueba de autoría. Con la sesión del creador, `estado` solo puede ir de `lista` a `retirada` y de vuelta (migración `20261211000100`). |
| `fragmentos` | **P1** | P2 vía `buscar_fragmentos` | `embedding` es `vector(384)` (gte-small). Se calcula después de registrar la obra; mientras es `null`, `/consulta` no devuelve ese fragmento si la pregunta trae embedding. |
| `compradores` | P2 | P2, P3 | Solo service_role. |
| `api_keys` | P2 | P2 | Guarda `key_hash` = SHA-256 hex de la llave. Nunca la llave en claro. |
| `consultas` | P2 | P3, P4 | Una fila por obra usada en cada llamada; `solicitud_id` las agrupa. |
| `pagos` | P3 (funciones `pagos_liquidar_*` y pg_cron `pagos_reparto_mensual`) | P3 | `comision_pct` por defecto 15. Detalle en [docs/p3/pagos-reparto.md](p3/pagos-reparto.md). |
| `auditorias` | P4 | P3, P4 | `umbral` se fija antes de medir. |
| `auditoria_preferencias` | P3 (con la sesión del titular: solo `creador_id`, `auditoria_activa`, `correo_activo`, `idioma_informe`, `modo_siembra`, y solo su fila) · P4 | P3, P4 | Consentimiento y correo del titular. Sin fila no se audita (`opt_in`). Detalle en `docs/auditoria/informe-contrato.md` §8. |
| `auditoria_resultados` | P4 | P3 (con la sesión del titular, columnas explícitas, solo modo `real` y corridas publicadas) · P4 | Una fila por prueba (obra, modelo). Detalle en `docs/auditoria/contexto-para-p3.md` §5. |
| `auditoria_modelos`, `auditoria_corridas`, `auditoria_canarios`, `auditoria_sondeos`, `auditoria_envios`, `auditoria_alertas`, `auditoria_plantillas` | P4 | P4 | Solo `service_role`: `anon` y `authenticated` no tienen acceso. Guardan secretos de canarios, prompts y respuestas. |
| `auditoria_metricas` (vista) | — | P4 | Solo `service_role`. La expone `GET /auditoria/corridas/{id}/metricas` con `x-eco-ingesta-key`. |

Las Edge Functions usan la llave `service_role`, que se salta RLS. El panel (P3) usa la sesión del
creador, y RLS solo le deja ver lo suyo.

## Valores de los enums

* `regla_obra`: `libre`, `de_pago`, `prohibido`
* `estado_obra`: `procesando`, `lista`, `error`, `retirada`
* `resultado_consulta`: `respondida`, `pago_requerido`, `prohibida`, `error`
* `estado_pago`: `pendiente`, `pagado`, `cancelado`
* `tipo_obra`: `texto`, `audio`, `video`, `imagen`

## `buscar_fragmentos` (P1 → P2)

```sql
buscar_fragmentos(
  pregunta           text,
  n                  integer default 5,         -- máximo 50
  pregunta_embedding vector(384) default null,  -- opcional, mejora mucho el resultado
  solo_obra          uuid default null          -- opcional, para buscar dentro de una obra
)
returns table (fragmento_id, obra_id, creador_id, autor, titulo, url_origen,
               contenido, regla, precio_por_consulta, similitud, puntaje)
```

Garantías:
* Solo devuelve obras en estado `lista`.
* **Nunca** devuelve obras `prohibido`.
* Devuelve `regla` y `precio_por_consulta`; decidir si se cobra (402) es trabajo de `/consulta`.
* Solo la puede ejecutar `service_role` (anon y authenticated reciben "permission denied").
* Sin embedding funciona solo con búsqueda de texto en español. Con embedding combina ambas (RRF).

Uso desde la Edge Function `/consulta` (Persona 2):

```ts
import { embeber, comoVector } from "../_shared/embeddings.ts"; // el MISMO modelo que usa /obras

const vector = await embeber(pregunta);
const { data, error } = await supabase.rpc("buscar_fragmentos", {
  pregunta,
  n: 5,
  pregunta_embedding: comoVector(vector),
});
```

## Datos de prueba fijos (seed)

| Qué | ID |
|---|---|
| Ana Morales (creadora demo, `ana@ejemplo.com`) | `a0000000-0000-4000-8000-000000000001` |
| Beto Ramírez | `a0000000-0000-4000-8000-000000000002` |
| Obra de pago: fondo de emergencia | `b0000000-0000-4000-8000-000000000001` |
| Obra de pago: Afores | `b0000000-0000-4000-8000-000000000002` |
| Obra libre: resumen fondo | `b0000000-0000-4000-8000-000000000003` |
| Obra libre: resumen Afore | `b0000000-0000-4000-8000-000000000004` |
| Obra prohibida | `b0000000-0000-4000-8000-000000000005` |
| Obra de pago de Beto: CETES | `b0000000-0000-4000-8000-000000000006` |
| Comprador FinApp Demo | `c0000000-0000-4000-8000-000000000001` |
| API key de prueba (en claro) | `eco_test_demo_0000000000000000` |

Para enlazar a Ana con una cuenta real: cámbiale el correo a uno que alguien del equipo pueda abrir
(`update creadores set email = '…' where id = 'a0000000-0000-4000-8000-000000000001';`), regístrate en el
panel con ese correo y confírmalo. `ana@ejemplo.com` no se puede confirmar.

El pago de octubre de 2026 del seed es solo un ejemplo para el panel: no tiene consultas que lo respalden.

## `POST /obras` (P1): comportamiento que deben conocer P2 y P3

* **Responde antes de calcular embeddings.** La obra queda `lista` con sus fragmentos; los embeddings
  se calculan en segundo plano y lo pendiente lo termina `POST /obras/reindexar`, que pg_cron
  (`obras_reindexar`) llama cada minuto mientras haya fragmentos sin embedding. La respuesta trae
  `fragmentos_sin_embedding` y una advertencia. Una obra recién subida aparece en `/consulta` en 1 o 2
  minutos.
* **Volver a subir una obra fallida.** Si ya existe la misma obra (mismo hash o `guid_rss`) en `error`,
  o atascada en `procesando` más de 10 minutos, `/obras` la reemplaza en lugar de responder 409.
* **URLs no soportadas.** Redes sociales y plataformas de video (Facebook, Instagram, X, TikTok,
  YouTube, Twitch, LinkedIn, Vimeo, Spotify…) responden `422 url_no_soportada`. Su HTML no trae la obra.
* **Sin texto.** Si no se pudo extraer texto, la obra queda en `error` con un mensaje en `obras.error`
  que depende del origen (URL, PDF u otro).
* **Autenticación.** Con `Authorization: Bearer <JWT del creador>` el creador sale del token y se
  ignora `creador_id`. Con `x-eco-ingesta-key` hay que mandar `creador_id`.

## Reparto de pagos (P3)

* Ingreso = filas de `consultas` con `resultado = 'respondida'` y `pagada = true` (regla de P2).
* `pagos_liquidar_periodo(inicio, fin, comision_pct = 15, zona = 'America/Mexico_City')` liquida un
  periodo cerrado; `pagos_marcar_pagados_simulado(inicio, fin)` lo marca pagado (ledger simulado).
* pg_cron `pagos_reparto_mensual` liquida el mes anterior el día 1 a las 06:15 UTC.
* Solo `service_role` puede ejecutarlas. Detalle: [docs/p3/pagos-reparto.md](p3/pagos-reparto.md).

## Trabajos de pg_cron

| Trabajo | Horario (UTC) | Dueño | Qué hace |
|---|---|---|---|
| `obras_reindexar` | cada minuto, solo si hay pendientes | P1 | Llama a `POST /obras/reindexar`. Lee la URL y la llave de Vault (`eco_base_url`, `eco_ingesta_secret`). |
| `pagos_reparto_mensual` | `15 6 1 * *` | P3 | Liquida el mes anterior en `pagos`. |
| `auditoria_purgar_retencion` | `17 3 * * *` | P4 | Purga datos de auditoría vencidos. |

## Cómo pedir un cambio de esquema

1. Abre un issue o PR describiendo la columna o tabla y para qué la necesitas.
2. La Persona 1 escribe la migración nueva (nunca se edita una migración ya publicada).
3. Aviso en el chat del equipo antes de aplicarla en el proyecto compartido.
