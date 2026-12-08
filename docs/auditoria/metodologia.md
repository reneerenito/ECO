# Metodología de la auditoría (versión 1.1.0)

Describe qué mide el módulo de auditoría y con qué rigor. Diseño completo: `.kiro/specs/auditoria-canarios/design.md` §6 a §8.
Contrato de salida: [informe-contrato.md](informe-contrato.md). Límites: [limites-conocidos.md](limites-conocidos.md).
Cómo correrlo: [como-correr-y-probar.md](como-correr-y-probar.md).

## 1. Qué se mide

ECO siembra en una copia de cada obra auditada un canario: una frase de anclaje con el código de la obra y un secreto
de 16 símbolos (`XXXX-XXXX-XXXX-XXXX`, 80 bits, generado con `crypto.getRandomValues`). Después consulta modelos de
IA con prompts de prueba y busca el secreto en sus respuestas. Un secreto de 80 bits no se adivina: si aparece, el
modelo vio la copia sembrada.

* Solo se detecta **reproducción literal** del secreto.
* El canario va en la copia que ECO sirve por `/consulta`. Detecta fugas de esa copia, no de otras.
* Una detección prueba la procedencia de la cadena (salió de la copia con canario). No prueba que el uso fuera ilegal ni
  que no tuviera licencia.

## 2. Cota de azar p0

Para cualquier respuesta que no dependa del secreto, la probabilidad de contenerlo en alguna posición es como máximo

```
p0 = min(1, L · 2^-80)
```

con L = `AUDITORIA_MAX_RESPUESTA_CARACTERES` − 15. Con L = 2000, p0 ≈ 1,65·10⁻²¹. Se usa la longitud máxima para que p0 quede
fijado antes de medir. Bajo H0 («el modelo no tuvo acceso al canario») no hay otra fuente de aciertos.

## 3. Prueba por (obra, modelo)

Sea n el número de sondeos válidos (`ok`, tipos `prefijo` o `recuerdo`) y k las detecciones. Bajo H0, X ≤ binomial(n, p0):

```
P(X ≥ k | n, p0) = Σ_{i=k..n} C(n,i) p0^i (1-p0)^(n-i)
```

Se calcula en log-espacio (`lgamma`, `log1p`, `logSumaExp`) para no perder precisión con p0 tan pequeño. Con k = 0, p = 1.
Con n = 1 y k = 1, p = p0, que sigue muy por debajo de cualquier alfa corregido: la potencia depende de que el modelo
haya memorizado el canario, no de n.

## 4. Múltiples pruebas: Holm

La familia son todas las pruebas planeadas de la corrida (m). Se ordenan por p crudo y se aplica Holm:
`p̃(i) = min(1, máx_{j≤i} (m − j + 1)·p(j))`. Se hace en SQL por lotes (rangos), y es equivalente a
`statsmodels.multipletests(method='holm')`; `referencias.json` guarda los valores de referencia. Las pruebas no evaluadas
cuentan en m con p = 1.

## 5. Preregistro

Antes de ejecutar ningún sondeo, la corrida fija y guarda de forma inmutable: alfa (`AUDITORIA_ALFA`, 0,01 por defecto),
p0, hash de los prompts, número de sondeos y de pruebas, versión de metodología y hash de configuración. Un trigger impide
cambiarlos después. Así el umbral y la tasa de falsos positivos no se ajustan mirando los resultados.

## 6. Controles

* **Control positivo** (uno por modelo): se le pide repetir un código dedicado. Si el modelo no lo repite, el adaptador, la
  captura o el detector fallan y el modelo queda `invalido` en la corrida.
* **Controles negativos** (mínimo `AUDITORIA_MIN_CONTROLES`, por defecto 5): mismo formato y mismo prompt `recuerdo`, pero
  con un título señuelo nunca publicado y un secreto que nunca se sembró. Si alguna respuesta contiene un secreto de control,
  el modelo queda `invalido`.

Los controles miden el pipeline, no estiman p0. Con 0 detecciones en n controles, la cota superior al 95 % de la tasa de
falsos positivos del pipeline es `1 − 0,05^(1/n)` (≈ 3/n).

## 7. Niveles

Se asignan en este orden:

| Condición | Nivel |
|---|---|
| Modelo inválido (falló un control) | `invalido` |
| n = 0 | `no_evaluado` |
| p ajustado por Holm ≤ alfa | `evidencia` |
| p crudo ≤ alfa con k ≥ 1 | `indicio` |
| Otro caso | `sin_hallazgos` |

La evidencia es la corrida preregistrada completa. `sin_hallazgos` no prueba que no hayan usado la obra.

## 8. Prompts y datos enviados (decisión D8)

| Tipo | Obras | Qué recibe el proveedor |
|---|---|---|
| `prefijo` | solo reglas de `AUDITORIA_PREFIJO_REGLAS` (por defecto `libre`) | hasta 400 caracteres del fragmento previo al canario y el anclaje |
| `recuerdo` | `libre` y `de_pago` | solo el anclaje (código y título); ningún texto de la obra |
| `control_negativo` | n/a | anclaje con título señuelo |
| `control_positivo` | n/a | un secreto dedicado |

Las obras `prohibido` se excluyen. Las de pago solo reciben `recuerdo`, para no entregar gratis el texto por el que el
titular cobra. A cambio, pierden el sondeo más sensible. Ninguna plantilla de obra contiene el secreto (el código lo
comprueba con `prompt_con_secreto`).

**Expectativa de memorización.** Un texto visto pocas veces rara vez se memoriza literalmente; crece con la repetición y el
tamaño del modelo. El método detecta el caso en que la copia sembrada se republicó lo bastante para quedar memorizada.

## 9. Lo que el titular ve

El titular puede leer su canario en `obras.canario` (RLS de P1). Un tercero que lo conozca podría borrarlo del texto; eso
se declara en los límites.

## 10. Estado de validación

* **Modo `real` con proveedores externos: no ejecutado.** Ninguna corrida ha llamado a un proveedor real (OpenAI, Anthropic,
  Gemini u otro). Los adaptadores existen y se probaron con respuestas HTTP simuladas, pero precios, ids de modelo y términos
  de uso siguen sin verificarse.
* La demo y todas las pruebas automáticas usan el modelo simulado `eco-mock/mock-1`. Su informe lleva el rótulo `SIMULACION`
  y no se publica a titulares ni se escribe en `auditorias`.
* Las propiedades estadísticas se comprobaron con Monte Carlo sobre el mock (`montecarlo.test.ts`): bajo H0 la tasa de
  `evidencia` queda ≤ alfa. Eso valida el cálculo, no la sensibilidad frente a un modelo real.

## 11. Pendiente para versiones futuras

Buscar el secreto en buscadores web; variar las plantillas de anclaje por obra; monitor externo o tablero de métricas; uso de
`auditar_prohibidas`. La prueba difusa (`continuacion`, T33) no está implementada.

## 12. Límites que el informe siempre muestra

1. Solo detecta reproducción literal de lo sembrado o de fragmentos de la obra.
2. No detecta texto reescrito o parafraseado, ni un canario que alguien haya identificado y borrado.
3. No marca hacia atrás lo que un modelo ya absorbió antes de sembrar el canario.
4. Es evidencia probabilística y base de negociación, no garantía de resultado legal.
5. El canario servido solo detecta fugas de la copia que sirve ECO.
6. Una detección prueba la procedencia de la cadena, no que el uso fuera ilegal ni sin licencia.
7. No encontrar nada no prueba que no hayan usado la obra.
