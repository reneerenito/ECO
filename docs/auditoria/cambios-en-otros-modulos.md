# Cambios en otros módulos (Persona 4)

Documentos del módulo: [README.md](README.md) (índice), [metodologia.md](metodologia.md), [operacion.md](operacion.md),
[privacidad.md](privacidad.md), [como-correr-y-probar.md](como-correr-y-probar.md), [informe-contrato.md](informe-contrato.md),
[contexto-para-p3.md](contexto-para-p3.md), [limites-conocidos.md](limites-conocidos.md) y
[cambios-en-otros-modulos.md](cambios-en-otros-modulos.md).

Este documento registra todo lo que el módulo de auditoría cambia en archivos o tablas de P1 o P2.

* **Cambios de archivos** de otro módulo: van en un commit aparte con el mensaje
  "p4: cambio en modulo ajeno".
* **Escrituras de datos** en tablas de otro módulo: no cambian ningún archivo ajeno. Se hacen desde
  funciones SQL propias (`auditoria_*`) y se registran aquí con su alcance exacto.

## Línea base de pruebas de P1 y P2

Comando: `deno test supabase/functions/_shared/ supabase/functions/consulta/`

| Fecha | Momento | Resultado |
|---|---|---|
| 2026-12-08 | T0, antes de cualquier cambio (Deno 2.9.8) | 22 pasan, 0 fallan |
| 2026-12-08 | T7, antes de las escrituras en `fragmentos` y `obras` | 22 pasan, 0 fallan |
| 2026-12-08 | T7, después | 22 pasan, 0 fallan |
| 2026-12-09 | T26, antes de reemplazar `alta_creador` | 22 pasan, 0 fallan |
| 2026-12-09 | T26, después | 22 pasan, 0 fallan |
| 2026-12-10 | Cierre de T21 a T35, cada tarea | 22 pasan, 0 fallan |
| 2026-12-10 | Antes y después de editar `docs/contratos.md` | 22 pasan, 0 fallan |

## Escrituras de datos en tablas de P1

| Desde | Tabla y columnas | Qué escribe | Cuándo | Por qué | Cómo revertir |
|---|---|---|---|---|---|
| T7 · `auditoria_siembra_aplicar` | `fragmentos.contenido`, `fragmentos.embedding` (1 fragmento por obra) | Anexa `"\n\n" + texto del canario` al final del contenido y reemplaza el embedding por el del contenido nuevo. Si el embedding falla, lo deja en `null`. `fts` es columna generada y se recalcula sola. | Al sembrar una obra de un titular con la auditoría activa. | El canario debe viajar en la copia que sirve ECO (design §7.2) sin tocar el original ni `obras.hash_sha256`. | `auditoria_retiro_preparar` y `auditoria_retiro_aplicar`, o `SembradorFragmentos.retirar(obra_id)`: quitan el sufijo y verifican que el SHA-256 del contenido restaurado sea igual al guardado en `auditoria_canarios.hash_contenido_anterior`. |
| T7 · `auditoria_siembra_aplicar` | `obras.canario`, `obras.canario_insertado_en` | El texto del canario y la fecha. Solo si `canario` estaba vacío o ya era ese mismo texto. | Al sembrar. | Columnas que `docs/contratos.md` asigna a P4. | Las mismas funciones de retiro las vuelven a `null`, solo si `obras.canario` sigue siendo ese texto. |
| T34 · `auditoria_siembra_publicada` | `obras.canario`, `obras.canario_insertado_en` | El texto del canario y la fecha, sin tocar `fragmentos`. Solo si `canario` estaba vacío. | Al sembrar, en una corrida `real`, una obra de un titular con `modo_siembra = 'publicado'`. | Modo `publicado` (design §7.3, R1.13): el titular publica el canario por su cuenta. | `auditoria_retiro_aplicar` (migración 0450) los vuelve a `null`. |
| T23 · `auditoria_borrar_datos_de_creador` | `auditorias` (filas completas) | Borra las filas de `auditorias` que `auditoria_publicar_corrida` creó para los resultados del titular (enlazadas por `auditoria_resultados.auditoria_id`). | Solo cuando el operador pide `POST /auditoria/creadores/{id}/borrar` y el titular no tiene pruebas en una corrida en curso. | R15.7: borrar todos los datos de auditoría del titular; esas filas son resúmenes que escribe este módulo. | No es reversible (es un borrado pedido). Las filas de `auditorias` que no vienen de una publicación de este módulo no se tocan. |

### Garantías

Las garantías están verificadas en `supabase/functions/auditoria/pruebas_bd/siembra.bd.test.ts`.

* No se escribe ninguna otra columna de `obras` ni de `fragmentos`. El trigger de P1
  `obras_actualizado` actualiza `obras.actualizado_en` cuando se escribe `canario`, y ese efecto es
  de P1, no de este módulo.
* **No cambian:**
  * `obras.hash_sha256`, `obras.sellado_en` y `obras.storage_path`;
  * el original en Storage;
  * los demás fragmentos de la obra.
* **Control optimista:** el contenido solo se escribe si su SHA-256 todavía es el registrado al
  preparar la siembra. Si P1 (o cualquiera) cambió el fragmento, no se escribe nada y el resultado
  es `contenido_modificado`.
* **Atomicidad:** cada siembra y cada retiro se ejecutan en una transacción con la obra o el canario
  bloqueados. Una siembra a medias se completa en la siguiente llamada, sin duplicar el sufijo.
* **Permisos:** solo `service_role` ejecuta las funciones de siembra y retiro.
* **Siembra simulada:** `auditoria_siembra_simulada` no escribe en `fragmentos` ni en `obras`.
* **Siembra publicada:** `auditoria_siembra_publicada` no escribe en `fragmentos` (`pruebas_bd/publicado.bd.test.ts`).

### Compatibilidad comprobada con `/obras`, `/obras/reindexar`, `buscar_fragmentos` y `/consulta`

El 2026-12-08, en el stack local con `supabase functions serve --no-verify-jwt`, se usaron datos
sintéticos que se borraron al terminar:

1. Se sembró una obra `libre` de 3 fragmentos con el embedding fallando a propósito. El fragmento
   mediano quedó con el canario y `embedding = null`.
2. `POST /obras/reindexar` (P1) recalculó el embedding del fragmento sembrado: quedaron 0 de 3 sin
   embedding. Detalle: con `limite=50` el worker local falló con `WorkerResourceExhausted`; con
   `limite=3` funcionó.
3. `buscar_fragmentos` (P1, como `service_role`) devolvió el fragmento con el canario al final del
   `contenido`. Sus 11 columnas de salida no incluyen `canario` ni `canario_insertado_en`.
4. `POST /consulta` (P2, con una API key sintética) respondió 200. Entregó el contenido con el
   texto del canario, y su JSON no tiene ninguna clave `canario` ni `canario_insertado_en`.
5. `obras.canario` siguió registrado en la base, y solo ahí.

## Cambios de archivos de otros módulos

| Fecha | Archivo | Dueño | Qué cambia | Por qué | Cómo revertir | Pruebas antes / después |
|---|---|---|---|---|---|---|
| 2026-12-09 | Función `public.alta_creador()` (definida en `supabase/migrations/20261201000100_esquema_inicial.sql`; ese archivo **no se edita**) | P1 | La migración propia `20261210001000_auditoria_alta_creador.sql` la reemplaza: un usuario con `email_confirmed_at` nulo recibe un titular propio sin email y no se enlaza con nadie; con el correo confirmado (al crearse o con el trigger nuevo `auditoria_al_confirmar_correo` en `auth.users`) se enlaza al titular precargado con ese email si no tiene usuario y el titular propio no tiene obras. Funciones nuevas: `auditoria_enlazar_creador_confirmado` y `auditoria_al_confirmar_correo`, solo `service_role`. | Con la versión original, quien se registrara con el email de un titular precargado tomaba sus obras sin confirmar el correo (design §16, R19). | La definición original está copiada en el encabezado de la migración, con los `drop trigger` y `drop function`. | 22/22 antes y 22/22 después; `alta_creador.bd.test.ts` 5/5 |
| 2026-12-10 | `docs/contratos.md` (tabla «Tablas y quién escribe en cada una») | P1 | Agrega 4 filas para las tablas `auditoria_*` y la vista `auditoria_metricas`: quién escribe, quién lee y con qué límites. No cambia ninguna fila existente. | Lo pide T32: que el contrato de datos del equipo liste las tablas del módulo. | Borrar las 4 filas que empiezan con `` `auditoria_ ``. | 22/22 antes y 22/22 después (es solo documentación) |
| 2026-12-10 | `.github/workflows/auditoria.yml` (archivo nuevo en la raíz del repo, fuera de mis carpetas) | Repo (nadie lo tenía) | CI del módulo: solo corre con cambios en las carpetas del módulo, `_shared`, las migraciones, `docs/openapi.yaml` o el propio archivo. No toca código ajeno; las pruebas de P1 y P2 no forman parte del workflow. | T31 (design §18). | Borrar el archivo. | 22/22 antes y después |

Pendiente para P1 y el operador: activar la confirmación de correo en el proyecto (Authentication → Providers → Email →
Confirm email). Sin ella, Supabase marca el correo como confirmado al registrarse y el enlace ocurre igual que antes,
aunque ya solo con el email exacto. Efecto visible para P1: los usuarios de Auth creados sin correo confirmado tienen un
titular con `email = null` hasta que confirmen.
