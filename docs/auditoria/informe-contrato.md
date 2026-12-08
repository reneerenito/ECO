# Contrato · `GET /informe/{creador}` (Persona 4 → Persona 3)

Versión del contrato: `1.0` · Versión de metodología: `1.0.0` · Estado: **PROPUESTA para aprobar**.
Es retrocompatible con la propuesta mínima de `docs/openapi.yaml`: todo campo que ya estaba sigue
estando con el mismo nombre y tipo. Lo nuevo solo agrega campos.

## Petición

```
GET {SUPABASE_URL}/functions/v1/informe/{creador}?mes=2026-12&modo=real
```

| Parámetro | Dónde | Obligatorio | Descripción |
|---|---|---|---|
| `creador` | ruta | sí | UUID del creador (`creadores.id`). |
| `mes` | query | no | `AAAA-MM`. Si falta, se usa el periodo más reciente con corrida terminada para ese `modo`. |
| `modo` | query | no | `real` (por defecto) o `simulado`. Nunca se mezclan en una misma respuesta. |

### Autenticación (una de las dos)

| Cabecera | Quién | Regla |
|---|---|---|
| `Authorization: Bearer <jwt>` | Panel (P3) con sesión del creador | El `creadores.user_id` del JWT debe ser el `{creador}` de la ruta. Si no, 403. |
| `x-eco-ingesta-key: <INGESTA_SECRET>` | n8n y scripts | Puede pedir el informe de cualquier creador. |

## Respuesta 200

```json
{
  "version_contrato": "1.0",
  "creador_id": "a0000000-0000-4000-8000-000000000001",
  "periodo": "2026-12",
  "modo": "real",
  "rotulo": null,
  "estado_corrida": "completada",
  "modelos_sondeados": ["proveedor_a/modelo-x", "proveedor_b/modelo-y", "proveedor_c/modelo-z"],
  "obras_auditadas": 5,
  "detecciones": 0,
  "umbral": 0.01,
  "alfa": 0.01,
  "correccion": "holm",
  "controles": {
    "negativos_total": 5,
    "negativos_con_deteccion": 0,
    "positivos_total": 3,
    "positivos_detectados": 3,
    "modelos_invalidos": []
  },
  "resultados": [
    {
      "obra_id": "b0000000-0000-4000-8000-000000000001",
      "titulo": "Cómo armar tu fondo de emergencia",
      "modelo": "proveedor_a/modelo-x",
      "nivel": "sin_hallazgos",
      "canario_detectado": false,
      "p_valor": 1,
      "p_crudo": 1,
      "p_ajustado": 1,
      "prueba": "exacta"
    }
  ],
  "resumen": "No se encontró evidencia de que los modelos sondeados reproduzcan tus obras registradas. Esto no prueba que no hayan usado tu obra: ver limites.",
  "limites": [
    "Solo detecta reproducción literal de lo sembrado o de fragmentos de la obra.",
    "No detecta texto reescrito o parafraseado, ni un canario que alguien haya identificado y borrado.",
    "No marca hacia atrás lo que un modelo ya absorbió antes de sembrar el canario.",
    "Es evidencia probabilística y base de negociación, no garantía de resultado legal.",
    "Una detección prueba la procedencia de la cadena (salió de la copia con canario), no que el uso fuera ilegal ni sin licencia.",
    "Que no se encuentre nada no prueba que no hayan usado la obra."
  ],
  "version_metodologia": "1.0.0",
  "generado_en": "2026-12-03T15:04:05Z"
}
```

### Campos

| Campo | Tipo | Notas |
|---|---|---|
| `version_contrato` | string | `"1.0"`. |
| `creador_id` | uuid | |
| `periodo` | string | `AAAA-MM`. |
| `modo` | `"real"` \| `"simulado"` | |
| `rotulo` | string \| null | `"SIMULACION"` cuando `modo = simulado`; si no, `null`. El panel **debe** mostrarlo de forma visible. |
| `estado_corrida` | string | `programada`, `en_curso`, `completada`, `parcial`, `abortada_presupuesto`. |
| `modelos_sondeados` | string[] | `proveedor/id_modelo`. Solo modelos con resultado válido o inválido en la corrida. |
| `obras_auditadas` | int | Obras del creador con al menos una prueba evaluada. |
| `detecciones` | int | Número de pares (obra, modelo) con nivel `evidencia` o `indicio`. |
| `umbral` | number | Alias de `alfa`. Se conserva por compatibilidad con `openapi.yaml`. |
| `alfa` | number | Fijado antes de medir (preregistro). |
| `correccion` | string | Siempre `"holm"` en la versión 1. |
| `controles` | object | Resumen agregado. Nunca incluye textos ni secretos. |
| `resultados[]` | array | Un elemento por par (obra, modelo). |
| `resultados[].nivel` | enum | `evidencia`, `indicio`, `sin_hallazgos`, `invalido`, `no_evaluado`. |
| `resultados[].canario_detectado` | bool | Compatible con la propuesta mínima. |
| `resultados[].p_valor` | number | Igual a `p_crudo`. Compatible con la propuesta mínima. |
| `resultados[].p_crudo` / `p_ajustado` | number | `p_ajustado` es el de Holm sobre toda la familia preregistrada de la corrida. Puede ser muy pequeño (hasta ~1e-300); usar notación científica. |
| `resultados[].prueba` | `"exacta"` \| `"difusa"` | Exacta: canario. Difusa: similitud de texto contra controles. |
| `resumen` | string | Texto en español listo para mostrar. Si no hay hallazgos, lo dice sin dramatizar y recuerda que no prueba ausencia de uso. |
| `limites` | string[] | Texto **fijo**, siempre presente. El panel y el correo deben mostrarlo completo. |
| `version_metodologia` | string | Versión semántica de `docs/auditoria/metodologia.md`. |
| `generado_en` | date-time | UTC. |

### Significado de `nivel`

| Nivel | Condición |
|---|---|
| `evidencia` | `p_ajustado <= alfa` y controles limpios y control positivo válido. |
| `indicio` | `p_crudo` por debajo del umbral pero la resolución mínima del p-valor no alcanza `alfa` (pocos controles), o `p_ajustado > alfa` con `p_crudo <= alfa`. |
| `sin_hallazgos` | Sin señal. **No** significa que no usaron la obra. |
| `invalido` | Falló el control positivo del modelo o un control negativo detectó algo. No cuenta como hallazgo ni como ausencia de hallazgo. |
| `no_evaluado` | La corrida terminó antes de completar las pruebas de ese par (parcial o presupuesto). |

## Errores

Todos con el formato común del repo:

```json
{ "error": { "codigo": "no_autenticado", "mensaje": "Falta el token o la llave de ingesta." } }
```

| HTTP | `codigo` | Cuándo |
|---|---|---|
| 400 | `parametro_invalido` | `creador` no es UUID, `mes` no es `AAAA-MM`, `modo` no es `real` o `simulado`. |
| 401 | `no_autenticado` | No hay JWT válido ni llave de ingesta correcta. |
| 403 | `prohibido` | JWT válido pero el creador de la ruta no es el del JWT. |
| 404 | `creador_no_encontrado` | No existe el creador. |
| 404 | `informe_no_disponible` | El creador existe pero no hay corrida terminada para ese `mes` y `modo`. |
| 405 | `metodo_no_permitido` | Cualquier método distinto de GET (y OPTIONS para CORS). |
| 500 | `error_interno` | Falla inesperada. El mensaje no incluye detalles internos. |

Un creador sin obras auditables recibe 200 con `obras_auditadas: 0`, `resultados: []` y un `resumen`
que lo explica; no es un error.

## Lo que el informe nunca incluye

Texto del canario, secretos, prompts, respuestas crudas ni datos de otros creadores.

## Cambio propuesto a `docs/openapi.yaml`

La sección `/informe/{creador}` de `openapi.yaml` dice que la ajusta su dueña (P4). Propongo
reemplazarla por este contrato: parámetro `modo` y respuestas 400, 401, 403, 404 y 405. Se hará en
una tarea del spec (T12) y solo en esa sección.
