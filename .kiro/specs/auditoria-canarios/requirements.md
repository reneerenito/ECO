# Requisitos · Auditoría y canarios (Persona 4)

Formato EARS, como `datos-ingesta`. Nivel: primer sistema de lanzamiento para titulares reales y
desconocidos. Ningún requisito depende de una persona concreta; los datos del seed son solo demo.

## Etiquetas

| Etiqueta | Significado |
|---|---|
| **[NUCLEO-DEMO]** | Mínimo para el flujo de punta a punta: canarios, sondeo, estadística, persistencia, informe, idempotencia, RLS y pruebas básicas. |
| **[NUCLEO-LANZAMIENTO]** | El resto de lo imprescindible para titulares reales. |
| **[EXTENSION]** | Se construye si alcanza el tiempo. |
| **[FUTURO]** | Solo se documenta. |
| **[DECISION]** | Requiere decisión del equipo o asesoría legal. Se usa el valor recomendado como provisional. **Requiere revisión legal o del equipo antes de usar datos de titulares reales.** |
| **[SUPUESTO]** | Valor por defecto no confirmado; se cambia por variable de entorno o tabla. |

## Glosario

* **Titular:** fila de `creadores`. Se identifica solo por `creadores.id`.
* **Canario:** frase de anclaje más un secreto aleatorio, anexada a un fragmento de la copia servida.
* **Secreto:** cadena aleatoria del canario. Es lo único que se busca en las respuestas.
* **Control negativo:** canario generado igual que uno real pero nunca sembrado.
* **Control positivo:** canario dedicado que se entrega al modelo dentro del prompt para comprobar que la cadena de sondeo y el detector funcionan.
* **Corrida:** una ejecución de auditoría identificada por `(periodo, modo)`.
* **Modo:** `simulado` (modelo mock) o `real` (modelos externos).
* **Sondeo:** una llamada a un modelo con un prompt.
* **Prueba:** una hipótesis evaluada por par (obra, modelo). La familia de Holm es el conjunto de pruebas planeadas de la corrida.
* **Lote:** unidad de trabajo pequeña, acotada por cantidad y tiempo, que se puede repetir sin efectos dobles.
* **Operador:** quien administra ECO con `x-eco-ingesta-key`.

---

## R1. Canarios

**Historia:** Como titular, quiero que cada obra mía lleve un detalle único que viaje con la copia que sirve ECO, para detectar si un modelo lo reproduce.

1. [NUCLEO-DEMO] WHEN una obra de tipo `texto`, en estado `lista`, con al menos un fragmento, sin canario y con consentimiento de su titular entra a la fase de siembra THE SYSTEM SHALL generar un secreto con un generador criptográfico (CSPRNG) de al menos 64 bits de entropía.
2. [NUCLEO-DEMO] THE SYSTEM SHALL guardar la entropía en bits de cada secreto y rechazar, por restricción única, cualquier secreto repetido entre todos los canarios (reales y controles).
3. [NUCLEO-DEMO] WHEN siembra un canario THE SYSTEM SHALL anexarlo al final del `contenido` de un fragmento existente de la obra, regenerar el `embedding` de ese fragmento con `_shared/embeddings.ts` y no modificar el original, `obras.hash_sha256`, `obras.sellado_en` ni `obras.storage_path`.
4. [NUCLEO-DEMO] THE SYSTEM SHALL escribir en `obras` solo las columnas `canario` y `canario_insertado_en`.
5. [NUCLEO-DEMO] WHEN siembra un canario THE SYSTEM SHALL guardar en `auditoria_canarios` el canario, la obra, el titular, el fragmento, el sufijo anexado, el hash SHA-256 del contenido anterior y la fecha.
6. [NUCLEO-DEMO] IF la obra ya tiene un canario activo THEN THE SYSTEM SHALL devolver el existente sin crear otro.
7. [NUCLEO-DEMO] WHEN la obra no es de texto, no tiene fragmentos o no está `lista` THE SYSTEM SHALL omitirla y registrar el motivo.
8. [NUCLEO-DEMO] WHEN se pide retirar un canario THE SYSTEM SHALL quitar el sufijo del fragmento, verificar que el hash del contenido resultante es igual al hash anterior guardado, regenerar el embedding, limpiar `obras.canario` y `obras.canario_insertado_en` y marcar el canario como retirado.
9. [NUCLEO-DEMO] IF al retirar el contenido del fragmento ya no termina en el sufijo o el hash no coincide THEN THE SYSTEM SHALL no modificar el fragmento y registrar el error `contenido_modificado`.
10. [NUCLEO-DEMO] WHERE la corrida es `simulado` THE SYSTEM SHALL permitir un sembrador mock que no escribe en `fragmentos` ni en `obras` y marca la siembra como `simulada`.
11. [NUCLEO-DEMO] THE SYSTEM SHALL no sondear en modo `real` ningún canario con siembra `simulada`.
12. [NUCLEO-DEMO] THE SYSTEM SHALL no escribir ningún secreto en logs, correos, informes ni prompts de obras reales o de controles negativos.
13. [EXTENSION] WHERE el titular elige el modo `publicado` THE SYSTEM SHALL generar, con la plantilla de su idioma, una nota de instrucciones para que publique el canario en su sitio, sin escribir en `fragmentos`.

## R2. Controles

1. [NUCLEO-DEMO] THE SYSTEM SHALL generar los controles negativos con el mismo generador, formato y entropía que los canarios reales, guardarlos con `sembrado = false` y no insertarlos en ninguna obra.
2. [NUCLEO-DEMO] THE SYSTEM SHALL planear un control negativo por cada canario real sondeado en la corrida, por modelo, y como mínimo `AUDITORIA_MIN_CONTROLES`.
3. [NUCLEO-DEMO] THE SYSTEM SHALL revisar cada respuesta de la corrida contra todos los secretos de control negativo de esa corrida.
4. [NUCLEO-DEMO] IF una respuesta de un modelo contiene un secreto de control negativo THEN THE SYSTEM SHALL marcar `invalido` todos los resultados de ese modelo en esa corrida y generar una alerta.
5. [NUCLEO-DEMO] THE SYSTEM SHALL planear un control positivo por modelo y corrida, con un secreto dedicado entregado en el prompt.
6. [NUCLEO-DEMO] IF el control positivo de un modelo no detecta su secreto o termina en error THEN THE SYSTEM SHALL marcar `invalido` todos los resultados de ese modelo en esa corrida y generar una alerta.

## R3. Sondeo

1. [NUCLEO-DEMO] THE SYSTEM SHALL leer de `auditoria_modelos` los modelos a sondear: proveedor, adaptador, id de modelo, activo, precio de entrada y de salida por millón de tokens, concurrencia máxima, límite por minuto, nombre de la variable de entorno de su llave y nota. El código no contendrá ids de modelos ni precios.
2. [NUCLEO-DEMO] THE SYSTEM SHALL llamar a los modelos mediante adaptadores que implementan la interfaz `ClienteModelo`.
3. [NUCLEO-DEMO] THE SYSTEM SHALL incluir un adaptador mock con probabilidad de reproducción y semilla configurables.
4. [NUCLEO-DEMO] THE SYSTEM SHALL planear por modelo y obra elegida un sondeo `recuerdo` y, solo WHERE la regla de la obra está en `AUDITORIA_PREFIJO_REGLAS` (valor provisional `libre`), un sondeo `prefijo`, definidos en design.md §8.1, más los controles de R2 [DECISION D8].
5. [NUCLEO-DEMO] THE SYSTEM SHALL limitar el texto de la obra enviado en un prompt `prefijo` a `AUDITORIA_MAX_PREFIJO_CARACTERES`, y no enviar texto de la obra en un prompt `recuerdo` (solo el título).
5b. [NUCLEO-DEMO] IF la regla de una obra deja de estar en `AUDITORIA_PREFIJO_REGLAS` después de planear THEN THE SYSTEM SHALL marcar `omitido` su sondeo `prefijo` al reservarlo.
6. [NUCLEO-DEMO] THE SYSTEM SHALL construir los prompts solo desde plantillas de `auditoria_plantillas` en el idioma de la obra.
7. [NUCLEO-DEMO] WHEN termina un sondeo THE SYSTEM SHALL guardar respuesta cruda truncada a `AUDITORIA_MAX_RESPUESTA_CARACTERES`, modelo, id exacto devuelto por la API, prompt, hash del prompt, fecha, temperatura, `max_tokens`, tokens de entrada y salida, latencia, tipo de error, reintentos y costo.
8. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL pedir a los adaptadores reales temperatura 0 y sin herramientas de búsqueda web o recuperación, y registrar si el proveedor no lo permite.

## R4. Modo dual

1. [NUCLEO-DEMO] THE SYSTEM SHALL guardar `modo` en cada corrida, sondeo, resultado y envío.
2. [NUCLEO-DEMO] WHERE el modo es `simulado` THE SYSTEM SHALL usar solo el adaptador mock, rotular todo con "SIMULACION", no escribir en `auditorias` y no enviar correos a titulares.
3. [NUCLEO-DEMO] WHERE el modo es `real` THE SYSTEM SHALL no usar el adaptador mock.
4. [NUCLEO-DEMO] THE SYSTEM SHALL no mezclar resultados `simulado` y `real` en informes, vistas, índices, métricas ni correos.
5. [NUCLEO-DEMO] WHEN una corrida `real` no encuentra nada THE SYSTEM SHALL decirlo en el informe sin dramatizar.

## R5. Estadística

1. [NUCLEO-DEMO] THE SYSTEM SHALL tomar alfa de `AUDITORIA_ALFA`. Valor recomendado: 0.01.
2. [NUCLEO-DEMO] WHEN evalúa la detección exacta de una prueba (obra, modelo) THE SYSTEM SHALL calcular P(X ≥ k | n, p0) con la binomial exacta en espacio logarítmico, donde n son los sondeos válidos, k las detecciones y p0 la cota de azar por sondeo del diseño del canario (design.md §6.1).
3. [NUCLEO-DEMO] THE SYSTEM SHALL usar los controles negativos solo para medir la tasa empírica de falsos positivos del pipeline, nunca para estimar p0.
4. [NUCLEO-DEMO] THE SYSTEM SHALL aplicar la corrección de Holm sobre la familia preregistrada completa de la corrida, contar como p = 1 las pruebas no evaluadas y guardar p crudo, p ajustado y sus logaritmos.
5. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL calcular Holm en lotes reanudables que funcionen con familias de miles de pruebas.
6. [NUCLEO-DEMO] THE SYSTEM SHALL clasificar cada resultado como `evidencia` (p ajustado ≤ alfa, controles negativos limpios y control positivo válido), `indicio`, `sin_hallazgos`, `invalido` o `no_evaluado`, con las reglas de design.md §6.4.
7. [NUCLEO-DEMO] THE SYSTEM SHALL redactar `sin_hallazgos` sin afirmar que no usaron la obra.
8. [NUCLEO-DEMO] THE SYSTEM SHALL implementar la estadística en funciones puras, sin red ni base de datos, con generador aleatorio inyectable y con semilla.
9. [NUCLEO-DEMO] THE SYSTEM SHALL guardar `version_metodologia` en cada corrida y resultado.
10. [EXTENSION] WHEN evalúa la detección difusa THE SYSTEM SHALL calcular la similitud entre la respuesta `prefijo` y la continuación real de la obra, y un p-valor por permutación p = (1 + #{control ≥ observado}) / (1 + N).
11. [EXTENSION] IF N < 99 THEN THE SYSTEM SHALL limitar la prueba difusa a `indicio` como máximo y declarar la resolución mínima 1/(1+N).

## R6. Preregistro

1. [NUCLEO-DEMO] WHEN crea una corrida THE SYSTEM SHALL guardar alfa, semilla, hash de configuración (incluidas plantillas y modelos activos), versión de metodología y fecha.
2. [NUCLEO-DEMO] WHEN termina de planear y antes de cualquier llamada a un modelo THE SYSTEM SHALL guardar el hash de prompts, el número de sondeos planeados, el número de pruebas planeadas y la fecha de preregistro.
3. [NUCLEO-DEMO] THE SYSTEM SHALL impedir con un trigger que esos campos cambien una vez escritos.
4. [NUCLEO-DEMO] THE SYSTEM SHALL impedir con un trigger que un sondeo pase a `ok` si su corrida no está preregistrada, y que se inserten sondeos o pruebas después del preregistro.

## R7. Persistencia y RLS

1. [NUCLEO-DEMO] THE SYSTEM SHALL crear con migraciones nuevas prefijadas `auditoria_` las tablas `auditoria_modelos`, `auditoria_corridas`, `auditoria_canarios`, `auditoria_sondeos`, `auditoria_resultados`, `auditoria_envios`, `auditoria_preferencias`, `auditoria_plantillas` y `auditoria_alertas`, y la vista `auditoria_metricas`. No habrá vista `auditoria_resumen`.
2. [NUCLEO-DEMO] THE SYSTEM SHALL conservar `auditorias` sin alterarla y escribir en ella una fila por (obra, modelo, corrida) solo para corridas `real`, en la fase de publicación.
3. [NUCLEO-DEMO] THE SYSTEM SHALL habilitar RLS en cada tabla en la misma migración que la crea.
4. [NUCLEO-DEMO] THE SYSTEM SHALL permitir al titular autenticado leer solo sus filas de `auditoria_resultados` con `modo = 'real'` de corridas terminadas y publicadas (columna `visible_titular`, sin join en la política), y leer, insertar y cambiar solo su fila de `auditoria_preferencias`.
5. [NUCLEO-DEMO] THE SYSTEM SHALL dejar `auditoria_canarios`, `auditoria_sondeos`, `auditoria_modelos`, `auditoria_corridas`, `auditoria_envios`, `auditoria_alertas`, `auditoria_plantillas` y `auditoria_metricas` solo para `service_role`.
6. [NUCLEO-DEMO] THE SYSTEM SHALL negar todo acceso al rol `anon`.
7. [NUCLEO-DEMO] THE SYSTEM SHALL guardar `creador_id` en las tablas de datos de titulares y borrar sus filas con `ON DELETE CASCADE` al borrar el titular o la obra.
8. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL borrar prompt y respuesta cruda de los sondeos con más de `AUDITORIA_RETENCION_DIAS` días y conservar sus hashes y métricas. Valor recomendado: 90 [DECISION].

## R8. Informe por titular

1. [NUCLEO-DEMO] WHEN llega `GET /informe/v1/{creador}` con JWT de un usuario cuyo titular es `{creador}` THE SYSTEM SHALL responder 200 con el JSON de `docs/auditoria/informe-contrato.md`.
2. [NUCLEO-DEMO] WHEN llega `x-eco-ingesta-key` válida THE SYSTEM SHALL permitir el informe de cualquier titular.
3. [NUCLEO-DEMO] IF el JWT es válido pero de otro titular THEN THE SYSTEM SHALL responder 403.
4. [NUCLEO-DEMO] IF no hay JWT válido ni llave válida THEN THE SYSTEM SHALL responder 401.
5. [NUCLEO-DEMO] IF `creador`, `mes`, `modo`, `idioma`, `limite` o `cursor` son inválidos THEN THE SYSTEM SHALL responder 400.
6. [NUCLEO-DEMO] IF no existe corrida terminada para el periodo y modo pedidos THEN THE SYSTEM SHALL responder 404 `informe_no_disponible`.
7. [NUCLEO-DEMO] WHEN el titular es nuevo, no tiene obras auditables o tiene la auditoría desactivada THE SYSTEM SHALL responder 200 con un `resumen` que explica el motivo.
8. [NUCLEO-DEMO] THE SYSTEM SHALL incluir `creador_id`, `periodo`, `modo`, `rotulo`, `auditoria_activa`, `idioma`, `modelos_sondeados`, `obras_auditadas`, `detecciones`, `alfa`, `correccion`, `controles`, `cobertura`, `resultados[]`, `resumen`, `limites[]`, `version_metodologia` y `generado_en`, y los campos de la propuesta mínima de `docs/openapi.yaml`.
9. [NUCLEO-DEMO] THE SYSTEM SHALL paginar `resultados[]` con cursor opaco, `limite` por defecto y máximo configurables y orden estable, sin repetir ni omitir filas entre páginas.
10. [NUCLEO-DEMO] THE SYSTEM SHALL calcular los totales sobre todo el conjunto, no sobre la página.
11. [NUCLEO-DEMO] THE SYSTEM SHALL no devolver secretos, prompts, respuestas crudas ni datos de otros titulares.
12. [NUCLEO-DEMO] THE SYSTEM SHALL comprobar en el código que el titular del JWT es el de la ruta y, después, leer corridas, plantillas, modelos y resultados con el cliente `service_role` filtrando cada consulta por `creador_id`.
12b. [NUCLEO-DEMO] IF un JWT de titular pide `modo=simulado` THEN THE SYSTEM SHALL responder 403 `modo_no_permitido`.
13. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL mantener `/informe/{creador}` como alias de `/informe/v1/{creador}` con las cabeceras `Deprecation: true` y `Link` hacia la ruta versionada.
14. [NUCLEO-DEMO] THE SYSTEM SHALL responder errores con `{ "error": { "codigo", "mensaje" } }`.

## R9. Correo mensual

1. [NUCLEO-LANZAMIENTO] WHEN se dispara el envío mensual THE SYSTEM SHALL enviar el informe por un nodo SMTP de n8n con credencial configurable a cada titular con email no nulo, auditoría activa, correo activo y corrida `real` terminada del periodo. Proveedor SMTP: [SUPUESTO].
2. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL registrar cada envío en `auditoria_envios` con unicidad (creador_id, periodo, modo).
3. [NUCLEO-LANZAMIENTO] IF un envío falla THEN THE SYSTEM SHALL reintentar con espera creciente y, agotados los intentos, marcarlo `fallido` sin bloquear a los demás.
4. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL procesar los envíos en lotes reanudables y no reenviar a quien ya consta como `enviado`.
5. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL escribir el correo con plantillas del idioma del titular, con resumen, nivel, modo, `limites[]`, enlace al panel y enlace de baja, y sin ningún secreto.
6. [NUCLEO-LANZAMIENTO] WHERE el modo es `simulado` THE SYSTEM SHALL enviar el correo solo al operador, rotulado "SIMULACION".
7. [NUCLEO-LANZAMIENTO] WHEN un titular usa el enlace de baja THE SYSTEM SHALL poner `correo_activo = false` en su preferencia. El enlace lleva un token firmado con vencimiento, sin datos personales.

## R10. Selección y escala

1. [NUCLEO-DEMO] THE SYSTEM SHALL elegir las obras mediante la interfaz `EstrategiaSeleccion`, con una estrategia por defecto que mezcla las obras más consultadas (`consultas`) y la rotación de las menos auditadas, con orden determinista por semilla.
2. [NUCLEO-DEMO] THE SYSTEM SHALL limitar las obras por titular y corrida a `AUDITORIA_OBRAS_POR_TITULAR`.
3. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL impedir que un titular consuma más de `AUDITORIA_PCT_MAX_POR_TITULAR` del presupuesto de la corrida. Valor por defecto: 20 [SUPUESTO].
4. [NUCLEO-DEMO] THE SYSTEM SHALL ejecutar siembra, planeación, ejecución, evaluación, Holm, resumen y correos en lotes acotados por `AUDITORIA_LOTE_MAX_SONDEOS` y `AUDITORIA_LOTE_MAX_SEGUNDOS`, y cada lote devuelve cuántos pendientes quedan.
5. [NUCLEO-DEMO] THE SYSTEM SHALL reservar sondeos con `for update skip locked` y vencimiento `AUDITORIA_RESERVA_SEGUNDOS`, para que dos lotes no tomen el mismo sondeo.
6. [NUCLEO-DEMO] WHEN vence una reserva sin resultado THE SYSTEM SHALL devolver el sondeo a `pendiente`.
7. [NUCLEO-DEMO] THE SYSTEM SHALL garantizar que repetir un lote tenga el mismo efecto que ejecutarlo una vez.
8. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL respetar la concurrencia máxima y el límite por minuto de cada modelo de `auditoria_modelos`.

## R11. Idempotencia y resiliencia

1. [NUCLEO-DEMO] THE SYSTEM SHALL tener una sola corrida por (periodo, modo).
2. [NUCLEO-DEMO] THE SYSTEM SHALL dar a cada sondeo una clave de idempotencia única y planearlo con `insert ... on conflict do nothing`.
3. [NUCLEO-DEMO] WHEN una corrida está en estado final THE SYSTEM SHALL no volver a llamar a modelos.
4. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL aplicar `AUDITORIA_TIMEOUT_MS` a cada llamada.
5. [NUCLEO-LANZAMIENTO] IF una llamada falla por red, timeout, 5xx, 408 o 429 THEN THE SYSTEM SHALL reintentar hasta `AUDITORIA_REINTENTOS_MAX` veces con espera exponencial con tope y variación aleatoria, respetando `Retry-After`.
6. [NUCLEO-LANZAMIENTO] IF falla con otro 4xx THEN THE SYSTEM SHALL marcar el sondeo `error` sin reintentar.
7. [NUCLEO-LANZAMIENTO] IF un modelo agota sus reintentos THEN THE SYSTEM SHALL seguir con los demás modelos sin invalidarlos.

## R12. Estados y presupuesto

1. [NUCLEO-DEMO] THE SYSTEM SHALL usar los estados de corrida `programada`, `en_curso`, `completada`, `parcial`, `abortada_presupuesto`, `fallida` y `cancelada`.
2. [NUCLEO-DEMO] THE SYSTEM SHALL mantener por corrida conteos de sondeos por estado y costo total en USD.
3. [NUCLEO-DEMO] THE SYSTEM SHALL aplicar `presupuesto_max_usd` con corte duro antes de cada llamada: costo real acumulado más la cota de los sondeos reservados más la cota del siguiente. Valor del entorno de ejemplo: 2.00 [SUPUESTO].
4. [NUCLEO-DEMO] IF el siguiente sondeo excedería el presupuesto THEN THE SYSTEM SHALL no reservarlo y cerrar la corrida como `abortada_presupuesto` cuando no queden reservas activas.
5. [NUCLEO-DEMO] IF algún modelo no completó sus sondeos y no se excedió el presupuesto THEN THE SYSTEM SHALL cerrar la corrida como `parcial`.
6. [NUCLEO-LANZAMIENTO] IF ocurre un error irrecuperable THEN THE SYSTEM SHALL cerrar como `fallida` con el motivo.

## R13. Operador

1. [NUCLEO-DEMO] WHEN llega `POST /auditoria/corridas` con llave válida THE SYSTEM SHALL crear la corrida del (periodo, modo) o devolver la existente.
2. [NUCLEO-DEMO] WHEN llega `GET /auditoria/corridas/{id}` con llave válida THE SYSTEM SHALL devolver estado, fase, conteos y costo.
3. [NUCLEO-LANZAMIENTO] WHEN llega `POST /auditoria/corridas/{id}/cancelar` THE SYSTEM SHALL dejar de reservar sondeos y cerrar la corrida como `cancelada` cuando no queden reservas activas.
4. [NUCLEO-LANZAMIENTO] WHEN llega `GET /auditoria/salud` sin credencial THE SYSTEM SHALL devolver solo estado y versión; con llave válida, además el estado de la base de datos, la validación de configuración y los proveedores configurados, sin valores de llaves.
5. [NUCLEO-DEMO] THE SYSTEM SHALL comparar `x-eco-ingesta-key` en tiempo constante.

## R14. Observabilidad

1. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL escribir logs JSON con id de corrida y de lote, construidos solo con una lista permitida de campos.
2. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL tener una prueba que falle si un log contiene un secreto, texto de obra, correo, nombre o llave.
3. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL calcular por corrida sondeos por estado, costo, latencia p50 y p95 por proveedor y errores por tipo en `auditoria_metricas`.
4. [EXTENSION] THE SYSTEM SHALL exponer `GET /auditoria/corridas/{id}/metricas`.
5. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL registrar alertas en `auditoria_alertas` y avisar al operador con un workflow de n8n cuando una corrida termina `fallida` o `parcial`, el costo supera `AUDITORIA_PCT_ALERTA_COSTO` del presupuesto, un control negativo detecta o un control positivo falla.
6. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL documentar en `docs/auditoria/operacion.md` cómo correr, reanudar, cancelar, rotar llaves y qué hacer ante cada alerta.

## R15. Privacidad [DECISION]

Nada de esta sección sustituye asesoría legal.

1. [NUCLEO-DEMO] THE SYSTEM SHALL tener `auditoria_preferencias(creador_id, auditoria_activa, auditar_prohibidas, correo_activo, idioma_informe)`.
2. [NUCLEO-DEMO] WHEN un titular no tiene preferencia THE SYSTEM SHALL aplicar `AUDITORIA_CONSENTIMIENTO_POR_DEFECTO`. Recomendado: `opt_in` [DECISION].
3. [NUCLEO-DEMO] THE SYSTEM SHALL no sembrar ni sondear obras de titulares sin consentimiento.
4. [NUCLEO-DEMO] THE SYSTEM SHALL revisar consentimiento y regla de la obra al planear y otra vez al reservar cada sondeo, y marcar `omitido` los que ya no cumplan.
5. [NUCLEO-DEMO] THE SYSTEM SHALL excluir de la auditoría las obras con regla `prohibido` [DECISION D2: recomendado excluir].
5b. [NUCLEO-DEMO] THE SYSTEM SHALL enviar texto de obras a proveedores externos solo en sondeos `prefijo` y `continuacion` de obras con regla en `AUDITORIA_PREFIJO_REGLAS` (provisional `libre`); a las obras de pago solo se les envía el título [DECISION D8].
6. [NUCLEO-LANZAMIENTO] WHEN un titular desactiva la auditoría THE SYSTEM SHALL dejar de sondear sus obras desde el siguiente lote y retirar sus canarios sembrados.
7. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL ofrecer `auditoria_borrar_datos_de_creador(creador_id)`, invocable solo por el operador, que retire canarios y borre todos los datos de auditoría del titular.
8. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL documentar en `docs/auditoria/privacidad.md` la lista de subencargados (qué proveedor recibe qué datos), que los compradores reciben por `/consulta` el texto del fragmento modificado con el canario (punto para los términos con titulares y compradores), un borrador de aviso y términos marcado "requiere revisión legal" y la verificación de que los proveedores no usan los prompts para entrenar, obligatoria antes de activar el modo `real`.
9. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL documentar que el titular puede leer su propio canario (`obras.canario`, RLS de P1), que la evidencia es la corrida preregistrada y no el desconocimiento del secreto, y que si el titular republica su canario una detección deja de distinguir su copia de la servida por ECO.

## R16. Ambientes y despliegue

1. [NUCLEO-DEMO] THE SYSTEM SHALL validar la configuración al arrancar y, si falta o es inválida alguna variable, responder con la lista de nombres faltantes sin imprimir valores.
2. [NUCLEO-DEMO] THE SYSTEM SHALL distinguir `ECO_ENTORNO` = `desarrollo`, `pruebas` o `produccion`.
3. [NUCLEO-LANZAMIENTO] WHILE `ECO_ENTORNO = produccion` y `ECO_PERMITIR_SIMULADO` no es `true` THE SYSTEM SHALL rechazar corridas `simulado`, el seed de demo y los informes con `modo=simulado`.
4. [NUCLEO-DEMO] THE SYSTEM SHALL escribir migraciones idempotentes, con nota de reversión en el encabezado.
5. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL tener CI en `.github/workflows/` que ejecute `deno lint`, `deno fmt --check` y `deno test` sobre el código del módulo, valide `docs/openapi.yaml` y aplique todas las migraciones en una base limpia y luego las de auditoría una segunda vez.

## R17. Internacionalización

1. [NUCLEO-DEMO] THE SYSTEM SHALL guardar plantillas de prompt, de canario, de correo, de resumen y de `limites[]` en `auditoria_plantillas(clave, idioma, version)`.
2. [NUCLEO-DEMO] THE SYSTEM SHALL cargar `es` y `en` con una migración de datos.
3. [NUCLEO-DEMO] WHEN se agrega un idioma THE SYSTEM SHALL funcionar solo con insertar sus plantillas.
4. [NUCLEO-DEMO] IF una obra tiene un idioma sin plantilla THEN THE SYSTEM SHALL usar `ECO_IDIOMA_POR_DEFECTO` y registrar el respaldo en el sondeo y en el log.
5. [NUCLEO-DEMO] WHEN arranca THE SYSTEM SHALL comprobar que el idioma por defecto tiene todas las claves requeridas, incluidos los límites obligatorios.
6. [NUCLEO-DEMO] THE SYSTEM SHALL elegir el idioma del informe y del correo por `?idioma=`, luego `idioma_informe`, luego `ECO_IDIOMA_POR_DEFECTO`.

## R18. Límites fijos

1. [NUCLEO-DEMO] THE SYSTEM SHALL incluir en `limites[]`, en el correo y en la documentación: solo detecta reproducción literal; no detecta texto reescrito o parafraseado ni un canario borrado; no marca hacia atrás lo que un modelo ya absorbió; es evidencia probabilística y base de negociación, no garantía legal; el canario servido solo detecta fugas de lo servido por ECO; una detección prueba la procedencia de la cadena, no ilegalidad; no encontrar nada no prueba que no hayan usado la obra.
2. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL documentar en `docs/auditoria/metodologia.md` que los controles solo detectan fallas del pipeline, que la protección contra falsos positivos viene de p0, y la cota superior de la tasa de falsos positivos con 0 detecciones en n controles.

## R19. Corrección del alta de titulares

1. [NUCLEO-LANZAMIENTO] WHEN se crea un usuario en Auth con `email_confirmed_at` nulo THE SYSTEM SHALL crear un titular nuevo sin email y sin enlazarlo a ningún titular existente.
2. [NUCLEO-LANZAMIENTO] WHEN se crea o confirma un usuario con `email_confirmed_at` no nulo THE SYSTEM SHALL enlazarlo al titular existente con ese email y sin usuario, o poner el email en su propio titular si nadie lo tiene.
3. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL aplicarlo con una migración nueva que reemplace `public.alta_creador`, con nota de reversión, prueba SQL y registro en `docs/auditoria/cambios-en-otros-modulos.md`.

## R20. Documentación

1. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL entregar en `docs/auditoria/`: `metodologia.md`, `operacion.md`, `privacidad.md`, `como-correr-y-probar.md`, `informe-contrato.md` (con la sección "Activar o desactivar la auditoría"), `contexto-para-p3.md`, `limites-conocidos.md` y `cambios-en-otros-modulos.md`.
2. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL redactar `contexto-para-p3.md` como contexto y contratos, sin órdenes.
3. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL listar en `limites-conocidos.md`, con archivo y línea, lo que este spec no corrige.

## R21. Pruebas

1. [NUCLEO-DEMO] Unitarias de estadística, generador de canarios (entropía y unicidad) y detector con normalización.
2. [NUCLEO-DEMO] Valores de referencia de la binomial y de Holm calculados offline con scipy y statsmodels y fijados en las pruebas.
3. [NUCLEO-DEMO] Sembrar y retirar un canario deja el fragmento igual que antes (mismo hash), con la función de embedding inyectada.
3b. [NUCLEO-LANZAMIENTO] Prueba de humo de siembra y retiro dentro del Edge Runtime con el embedding real.
4. [NUCLEO-DEMO] Generador de datos sintéticos (N titulares × M obras, semilla, sin ids fijos) y prueba de punta a punta con al menos 3 titulares: uno sin obras, uno con una y uno con muchas.
5. [NUCLEO-DEMO] RLS: el titular A no ve datos del B; con su JWT, por PostgREST, un titular no ve filas `simulado` ni de corridas en curso o sin publicar, aunque sean suyas; `anon` no ve nada.
6. [NUCLEO-DEMO] Autorización y paginación de `/informe`.
7. [NUCLEO-LANZAMIENTO] Monte Carlo con semilla: falsos positivos bajo H0 ≤ alfa y potencia bajo el mock con probabilidad conocida.
8. [NUCLEO-LANZAMIENTO] Prueba que mata un lote a la mitad y comprueba que reanudar no duplica ni pierde sondeos.
9. [NUCLEO-LANZAMIENTO] Carga en modo `simulado` con N ≥ 200 titulares: tiempo bajo un máximo configurable, costo dentro del presupuesto y aislamiento.
10. [NUCLEO-LANZAMIENTO] Contrato de `/informe` contra `docs/openapi.yaml`.

## R22. Reglas de trabajo

1. [NUCLEO-DEMO] WHEN el módulo necesita cambiar un archivo de otro módulo THE SYSTEM SHALL hacer el cambio mínimo, preferir una migración nueva y aditiva, correr `deno test` antes y después, hacerlo en un commit aparte "p4: cambio en modulo ajeno" y registrarlo en `cambios-en-otros-modulos.md` (archivo, qué cambia, por qué, cómo revertir).
2. [NUCLEO-DEMO] THE SYSTEM SHALL usar bucles explícitos, identificadores en español sin eñes, acentos ni signos de puntuación, y secretos solo en variables de entorno o credenciales de n8n.

## R23. Entrega

1. [NUCLEO-LANZAMIENTO] THE SYSTEM SHALL cerrar `tasks.md` con una lista de verificación de lanzamiento, cada punto marcado cumplido o pendiente.

## Decisiones abiertas

| Id | Tema | Valor provisional | Requiere |
|---|---|---|---|
| D1 | Consentimiento por defecto | `opt_in` | Equipo y asesoría legal |
| D2 | Obras `prohibido` | Excluirlas. `auditar_prohibidas` queda reservado, sin efecto en v1 | Equipo y asesoría legal |
| D3 | Retención de prompts y respuestas | 90 días | Equipo y asesoría legal |
| D4 | Uso de prompts por los proveedores para entrenar | Verificar términos de API de cada proveedor antes del modo `real` | Operador y asesoría legal |
| D5 | Base legal y aviso por enviar fragmentos a terceros | Aviso explícito al activar la auditoría | Asesoría legal |
| D6 | Proveedor SMTP | Cualquiera vía credencial de n8n | Persona 4 |
| D7 | Presupuesto y tope por titular | 2.00 USD, 20 % | Equipo |
| D8 | Texto de obra enviado a proveedores externos en `prefijo` y `continuacion` | Solo obras `libre`; las de pago solo `recuerdo` (título, sin texto) | Equipo y asesoría legal |
