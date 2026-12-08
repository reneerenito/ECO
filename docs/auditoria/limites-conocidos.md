# Límites conocidos

Estado al cierre de la rama `p4/auditoria`. Para los límites de la metodología (reproducción literal, paráfrasis, etc.)
ver [metodologia.md](metodologia.md) §12.

## 1. Validación y entorno

| Límite | Detalle |
|---|---|
| Modo `real` con proveedores externos **no ejecutado** | Ninguna corrida ha llamado a proveedores reales. Los adaptadores (`clientes/openai_compatible.ts`, `anthropic.ts`, `gemini.ts`) solo se probaron con HTTP simulado. Faltan verificar precios, ids de modelo y términos de uso, y anotarlos en `auditoria_modelos.nota`. La demo y las pruebas usan `eco-mock/mock-1`. |
| Confirmación de correo pendiente de activar | La migración `20261210001000_auditoria_alta_creador.sql` evita que alguien tome un titular precargado sin confirmar su correo, pero solo funciona si el proyecto de Supabase exige confirmación. Hay que activarla en el panel (Authentication, correo). Si el proyecto no la exige, el correo queda marcado como confirmado al registrarse y la protección no actúa. |
| Posible deprecación de `gte-small` | `supabase/functions/_shared/embeddings.ts` (P1) usa `gte-small` del Edge Runtime, y el sembrador lo importa sin editarlo. Si Supabase lo retira, la siembra falla con `embeber`. Habría que pedir a P1 otro modelo con 384 dimensiones o recalcular los vectores. |
| `/obras/reindexar` falla con lotes grandes en local | Con `limite=50` el worker se agota (`WorkerResourceExhausted`); con `limite=3` funciona. Es código de P1 y no se tocó. Afecta al plan B de la siembra cuando `embeber` falla. |
| Las pruebas de BD requieren una base recién reseteada | Suponen que no hay otros titulares con consentimiento ni otros modelos activos. La demo y `probar_n8n.sh` dejan datos; hay que correr `supabase db reset` antes de las pruebas. |
| `obras.canario` lo puede leer el titular | RLS de P1 da `select` de todas sus columnas. Es intencional (el titular ve su canario), pero un tercero con acceso a su cuenta lo vería. |

## 2. Tareas no hechas

| Tarea | Qué aportaría |
|---|---|
| T21 Observabilidad y alertas | Vista `auditoria_metricas`, alertas de los cuatro tipos, endpoints de alertas y el workflow `auditoria_alertas.json`. Incluye la prueba que exige cero secretos, texto de obra o correos en los logs. Hoy `auditoria_metricas` no existe y responde 404. |
| T22 Correo mensual | Envío del informe por correo con token de baja HMAC, `GET /auditoria/baja`, un único envío por titular, periodo y modo, y reintentos. Sin esto, el informe solo se consulta por `/informe`. Depende de T21. |
| T24 Retención | `auditoria_purgar_retencion` y su cron: borrar prompt y respuesta de sondeos viejos conservando hashes (R7.8). Sin ella, el texto de respuestas se acumula. |
| T28 Reanudación y Holm a escala | Prueba que aborta un lote a la mitad y compara Holm en SQL con 5000 pruebas contra `holmEnMemoria`. Hoy Holm está probado con referencias y lotes pequeños. |
| T29 Prueba de carga | 200 titulares con 1 a 10 obras: tiempo, costo y aislamiento. No hay cifras de escala. |
| T30 Contrato contra openapi | Validar las respuestas de `/informe` contra `docs/openapi.yaml` y correr `redocly lint`. Hoy el contrato está documentado a mano. |
| T31 Integración continua | `.github/workflows/auditoria.yml` con la búsqueda de ids o correos del seed en el código. Hoy las pruebas se corren a mano. |
| T33 Prueba difusa (extensión) | Sondeo `continuacion` con p-valor por permutación, para detectar reproducción parcial de obras `libre`. |
| T34 Modo `publicado` (extensión) | Nota de instrucciones y `GET /auditoria/canarios/nota/{obra}` para que el titular publique el canario por su cuenta. |
| T35 Endpoint de métricas (extensión) | Lectura de `auditoria_metricas` con llave. Depende de T21. |

También sin hacer de T32: `operacion.md`, `privacidad.md` y las filas de `auditoria_*` en `docs/contratos.md`. La
privacidad (borrador de aviso, subencargados, revisión legal) y las decisiones D1 a D8 siguen abiertas.
