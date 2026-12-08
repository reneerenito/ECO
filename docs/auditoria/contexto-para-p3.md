# Contexto para el panel y el reparto (P3) · módulo de auditoría

Documentos del módulo: [README.md](README.md) (índice), [metodologia.md](metodologia.md), [operacion.md](operacion.md),
[privacidad.md](privacidad.md), [como-correr-y-probar.md](como-correr-y-probar.md), [informe-contrato.md](informe-contrato.md),
[contexto-para-p3.md](contexto-para-p3.md), [limites-conocidos.md](limites-conocidos.md) y
[cambios-en-otros-modulos.md](cambios-en-otros-modulos.md).

Documento autocontenido. Describe lo que el módulo de auditoría (Persona 4) expone y lo que asume del
panel del titular y del reparto de pagos. Es contexto y contrato, no una lista de órdenes: cómo
construir el panel lo decide su dueño.

Glosario mínimo:

* **Titular:** fila de `public.creadores`. Su id es `creadores.id`. El usuario de Supabase Auth se
  enlaza con `creadores.user_id`.
* **Canario:** marca única que la auditoría anexa a un fragmento de la copia de la obra que sirve ECO.
* **Corrida:** ejecución mensual de la auditoría, en modo `real` (modelos externos) o `simulado`
  (modelo falso, para validar y hacer demos).
* **Operador:** quien administra ECO con la llave de servidor `x-eco-ingesta-key`.

## 1. Estado de cada pieza

Al cerrar cada tarea, se actualiza esta tabla.

| Pieza | Estado | Tarea | Quién la usa |
|---|---|---|---|
| Tabla `auditoria_preferencias` (activar o desactivar con la sesión del titular) | **implementado** | T1 | Panel, con JWT |
| Tabla `auditoria_resultados` (lectura directa con la sesión del titular) | **implementado** (vacía hasta la primera corrida `real` publicada) | T1 | Panel, con JWT |
| `GET /functions/v1/informe/v1/{creador}` | **implementado** | T11 | Panel, con JWT o desde su servidor |
| `GET /functions/v1/informe/{creador}` (alias temporal) | **implementado** | T11 | Igual que la anterior |
| `POST /functions/v1/auditoria/creadores/{id}/borrar` | **implementado** | T23 | Operador |
| `GET /functions/v1/auditoria/baja?t=...` (enlace de baja del correo) | **implementado** | T22 | Titular, desde el correo |
| `GET /functions/v1/auditoria/canarios/nota/{obra}` (modo `publicado`) | **implementado** | T34 (extensión) | Panel, con JWT |
| `GET /functions/v1/auditoria/corridas/{id}` y `.../metricas` | **implementado** | T10d, T35 | Vista del operador, con `x-eco-ingesta-key` (§8.1) |
| `GET /functions/v1/auditoria/alertas/pendientes` · `POST .../alertas/{id}/atendida` | **implementado** | T21 | n8n y vista del operador |
| `POST /functions/v1/auditoria/envios/lote` · `POST .../envios/{id}/resultado` | **implementado** | T22 | Solo el workflow de correo de n8n |
| Correo mensual con el informe (`n8n/auditoria/auditoria_correo.json`) | **implementado** | T22 | El titular lo recibe si tiene correo y `correo_activo` |

## 2. Contrato del informe

El contrato completo, con JSON de ejemplo, errores y paginación, está en
[`informe-contrato.md`](informe-contrato.md). Lo esencial:

* Usar `GET /functions/v1/informe/v1/{creador}` con `Authorization: Bearer <jwt del titular>`.
* Parámetros opcionales: `mes=AAAA-MM`, `idioma`, `limite` y `cursor`.
* Hay que recorrer las páginas hasta que `pagina.siguiente_cursor` sea `null`.
* Los totales (`obras_auditadas`, `detecciones`, `controles`, `cobertura`) valen para todo el
  conjunto, no para la página.
* Siempre hay que mostrar `limites[]` completo y el `resumen`.
* `nivel = sin_hallazgos` no significa que no usaron la obra.
* Con JWT, `modo=simulado` responde 403 `modo_no_permitido` (§9).
* Un titular sin consentimiento, sin obras o nuevo recibe 200 con un `resumen` que lo explica, no 404.
* El 404 `informe_no_disponible` significa que todavía no hay corrida terminada para ese periodo.

## 3. Identificar al titular de la sesión

No hay ids fijos. El titular de la sesión se obtiene con su JWT, y RLS solo devuelve su propia fila:

```ts
const { data: titular } = await supabase.from("creadores").select("id, nombre").single();
const creadorId = titular.id;
```

## 4. Activar o desactivar la auditoría

Está detallado en [`informe-contrato.md` §8](informe-contrato.md#8-activar-o-desactivar-la-auditoría):
columnas, políticas y ejemplos con `upsert` y `update`. Resumen:

```ts
await supabase.from("auditoria_preferencias")
  .upsert({ creador_id: creadorId, auditoria_activa: true }, { onConflict: "creador_id" });
```

* Sin fila, el titular **no** está auditado. El valor por defecto es `opt_in` y es provisional:
  requiere revisión legal o del equipo antes de usar datos de titulares reales.
* El objeto del upsert solo puede llevar `creador_id`, `auditoria_activa`, `correo_activo`,
  `idioma_informe` y `modo_siembra`. Cualquier otra columna da `permission denied`.
* No se puede escribir la fila de otro titular: responde 403 por RLS.
* Antes de activar, el titular debe ver un aviso de qué implica la auditoría: su copia servida lleva
  una marca, y se envía el título de sus obras a proveedores de IA (y, en obras `libre`, hasta 400
  caracteres de texto). El texto del aviso está pendiente de revisión legal.

## 5. Lectura directa de `auditoria_resultados`

Con la sesión del titular se puede leer `public.auditoria_resultados`. El permiso es **por columna**:
un `select *` da `permission denied for table auditoria_resultados` (HTTP 403). Hay que pedir
explícitamente estas columnas, que son las únicas concedidas:

```
id, corrida_id, obra_id, modelo_id, prueba, n_sondeos, k_detecciones,
p_crudo, p_ajustado, nivel, version_metodologia, evaluado_en
```

```ts
const { data } = await supabase
  .from("auditoria_resultados")
  .select("id, corrida_id, obra_id, modelo_id, prueba, n_sondeos, k_detecciones, p_crudo, p_ajustado, nivel, version_metodologia, evaluado_en")
  .order("evaluado_en", { ascending: false });
```

Qué filas devuelve:

* Solo las del titular de la sesión.
* Solo de modo `real`.
* Solo de corridas terminadas y publicadas. Una corrida en curso, cerrada sin publicar, cancelada o
  fallida no aparece, aunque sea suya.
* Ninguna fila `simulado`, nunca.
* Hasta que exista la primera corrida `real` publicada, la consulta devuelve `[]` sin error.

`modelo_id` es un UUID, y el titular no puede leer la tabla de modelos. Para mostrar nombres de modelos,
textos de resumen y límites, se usa `/informe`, que ya trae `modelo`, `resumen` y `limites[]`. La lectura
directa sirve para listados e historiales; el informe, para la vista de detalle.

## 6. No mostrar `obras.canario`

La RLS de `obras` deja que el titular lea **todas** las columnas de sus obras, incluidas `canario` y
`canario_insertado_en`. Esas dos columnas no deben mostrarse en el panel salvo en el modo `publicado`
(endpoint `canarios/nota`, §6.1).

Por qué: si el titular copia el canario y lo publica por su cuenta, una detección ya no distingue entre
su publicación y la copia servida por ECO, y pierde valor como evidencia. No es un secreto frente al
titular (puede leerlo), y la evidencia no depende de que lo desconozca; depende de no difundirlo.

Recomendación práctica: pedir siempre columnas explícitas de `obras`, sin `canario` ni
`canario_insertado_en`:

```ts
supabase.from("obras").select(
  "id, titulo, tipo, origen, url_origen, regla, precio_por_consulta, idioma, tema, estado, num_fragmentos, hash_sha256, sellado_en, publicado_en, creado_en",
);
```

### 6.1 Modo `publicado` (extensión, implementado)

Si el titular pone `modo_siembra = 'publicado'` en `auditoria_preferencias`, la siguiente siembra de una corrida `real`
no toca la copia servida: registra el canario y escribe `obras.canario`. El panel le muestra la nota con:

```ts
const r = await fetch(`${SUPABASE_URL}/functions/v1/auditoria/canarios/nota/${obraId}`, {
  headers: { Authorization: `Bearer ${session.access_token}` },
});
// 200 { obra_id, idioma, canario, nota }   nota: instrucciones en el idioma de la obra, con el canario dentro
// 401 sin JWT válido · 403 la obra no es suya · 404 nota_no_disponible (sin canario publicado) · 400 id inválido
```

Solo el dueño la obtiene; con la llave de ingesta sola responde 401.

## 7. Baja de un titular

| Caso | Quién lo dispara | Qué pasa con los datos de auditoría |
|---|---|---|
| El titular desactiva la auditoría | El titular, desde el panel (§4) | Deja de auditarse desde el siguiente lote y la siguiente siembra retira sus canarios (implementado, T23). Sus resultados publicados se conservan. |
| El titular se da de baja del correo | El titular, con el enlace del correo | `correo_activo = false` (**implementado**, T22). |
| Borrar los datos de auditoría sin borrar al titular | **El operador**, con `POST /functions/v1/auditoria/creadores/{id}/borrar` y `x-eco-ingesta-key` (**implementado**, T23). Si el titular tiene pruebas en una corrida en curso responde 409 `corrida_en_curso` y no borra nada; se repite cuando termine | Retira sus canarios de la copia servida y borra sus preferencias, resultados, sondeos y envíos. |
| Se borra la fila de `creadores` (o de una obra) | Quien administre las cuentas | Todas las tablas `auditoria_*` con `creador_id` u `obra_id` se borran en cascada (`ON DELETE CASCADE`). |

El panel del titular no llama al endpoint de borrado. Si el panel ofrece "eliminar mi cuenta", el
servidor del panel o el operador hace la llamada con la llave de servidor.

## 8. Requisitos multi-titular que asume este módulo

### 8.1 Panel

* Toda consulta del titular va con su sesión (JWT) y se apoya en RLS. El navegador nunca recibe la
  llave `service_role` ni `x-eco-ingesta-key`.
* No hay ids, correos ni nombres fijos en el código del panel. Los datos del seed (creadores y obras
  de ejemplo) son solo para desarrollo.
* El titular se identifica como en §3, nunca por un parámetro que el navegador pueda cambiar. Si una
  ruta del panel lleva `{creador}`, el servidor de `/informe` igual comprueba la propiedad y responde
  403 si no corresponde.
* La **vista del operador** (corridas, costos, alertas, métricas) es otra cosa: vive en el servidor
  del panel o en una herramienta interna, usa la llave de servidor y no se mezcla con la vista del
  titular. Rutas disponibles: `GET /auditoria/corridas/{id}`, `GET /auditoria/corridas/{id}/metricas`,
  `GET /auditoria/alertas/pendientes` y `GET /auditoria/salud` (detalle en `operacion.md`).

### 8.2 Reparto de pagos

* Recorre a **todos** los titulares en lotes (por ejemplo, por `creadores.id` en orden con cursor), sin
  suponer un número pequeño ni ids conocidos.
* Es idempotente: la tabla `pagos` tiene `unique (creador_id, periodo_inicio, periodo_fin)`
  (`pago_periodo_unico`), así que repetir un periodo con `insert ... on conflict` no duplica pagos.
  Reanudar tras un fallo no cobra dos veces.
* La comisión se lee de datos o de configuración y se guarda en `pagos.comision_pct`. Hoy esa columna
  tiene un valor por defecto de 15, pero el porcentaje no está escrito en el código.
* La auditoría no escribe en `pagos` ni en `consultas`, y no afecta al reparto.

## 9. Demo

* Un titular **nunca** ve datos de modo `simulado`: ni la lectura directa (§5) ni `/informe` con su
  JWT se los entregan. Con JWT, `modo=simulado` responde 403.
* Para mostrar una corrida simulada en una demo, el **servidor** del panel (una ruta de servidor o
  una Server Action de Next.js, nunca código del navegador) llama a:
  ```
  GET /functions/v1/informe/v1/{creador}?modo=simulado
  x-eco-ingesta-key: <INGESTA_SECRET>   ← variable de entorno del servidor del panel
  ```
  y entrega al navegador solo el JSON del informe.
* La respuesta trae `rotulo: "SIMULACION"`. El panel muestra ese rótulo de forma visible junto a los
  resultados, para que nadie lo tome como un hallazgo real.
* En producción, el modo simulado está deshabilitado salvo con la bandera `ECO_PERMITIR_SIMULADO=true`
  en el servidor de la auditoría. Sin ella, la llamada anterior responde 400 `modo_no_permitido`.

## 10. Límites que el panel debe comunicar

`limites[]` llega en cada informe en el idioma del titular, y se muestra completo. Resumen:

* Solo detecta reproducción literal.
* No detecta paráfrasis ni un canario borrado.
* No marca hacia atrás lo ya absorbido.
* Es evidencia probabilística y base de negociación, no garantía legal.
* Solo detecta fugas de la copia que sirve ECO.
* Una detección prueba procedencia, no ilegalidad.
* No encontrar nada no prueba que no hayan usado la obra.

Si el servidor tiene la prueba difusa activa, pueden llegar resultados con `prueba: "difusa"`. Su nivel máximo práctico es
`indicio`, y `canario_detectado` es siempre `false` (ver `informe-contrato.md` §4.1).
