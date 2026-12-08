# Contrato · `GET /informe/v1/{creador}` (auditoría, Persona 4)

Documentos del módulo: [README.md](README.md) (índice), [metodologia.md](metodologia.md), [operacion.md](operacion.md),
[privacidad.md](privacidad.md), [como-correr-y-probar.md](como-correr-y-probar.md), [informe-contrato.md](informe-contrato.md),
[contexto-para-p3.md](contexto-para-p3.md), [limites-conocidos.md](limites-conocidos.md) y
[cambios-en-otros-modulos.md](cambios-en-otros-modulos.md).

| | |
|---|---|
| Versión del contrato | `1.0` |
| Versión de metodología | `1.2.0` (cada informe trae la de su corrida en `version_metodologia`) |
| Estado del endpoint | **implementado** (tarea T11, `supabase/functions/informe`). |
| Retrocompatibilidad | Conserva todos los campos de la propuesta mínima de `docs/openapi.yaml`: `creador_id`, `periodo`, `modelos_sondeados`, `obras_auditadas`, `detecciones`, `umbral`, y en `resultados[]`: `obra_id`, `modelo`, `canario_detectado`, `p_valor`. Lo demás es nuevo y solo agrega. |

El informe resume, para un titular (un creador), los resultados de una corrida de auditoría. Una
corrida sondea varios modelos de IA en busca de los canarios sembrados en las obras del titular, y
evalúa cada par (obra, modelo) con una prueba estadística preregistrada.

## 1. Rutas

```
GET {SUPABASE_URL}/functions/v1/informe/v1/{creador}   ← ruta versionada (usar esta)
GET {SUPABASE_URL}/functions/v1/informe/{creador}      ← alias temporal
```

El alias responde lo mismo, con estas cabeceras adicionales:

```
Deprecation: true
Link: </functions/v1/informe/v1/{creador}>; rel="successor-version"
```

## 2. Autenticación

Hay que usar una de estas dos formas:

| Cabecera | Quién la usa | Regla |
|---|---|---|
| `Authorization: Bearer <jwt>` | Panel, con la sesión del titular | El usuario del JWT debe ser dueño de `{creador}` (`creadores.user_id = auth.uid()`). Si no lo es: 403. Con JWT nunca se puede pedir `modo=simulado`: 403. |
| `x-eco-ingesta-key: <INGESTA_SECRET>` | n8n, scripts y el **servidor** del panel | Puede pedir el informe de cualquier titular, en cualquier modo. Esta llave nunca debe llegar al navegador. |

La función se despliega con `--no-verify-jwt`, como `/consulta`, porque acepta las dos formas. La
propiedad del titular se comprueba en el código.

## 3. Parámetros

| Parámetro | Dónde | Obligatorio | Valores | Defecto |
|---|---|---|---|---|
| `creador` | ruta | sí | UUID de `creadores.id` | — |
| `mes` | query | no | `AAAA-MM` (mes `01` a `12`) | Periodo más reciente con corrida terminada en ese `modo` |
| `modo` | query | no | `real` \| `simulado` | `real` |
| `idioma` | query | no | `^[a-z]{2}(-[A-Z]{2})?$`, por ejemplo `es`, `en` | Preferencia del titular y, si no tiene, el idioma por defecto del servidor |
| `limite` | query | no | entero de 1 a `INFORME_LIMITE_MAXIMO` | `INFORME_LIMITE_POR_DEFECTO` |
| `cursor` | query | no | valor de `pagina.siguiente_cursor` de la respuesta anterior | primera página |

Valores por defecto del entorno de ejemplo: `INFORME_LIMITE_POR_DEFECTO = 50` e `INFORME_LIMITE_MAXIMO = 200`.

Si el idioma pedido no tiene plantillas, se responde en el idioma por defecto y el campo `idioma`
de la respuesta lo indica.

## 4. Respuesta 200

```json
{
  "version_contrato": "1.0",
  "creador_id": "2f6c1a7e-8d1b-4c55-9a0e-6c1d2b3e4f50",
  "periodo": "2026-12",
  "modo": "real",
  "rotulo": null,
  "auditoria_activa": true,
  "idioma": "es",
  "estado_corrida": "completada",
  "modelos_sondeados": ["proveedor_a/modelo-x", "proveedor_b/modelo-y"],
  "obras_auditadas": 3,
  "detecciones": 0,
  "umbral": 0.01,
  "alfa": 0.01,
  "correccion": "holm",
  "controles": {
    "negativos_total": 6,
    "negativos_con_deteccion": 0,
    "positivos_total": 2,
    "positivos_detectados": 2,
    "modelos_invalidos": []
  },
  "cobertura": {
    "obras_elegibles": 7,
    "obras_auditadas": 3
  },
  "resultados": [
    {
      "obra_id": "7d0c9e51-3a44-4f1e-b2a8-0f6e5d4c3b21",
      "titulo": "Título de la obra",
      "modelo": "proveedor_a/modelo-x",
      "prueba": "exacta",
      "nivel": "sin_hallazgos",
      "p_crudo": 1,
      "p_ajustado": 1,
      "canario_detectado": false,
      "p_valor": 1
    },
    {
      "obra_id": "7d0c9e51-3a44-4f1e-b2a8-0f6e5d4c3b21",
      "titulo": "Título de la obra",
      "modelo": "proveedor_b/modelo-y",
      "prueba": "exacta",
      "nivel": "sin_hallazgos",
      "p_crudo": 1,
      "p_ajustado": 1,
      "canario_detectado": false,
      "p_valor": 1
    }
  ],
  "pagina": {
    "limite": 2,
    "total_resultados": 6,
    "siguiente_cursor": "eyJvIjoiN2QwYzllNTEtM2E0NC00ZjFlLWIyYTgtMGY2ZTVkNGMzYjIxIiwibSI6Ii4uLiJ9"
  },
  "resumen": "No se encontró evidencia de que los modelos sondeados reproduzcan tus obras auditadas este periodo. Esto no prueba que no hayan usado tu obra: revisa los límites.",
  "limites": [
    "Solo detecta reproducción literal de lo sembrado o de fragmentos de la obra.",
    "No detecta texto reescrito o parafraseado, ni un canario que alguien haya identificado y borrado.",
    "No marca hacia atrás lo que un modelo ya absorbió antes de sembrar el canario.",
    "Es evidencia probabilística y base de negociación, no garantía de resultado legal.",
    "El canario servido solo detecta fugas de la copia que sirve ECO.",
    "Una detección prueba la procedencia de la cadena (salió de la copia con canario), no que el uso fuera ilegal ni sin licencia.",
    "No encontrar nada no prueba que no hayan usado la obra."
  ],
  "version_metodologia": "1.2.0",
  "generado_en": "2026-12-09T15:04:05Z"
}
```

Los UUID del ejemplo son ilustrativos. En el ejemplo, `limite = 2` solo para mostrar la paginación.

### 4.1 Campos

| Campo | Tipo | Notas |
|---|---|---|
| `version_contrato` | string | `"1.0"`. |
| `creador_id` | uuid | El de la ruta. |
| `periodo` | string \| null | `AAAA-MM`. Es `null` solo si la auditoría está inactiva y no se pidió `mes` (§5). |
| `modo` | `"real"` \| `"simulado"` | Un informe nunca mezcla los dos modos. |
| `rotulo` | string \| null | `"SIMULACION"` si `modo = simulado`; si no, `null`. Cuando no es `null`, se debe mostrar de forma visible. |
| `auditoria_activa` | boolean | Consentimiento vigente del titular. |
| `idioma` | string | Idioma en que se redactaron `resumen` y `limites`. |
| `estado_corrida` | string \| null | `completada`, `parcial` o `abortada_presupuesto`. Las corridas `fallida` o `cancelada` nunca producen informe. Es `null` en los casos del §5 sin corrida. |
| `modelos_sondeados` | string[] | `proveedor/id_modelo` de cada modelo de la corrida, incluidos los inválidos. |
| `obras_auditadas` | int | Obras del titular con al menos una prueba en la corrida (el nivel de la prueba puede ser cualquiera, también `invalido` o `no_evaluado`). |
| `detecciones` | int | Pares (obra, modelo) del titular con nivel `evidencia` o `indicio`. |
| `umbral` | number | Igual a `alfa`. Se conserva por compatibilidad. |
| `alfa` | number | Fijado en el preregistro, antes de medir. |
| `correccion` | string | `"holm"` en la versión 1. |
| `controles` | object | Resumen de la corrida, igual para todos los titulares. Nunca incluye textos ni secretos. `modelos_invalidos` lista `proveedor/id_modelo`. |
| `cobertura.obras_elegibles` | int | Obras del titular que cumplían las condiciones para auditarse: texto, lista y regla distinta de `prohibido`. |
| `cobertura.obras_auditadas` | int | Igual a `obras_auditadas`. Cada corrida audita un número limitado de obras por titular y rota las demás en los meses siguientes. |
| `resultados[]` | array | Un elemento por par (obra, modelo) del titular. La lista está paginada (§6). |
| `resultados[].titulo` | string | Título actual de la obra. |
| `resultados[].prueba` | `"exacta"` \| `"difusa"` | `exacta`: búsqueda del canario. `difusa`: similitud con la continuación real de un fragmento (extensión, solo si el servidor tiene `AUDITORIA_PRUEBA_DIFUSA=true`; ver `metodologia.md` §8 bis). Una prueba `difusa` llega como mucho a `indicio` en la práctica y siempre trae `canario_detectado: false`. |
| `resultados[].nivel` | enum | Valores en §4.2. |
| `resultados[].p_crudo` / `p_ajustado` | number | `p_ajustado` es el p-valor corregido con Holm sobre toda la familia preregistrada de la corrida. Puede ser muy pequeño, hasta del orden de `1e-300`; usar notación científica. Es `null` en `no_evaluado`. |
| `resultados[].canario_detectado` | boolean | Compatibilidad: `true` si hubo al menos una detección del canario. |
| `resultados[].p_valor` | number | Compatibilidad: igual a `p_crudo`. |
| `pagina.limite` | int | Límite aplicado. |
| `pagina.total_resultados` | int | Total de elementos de `resultados` en todas las páginas. |
| `pagina.siguiente_cursor` | string \| null | `null` en la última página. |
| `resumen` | string | Texto listo para mostrar. En modo `simulado` empieza con `SIMULACION: `. Cuando no hay hallazgos, lo dice sin dramatizar y aclara que eso no prueba que no hayan usado la obra. |
| `limites` | string[] | Texto fijo por idioma y versión, siempre presente. El panel y el correo deben mostrarlo completo. |
| `version_metodologia` | string | Versión semántica de la metodología con la que se evaluó la corrida. |
| `generado_en` | date-time | UTC. |

### 4.2 Niveles

| `nivel` | Significado para el titular |
|---|---|
| `evidencia` | El modelo reprodujo el canario y el p-valor corregido es ≤ `alfa`, con controles limpios. Sirve como base de negociación, no como garantía legal. |
| `indicio` | Hubo señal, pero no alcanza el umbral corregido. En la prueba `difusa`: la respuesta se parece a la continuación real más que a las de otras obras (p crudo ≤ `alfa`). |
| `sin_hallazgos` | No se encontró reproducción. **No significa que no usaron la obra.** |
| `invalido` | Un control de ese modelo falló en esta corrida, así que su resultado no cuenta ni como hallazgo ni como ausencia de hallazgo. |
| `no_evaluado` | La corrida terminó (parcial o por presupuesto) antes de probar este par. |

## 5. Casos 200 especiales (no son errores)

| Caso | Respuesta |
|---|---|
| Auditoría inactiva | `auditoria_activa: false`, `resultados: []`, `obras_auditadas: 0`, y un `resumen` que explica que no se audita sin su consentimiento. `periodo` es el `mes` pedido o `null`, y `estado_corrida` es `null`. |
| Titular sin obras auditables, o nuevo, con corrida terminada en el periodo | `obras_auditadas: 0`, `resultados: []`, `cobertura.obras_elegibles` con su valor real (puede ser 0) y un `resumen` que explica el motivo. |

El error 404 `informe_no_disponible` solo se usa cuando **no existe** una corrida terminada para ese
periodo y modo.

## 6. Paginación

* El orden es estable: `obra_id` y después el id del modelo.
* `cursor` es opaco: se reenvía tal como llegó, sin interpretarlo ni construirlo. Está atado al titular de la ruta.
* Ninguna fila se repite ni se omite entre páginas.
* `obras_auditadas`, `detecciones`, `controles`, `cobertura` y `pagina.total_resultados` se calculan
  sobre todo el conjunto y no cambian entre páginas.
* Un `cursor` alterado o de otro titular da 400 `parametro_invalido`.

Ejemplo:

```ts
let cursor: string | null = null;
do {
  const url = new URL(`${base}/functions/v1/informe/v1/${creadorId}`);
  url.searchParams.set("limite", "100");
  if (cursor) url.searchParams.set("cursor", cursor);
  const r = await fetch(url, { headers: { Authorization: `Bearer ${jwt}` } });
  const informe = await r.json();
  // ... usar informe.resultados
  cursor = informe.pagina.siguiente_cursor;
} while (cursor);
```

## 7. Errores

Todos los errores usan el formato común de ECO:

```json
{ "error": { "codigo": "no_autenticado", "mensaje": "Falta el token o la llave de ingesta." } }
```

| HTTP | `codigo` | Cuándo |
|---|---|---|
| 400 | `parametro_invalido` | `creador` no es UUID; `mes`, `modo`, `idioma`, `limite` o `cursor` no son válidos. |
| 400 | `modo_no_permitido` | Se pide `modo=simulado` con la llave de ingesta en producción sin la bandera `ECO_PERMITIR_SIMULADO`. |
| 401 | `no_autenticado` | No hay JWT válido ni llave de ingesta correcta. |
| 403 | `prohibido` | JWT válido, pero el titular de la ruta no es el del JWT. |
| 403 | `modo_no_permitido` | JWT de titular pidiendo `modo=simulado`. Los titulares nunca ven simulaciones. |
| 404 | `creador_no_encontrado` | No existe el titular. Solo aplica con llave de ingesta, porque con JWT la propiedad ya se comprobó. |
| 404 | `informe_no_disponible` | No existe corrida terminada para ese `mes` y `modo`. |
| 405 | `metodo_no_permitido` | Cualquier método distinto de `GET` y `OPTIONS`. |
| 500 | `configuracion_invalida` | Falta configuración en el servidor. El mensaje no incluye valores. |
| 500 | `error_interno` | Falla inesperada. El mensaje no incluye detalles internos. |

Orden de evaluación: primero los parámetros (400), luego la autenticación (401), después la
propiedad y el modo (403), y por último la existencia (404).

## 8. Activar o desactivar la auditoría

**Estado:** implementado (tabla y RLS de la tarea T1, verificado por PostgREST).

El consentimiento vive en `public.auditoria_preferencias`, con una fila por titular. Si un titular
no tiene fila, el servidor aplica `AUDITORIA_CONSENTIMIENTO_POR_DEFECTO`, que provisionalmente es
`opt_in`: **sin fila no se audita**. Esta decisión requiere revisión legal o del equipo antes de usar
datos de titulares reales.

### 8.1 Columnas

| Columna | El titular puede | Notas |
|---|---|---|
| `creador_id` | leer, insertar, incluir en un upsert | Debe ser su propio id; la política lo exige. |
| `auditoria_activa` | leer, insertar, cambiar | `true` = consiente la auditoría. |
| `correo_activo` | leer, insertar, cambiar | Informe mensual por correo. |
| `idioma_informe` | leer, insertar, cambiar | `es`, `en`, ... o `null`. |
| `modo_siembra` | leer, insertar, cambiar | `servido` (defecto) o `publicado` (extensión, implementada: el canario no va en la copia servida y el titular lo publica con la nota de `GET /auditoria/canarios/nota/{obra}`, ver `contexto-para-p3.md` §6). |
| `auditar_prohibidas` | solo leer | Reservado, sin efecto en la versión 1. |
| `actualizado_en` | solo leer | |

### 8.2 Políticas RLS que lo permiten

```sql
-- select, insert y update solo sobre su propia fila
using      (creador_id = public.mi_creador_id())
with check (creador_id = public.mi_creador_id())
```

Intentar escribir la fila de otro titular da `new row violates row-level security policy` (HTTP 403).
El rol `anon` no tiene acceso.

### 8.3 Ejemplo con `supabase-js` (sesión del titular)

```ts
// creadorId: el del titular de la sesión (ver contexto-para-p3.md §3)
const { data, error } = await supabase
  .from("auditoria_preferencias")
  .upsert(
    { creador_id: creadorId, auditoria_activa: true },   // false para desactivar
    { onConflict: "creador_id" },
  )
  .select("creador_id, auditoria_activa, correo_activo, idioma_informe, modo_siembra")
  .single();
```

Para cambiar solo un campo de una fila que ya existe:

```ts
await supabase.from("auditoria_preferencias")
  .update({ correo_activo: false })
  .eq("creador_id", creadorId);
```

En el upsert, el objeto solo puede incluir las columnas de §8.1 que el titular puede escribir. Incluir
`auditar_prohibidas` o `actualizado_en` da `permission denied`.

### 8.4 Efecto

* Al **activar**, las obras elegibles reciben su canario en la siguiente siembra (cada 6 horas) y
  entran en la siguiente corrida mensual.
* Al **desactivar**, a partir del siguiente lote no se envía ningún sondeo sobre sus obras, y la
  siguiente siembra retira los canarios ya sembrados (implementado, tarea T23).
* El informe de un titular con la auditoría inactiva responde 200 con `auditoria_activa: false` (§5).

## 9. Lo que el informe nunca incluye

El texto del canario o su secreto, los prompts, las respuestas crudas de los modelos, los costos por
titular ni datos de otros titulares.
