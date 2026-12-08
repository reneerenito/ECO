# Límites conocidos

Documentos del módulo: [README.md](README.md) (índice), [metodologia.md](metodologia.md), [operacion.md](operacion.md),
[privacidad.md](privacidad.md), [como-correr-y-probar.md](como-correr-y-probar.md), [informe-contrato.md](informe-contrato.md),
[contexto-para-p3.md](contexto-para-p3.md), [limites-conocidos.md](limites-conocidos.md) y
[cambios-en-otros-modulos.md](cambios-en-otros-modulos.md).

Estado al 2026-12-10, rama `p4/auditoria`. Los límites de la metodología (reproducción literal, paráfrasis, etc.) están en
[metodologia.md](metodologia.md) §12. Operación: [operacion.md](operacion.md). Privacidad: [privacidad.md](privacidad.md).

## 1. Validación y entorno

| Límite | Detalle |
|---|---|
| Modo `real` con proveedores externos **no ejecutado** | Ninguna corrida ha llamado a un proveedor real. Los adaptadores (`supabase/functions/auditoria/clientes/openai_compatible.ts`, `anthropic.ts`, `gemini.ts`) solo se probaron con `fetch` simulado (`pruebas/clientes.test.ts`). Precios, ids de modelo y términos de uso siguen sin verificar y sin anotar en `auditoria_modelos.nota`. La demo usa `eco-mock/mock-1`; las pruebas usan el mock o el cliente `prueba` inyectado. |
| Confirmación de correo pendiente de activar | `supabase/migrations/20261210001000_auditoria_alta_creador.sql` solo enlaza un titular precargado si el correo está confirmado. Hace falta activar *Confirm email* en el proyecto de Supabase (Authentication → Providers → Email). Si no se activa, Supabase marca el correo como confirmado al registrarse y la protección no actúa ([operacion.md](operacion.md) §10). |
| Posible deprecación de `gte-small` | `supabase/functions/_shared/embeddings.ts:15` (P1) crea `new ai.Session("gte-small")`, y el sembrador lo usa sin editarlo. Si Supabase retira ese modelo del Edge Runtime, la siembra servida deja el fragmento con `embedding = null` (no falla) y `/obras/reindexar` tampoco podría recalcularlo. Habría que pedir a P1 otro modelo de 384 dimensiones o recalcular todos los vectores. |
| `/obras/reindexar` falla con lotes grandes en local | `supabase/functions/obras/index.ts:295` (P1) acepta `limite` hasta 50. En local, con `limite=50` el worker se agota (`WorkerResourceExhausted`); con `limite=3` funciona. Es código de P1 y no se tocó. Afecta al plan B de la siembra cuando el embedding falla. |
| Las pruebas de BD requieren una base recién reseteada | Suponen que no hay otros titulares con consentimiento ni otros modelos activos. La demo (`hito_demo.sh`) y `probar_n8n.sh` dejan titulares sintéticos con `auditoria_activa`, el modelo `eco-mock` y corridas, así que hay que correr `supabase db reset` antes de las pruebas ([como-correr-y-probar.md](como-correr-y-probar.md) §7). |
| `obras.canario` lo puede leer el titular | `supabase/migrations/20261201000200_rls.sql:47` (P1) da `select` de todas las columnas de sus obras. Es intencional, pero un tercero con acceso a su cuenta lo vería, y si el titular lo republica una detección deja de distinguir su copia de la de ECO. El panel no debe mostrarlo ([contexto-para-p3.md](contexto-para-p3.md) §6). |

## 2. Tareas que no se pudieron cerrar

| Tarea | Qué falta | Motivo |
|---|---|---|
| T31 Integración continua | Que `.github/workflows/auditoria.yml` pase en GitHub | No hice push de `p4/auditoria`: es una acción sobre el repositorio compartido y requiere aprobación. Todos sus pasos pasan en local (tasks.md T31), pero ningún runner de GitHub ejecutó el YAML. |

Todas las demás tareas de los bloques NUCLEO y EXTENSION (T21 a T35) están cerradas en `tasks.md`, con sus notas de
cierre. Quedan sin hacer las de FUTURO (T36): buscar el secreto en buscadores web, variar las plantillas de anclaje por
obra, monitor externo o tablero de métricas, y el uso de `auditar_prohibidas`.

## 3. Límites de lo implementado

| Límite | Detalle |
|---|---|
| El cron de retención usa 90 días fijos | `supabase/migrations/20261210001300_auditoria_cron.sql:21` programa `auditoria_purgar_retencion(90)`. El cron corre en Postgres y no ve `AUDITORIA_RETENCION_DIAS`. Si D3 decide otro plazo, hay que reprogramarlo o llamar a `POST /auditoria/retencion/purgar` ([operacion.md](operacion.md) §9). |
| El p-valor de la prueba difusa es aproximado | Las continuaciones de otras obras no son intercambiables en sentido estricto con la de la obra. Además, con N = 99 el p mínimo es 0,01 y, tras Holm, la prueba difusa llega como mucho a `indicio` con alfa = 0,01. Está apagada por defecto (`AUDITORIA_PRUEBA_DIFUSA=false`). El Monte Carlo (`pruebas/difusa.test.ts`) usa textos sintéticos, no texto real. |
| La prueba difusa no se probó a escala | `supabase/functions/auditoria/fases/evaluar.ts:25` (`continuacionesDelIdioma`) recorre todas las obras listas del idioma una vez por lote de evaluación (500 pruebas). Con miles de obras puede ser lento; la prueba de carga (T29) corre con la extensión apagada. |
| El mock no reproduce continuaciones | `clientes/mock.ts` solo emite secretos. La prueba difusa de punta a punta (`pruebas_bd/difusa.bd.test.ts`) usa un cliente de prueba que devuelve la continuación real; la demo no muestra resultados difusos. |
| La prueba de carga no mide latencia real | `pruebas_bd/carga.bd.test.ts` con 200 titulares tarda unos 13 s porque el mock no tiene latencia de red. Con proveedores reales el tiempo lo domina cada llamada, y no está medido ([como-correr-y-probar.md](como-correr-y-probar.md) §3). |
| El correo del operador en modo simulado no usa plantilla para el resumen | `supabase/functions/auditoria/envios.ts:300` arma esa línea en español en el código. Solo la recibe el operador; el correo de los titulares sale entero de `auditoria_plantillas`. |
| Tolerancia en la comparación con alfa | `supabase/functions/auditoria/estadistica.ts:202` (`TOLERANCIA_LOG = 1e-9`). Postgres devuelve los logaritmos guardados con 15 cifras; sin el margen, un p igual a alfa quedaba por encima. El margen equivale a un cambio relativo de 1e-9 en p y no cambia ningún resultado de la binomial exacta, cuyos p son del orden de 1e-21 o iguales a 1. |
| Avisos de redocly en `docs/openapi.yaml` | `deno task contrato:lint` da 0 errores y 11 avisos (falta `operationId`, descripción de tags, respuestas 4xx y `info.license`). Es un archivo compartido con P1 y P2 y no lo edité. |
| Modo `publicado` | El canario publicado solo recibe el sondeo `recuerdo`. Una detección prueba que el modelo vio la copia que publicó el titular, no la de ECO. |

## 4. Decisiones abiertas

Las decisiones D1 a D8 (consentimiento por defecto, obras `prohibido`, retención, términos de los proveedores, base
legal y aviso, proveedor SMTP y texto de obra hacia proveedores) siguen con su valor provisional. El borrador de aviso y
términos no tiene revisión legal. Detalle en [privacidad.md](privacidad.md) §6 y §7.
