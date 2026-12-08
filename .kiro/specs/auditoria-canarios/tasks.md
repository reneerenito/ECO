# Tareas · Auditoría y canarios (Persona 4)

Rama `p4/auditoria`. Cada tarea se cierra solo si cumple su criterio de terminado y `deno test` pasa
(módulo completo, y las pruebas de P1 y P2 si la tarea toca algo suyo). Una tarea que cambia archivos de
otro módulo va en commit aparte "p4: cambio en modulo ajeno" y se registra en
`docs/auditoria/cambios-en-otros-modulos.md`.

Rutas abreviadas: `A/` = `supabase/functions/auditoria/`, `I/` = `supabase/functions/informe/`,
`M/` = `supabase/migrations/`, `D/` = `docs/auditoria/`, `N/` = `n8n/auditoria/`.

Los identificadores de tarea son estables. El orden de ejecución es el orden en que aparecen en este
archivo.

## Conteo

| Etiqueta | Tareas |
|---|---|
| NUCLEO-DEMO | **20** (T0, T1, T1b, T2–T9, T10a–T10d, T11–T15), cerradas por el HITO DEMO |
| NUCLEO-LANZAMIENTO | 17 (T16–T32) |
| EXTENSION | 3 (T33–T35) |
| FUTURO | solo documentado (T36) |
| Verificación de lanzamiento | T37 |

**Si el hito de demo se ve apretado**, estas partes se pueden mover a NUCLEO-LANZAMIENTO sin romper el
punta a punta con el mock:

1. T14 (workflows n8n de corrida y siembra): la demo se maneja con `herramientas/demo.ts`, que llama a
   `avanzar` en bucle.
2. Plantillas `en` de T3: la demo corre con `es`; R17.2 se cumple en lanzamiento.
3. Estrategia por consultas de T9: queda solo la rotación determinista (la interfaz no cambia).
4. Alias `/informe/{creador}` y cabeceras `Deprecation` de T11.
5. Troceado de `holm_ajustar` en T10c: en la demo, una sola llamada con el rango completo (la función
   SQL ya lo admite); el troceado se prueba en T28.

No se mueven: migraciones y RLS, contrato para P3, preregistro, estadística exacta y Holm, canarios y
detector, mock, `ejecutar` con reservas y presupuesto, `/informe` con autorización y paginación, y las
pruebas de RLS y punta a punta.

## Regla sobre el mock y el modo `real` (R4.3)

La fábrica de clientes (T8) rechaza el adaptador `mock` en corridas `real`, en todos los entornos.
Ninguna prueba se salta esa regla. Para probar el camino `real` sin proveedores externos hay dos vías:

* **Corrida real preparada en la base de datos:** la prueba inserta directamente una corrida
  `modo = 'real'` con sus pruebas y sondeos ya evaluados, y la deja en la fase que quiere probar
  (por ejemplo `publicar`). No se llama a ningún modelo.
* **Cliente de prueba inyectado:** `crearMotor({ clientePrueba })` acepta un `ClienteModelo` inyectado
  solo si `ECO_ENTORNO = pruebas`; en cualquier otro entorno lanza error. Ese cliente no es el
  adaptador `mock` ni tiene fila en `auditoria_modelos`, y su uso queda registrado en el log de la
  corrida.

---

## Bloque NUCLEO-DEMO

- [x] **T0. Entorno y línea base** [NUCLEO-DEMO]
  - Instalar Deno 2 y Supabase CLI local. Preparar un entorno Python con `scipy` y `statsmodels` (hoy
    falta `statsmodels`), solo para generar referencias.
  - `A/deno.json` con `fmt`, `lint`, `test` y el mapa de importaciones del módulo.
  - `A/entorno.ejemplo.env` (no `.env.example`: el `.gitignore` del repo ignora `.env.*`) con los nombres de design §4 y valores falsos.
  - Borrar `D/solicitudes/`. Son borradores sin versionar de solicitudes a P1 y P2, y el alcance ya no
    usa solicitudes.
  - Correr las pruebas existentes de P1 y P2 y anotar el resultado como línea base en
    `D/cambios-en-otros-modulos.md`.
  - **Terminado:** `deno --version` y `supabase db reset` corren sin errores. Las pruebas existentes
    pasan, o sus fallas previas quedan anotadas.
  - Depende de: —
  - **Notas de cierre (2026-12-08):**
    - Deno 2.9.8 quedó en `~/.deno/bin` y Supabase CLI 3.5.0 en `~/.local/bin`.
    - El entorno Python está en `~/.cache/eco-auditoria-venv`, fuera del repo.
    - `supabase start` completo falló por memoria (5.7 GB). Funciona con
      `supabase start -x studio,imgproxy,vector,logflare,realtime,mailpit,postgres-meta,supavisor`.

- [x] **T1. Migración de tablas y RLS** [NUCLEO-DEMO] (R7, R6, R11, R12)
  - `M/20261210000100_auditoria_tablas.sql` según design §5.1 y §5.2, con `visible_titular`, nota de
    reversión y guardas de idempotencia.
  - **Terminado:** `supabase db reset` aplica la migración y reaplicar el archivo con `psql` no falla.
    `\dp` muestra RLS activa en las 9 tablas y ningún privilegio para `anon`.
  - Depende de: T0
  - **Notas de cierre (2026-12-08):**
    - El `psql` 14 del sistema no ejecuta `\dp` contra el servidor 17. Se usa
      `docker exec supabase_db_eco psql -U postgres`, y CI (T31) debe usar un cliente 17.
    - Se agregaron checks que el diseño no listaba: canario real con titular, control con corrida,
      sondeo de obra con obra y titular, y `k_detecciones <= n_sondeos`.

- [x] **T1b. Contrato de `/informe` y contexto para P3, primera versión** [NUCLEO-DEMO] (R8, R20.2)
  - Reescribir `D/informe-contrato.md` y crear `D/contexto-para-p3.md`. Ambos deben ser autocontenidos,
    para que un agente de IA construya el panel y el reparto sin leer este spec. Solo contienen contexto
    y contratos, sin órdenes.
  - `D/informe-contrato.md`:
    - Rutas `/informe/v1/{creador}` y alias `/informe/{creador}` con `Deprecation`.
    - Autenticación: JWT del titular o `x-eco-ingesta-key`.
    - Parámetros: `mes`, `modo`, `idioma`, `limite`, `cursor`.
    - Ejemplo JSON completo con todos los campos de R8.8, incluidos `cobertura`, `pagina` y `limites[]`.
    - Campos de compatibilidad con `openapi.yaml`: `umbral`, `canario_detectado`, `p_valor`.
    - Tabla de errores con código HTTP y `codigo`, incluido 403 `modo_no_permitido` cuando un JWT pide
      `modo=simulado`.
    - Paginación: cursor opaco, orden estable y totales calculados sobre todo el conjunto.
    - Casos 200 especiales: titular sin obras y auditoría inactiva.
    - Sección "Activar o desactivar la auditoría": upsert en `auditoria_preferencias` con el JWT
      (ejemplo con `supabase-js`), columnas que se pueden escribir, política RLS que lo permite y efecto
      en el siguiente lote.
  - `D/contexto-para-p3.md`:
    - **Estado de cada endpoint.** Una tabla lista cada endpoint que P3 puede usar con su estado:
      `implementado` o `planeado (Tnn)`. Al escribir T1b todos están `planeado`: `/informe/v1/{creador}`
      (T11), `POST /auditoria/creadores/{id}/borrar` (T23), `GET /auditoria/baja` (T22) y
      `GET /auditoria/canarios/nota/{obra}` (T34). Cada una de esas tareas cambia su fila a
      `implementado` como parte de su criterio de terminado.
    - Contrato resumido con enlace al anterior.
    - Lectura directa de `auditoria_resultados` con `select` explícito de las columnas concedidas
      (lista exacta). Un `select *` da `permission denied`, porque el permiso es por columna.
    - Qué filas ve el titular: solo las de modo `real` y corridas publicadas.
    - No mostrar `obras.canario` salvo en modo `publicado`, y por qué.
    - Quién dispara la baja: el operador, con `POST /auditoria/creadores/{id}/borrar` (planeado, T23), y
      qué borra.
    - Requisitos multi-titular para el panel: RLS con la sesión, sin ids fijos ni datos del seed.
    - Requisitos multi-titular para el reparto: recorrer a todos los titulares en lotes, idempotente
      con el único `(creador_id, periodo_inicio, periodo_fin)` de `pagos`, y comisión leída de datos, no
      fija.
    - La vista de operador va separada de la del titular.
    - **Sección "Demo".** El titular nunca ve datos de modo `simulado`: ni RLS ni `/informe` con su JWT
      se los entregan. Para mostrar una corrida simulada, el **servidor** del panel pide
      `/informe/v1/{creador}?modo=simulado` con `x-eco-ingesta-key`. La llave nunca llega al navegador.
      El panel muestra el rótulo `"SIMULACION"` del campo `rotulo` de forma visible junto a los
      resultados.
  - **Terminado:** los nombres de columnas y permisos de ambos documentos coinciden con
    `M/20261210000100_auditoria_tablas.sql`, y todos los endpoints figuran como `planeado` con su tarea.
    Los dos documentos se pueden entregar a P3 sin más contexto. T11 los ajusta si la implementación
    cambia algo, y T32 los completa.
  - Depende de: T1
  - **Notas de cierre (2026-12-08):**
    - La verificación por PostgREST con un usuario temporal encontró que el `upsert` de `supabase-js`
      fallaba con 403. PostgREST genera `on conflict do update set creador_id = excluded.creador_id`, y
      `authenticated` no tenía `update (creador_id)`.
    - Se corrigió en `M/20261210000100_auditoria_tablas.sql`, que no está publicada, y en design §5.2.
      Es seguro porque la política exige `creador_id = mi_creador_id()` antes y después.
    - Después de la corrección pasan: upsert al activar y al desactivar, update parcial, upsert con el
      id de otro titular rechazado por RLS, `select *` de resultados con 403, `select` explícito con
      200, y `anon` con 401.

- [x] **T2. Funciones SQL y triggers** [NUCLEO-DEMO] (R6, R8, R10, R11, R12)
  - `M/20261210000200_auditoria_funciones.sql` con estas funciones:
    - `consentimiento`, `preregistrar`, `tomar_lote`.
    - `reservar_sondeos`: el presupuesto global queda activo. El tope por titular y el límite por
      minuto quedan como parámetros y se prueban en T19.
    - `guardar_sondeo`, `holm_ordenar`, `holm_ajustar`, `publicar_corrida`.
  - Triggers de inmutabilidad y de preregistro.
  - Permisos de ejecución solo para `service_role`.
  - `A/pruebas_bd/preregistro.bd.test.ts`.
  - **Terminado:** la prueba de preregistro pasa, y `authenticated` recibe "permission denied" al
    ejecutar cualquier función `auditoria_*`.
  - Depende de: T1
  - **Notas de cierre (2026-12-08):**
    - `pruebas_bd/preregistro.bd.test.ts` tiene 9 pruebas. `pruebas_bd/funciones_humo.bd.test.ts` tiene
      5 pruebas de humo de reservar, guardar, Holm (comparado con `holmEnMemoria`) y publicar, porque
      PL/pgSQL solo detecta errores de columnas al ejecutar.
    - Las ayudas comunes están en `pruebas_bd/ayudas/bd.ts`, con datos aleatorios que se borran al
      terminar.
    - El tope por titular y el límite por minuto ya están implementados en `reservar_sondeos`; sus
      pruebas a fondo siguen en T19.
    - Funciones agregadas al diseño: `auditoria_sha256` y `auditoria_soltar_lote`.
    - `deno.json` importa `npm:postgres@3`. Las pruebas de BD corren con `--no-lock` hasta integrar
      `deno.lock` cuando termine la otra sesión.

- [x] **T3. Plantillas es y en** [NUCLEO-DEMO] (R17, R18)
  - `M/20261210000400_auditoria_plantillas_datos.sql` con todas las claves de design §15 en `es` y `en`,
    incluidos los 7 límites, con `on conflict do nothing`.
  - En los dos idiomas, `prompt.control_positivo` muestra el secreto con el formato
    `XXXX-XXXX-XXXX-XXXX` (marcador `{secreto}` ya formateado con guiones). El mock reconoce así el
    control positivo (design §8.3).
  - **Terminado:** el conteo de claves requeridas por idioma da el total esperado en ambos idiomas, y
    `prompt.control_positivo`, renderizado con un secreto de prueba, contiene una cadena que cumple
    `[0-9A-Z]{4}(-[0-9A-Z]{4}){3}` en `es` y en `en`.
  - Depende de: T1
  - **Notas de cierre (2026-12-08):**
    - `pruebas_bd/plantillas_datos.bd.test.ts` tiene 7 pruebas que leen las filas reales de la base y
      comprueban:
      - las 21 claves en `es` y `en`;
      - el formato del control positivo;
      - los marcadores exactos por clave;
      - que ninguna plantilla contiene algo con forma de secreto;
      - que `SIMULACION` es fijo;
      - que los límites `es` coinciden con `informe-contrato.md`;
      - que el mock reconoce el control positivo y la anclaje armados con las plantillas reales;
      - que reaplicar la migración no cambia filas.
    - Los marcadores por clave quedaron documentados en design §15 y en el encabezado de la migración.
    - La migración de vistas de T21 se renombró a `20261210000700_auditoria_vistas.sql`, para no quedar
      con un número menor que una migración ya aplicada.

- [x] **T4. Configuración, plantillas y registro** [NUCLEO-DEMO] (R16.1–2, R17.3–6, R14.1)
  - `A/config.ts`: valida la configuración y devuelve la lista de faltantes sin valores.
  - `A/plantillas.ts`: render con marcadores, respaldo de idioma y comprobación de claves al arrancar.
  - `A/registro.ts`: lista permitida de campos y filtros de design §14.
  - Pruebas `config.test.ts`, `plantillas.test.ts` y una prueba básica de `registro.ts` (un campo no
    permitido se descarta).
  - **Terminado:** las pruebas pasan, y un entorno vacío produce un error que nombra cada variable
    obligatoria.
  - Depende de: T0

- [x] **T5. Motor estadístico** [NUCLEO-DEMO] (R5.1–5.9)
  - `A/estadistica.ts`: `mulberry32`, `lgamma`, `logCombinaciones`, `logSumaExp`, `logBinomialCola`,
    `cotaP0`, `holmEnMemoria` (referencia para pruebas), `nivelDe`, `VERSION_METODOLOGIA`.
  - `A/pruebas/generar_referencias.py` produce `A/pruebas/referencias.json` con:
    - binomial con n hasta 50 y p0 entre 1e-25 y 0.5;
    - `gammaln`;
    - Holm con 3 familias, incluidos empates y p = 1.
  - **Terminado:** `estadistica.test.ts` coincide con las referencias con error relativo < 1e-9 en
    log-espacio. Ninguna función usa red ni BD, y los bucles son explícitos.
  - Depende de: T0

- [x] **T6. Generador de canarios y detector** [NUCLEO-DEMO] (R1.1–2, R2.1, R1.12)
  - `A/canarios.ts`: `generarSecreto(fuente)`, formato, `entropiaBits`, `textoCanario`.
  - `A/detector.ts`: `normalizar`, `contieneSecreto`, `buscarControles`.
  - **Terminado:** pasan `canarios.test.ts` (80 bits, 100 000 secretos sin repetir, chi cuadrado) y
    `detector.test.ts` (casos de design §19).
  - Depende de: T0

- [x] **T7. Sembrador de canarios** [NUCLEO-DEMO] (R1.3–1.11)
  - `A/sembrador.ts`: `SembradorFragmentos(db, embeber)` y `SembradorSimulado(db)`. Incluye reanudar
    una siembra a medias y retirar con verificación por hash.
  - `A/pruebas_bd/siembra.bd.test.ts` con **embedding inyectado** (determinista, 384 dims).
  - Registrar en `D/cambios-en-otros-modulos.md` las escrituras de datos en `fragmentos` y `obras`.
  - **Terminado:**
    - sembrar no cambia `obras.hash_sha256`;
    - retirar deja el hash del contenido igual al anterior;
    - con contenido modificado da `contenido_modificado` sin escribir;
    - repetir una siembra a medias no duplica.
  - Depende de: T2, T6
  - **Notas de cierre (2026-12-08):**
    - La lógica atómica está en `M/20261210000450_auditoria_siembra.sql`, con funciones para preparar
      y aplicar la siembra y el retiro, más la siembra simulada. `sembrador.ts` solo calcula el
      embedding y llama a esas funciones con una `rpc` inyectada.
    - `pruebas_bd/siembra.bd.test.ts` tiene 11 pruebas con embedding inyectado.
    - Pruebas de P1 y P2: 22 pasan antes y 22 después.
    - Comprobado en el stack local, con datos sintéticos: un fragmento sembrado se reindexa con
      `/obras/reindexar`, `buscar_fragmentos` y `/consulta` lo devuelven con el canario en `contenido`,
      y ninguna de las dos expone `canario` ni `canario_insertado_en`.
    - `supabase functions serve` necesita `--no-verify-jwt`, como el despliegue de `/consulta`.
    - En local, `/obras/reindexar?limite=50` agota el worker (`WorkerResourceExhausted`) y con
      `limite=3` funciona. Va a `limites-conocidos.md` en T32.

- [x] **T8. ClienteModelo y modelo mock** [NUCLEO-DEMO] (R3.2–3.3, R4.3)
  - `A/clientes/tipos.ts`: interfaz y `ErrorModelo`.
  - `A/clientes/mock.ts`: modelo mock de design §8.3.
  - `A/clientes/fabrica.ts`: crea el cliente según `adaptador` y **rechaza `mock` en modo `real` en
    todos los entornos**. Acepta un cliente de prueba inyectado solo con `ECO_ENTORNO = pruebas` (ver
    "Regla sobre el mock y el modo real").
  - **Terminado:** pasan `mock.test.ts` y `fabrica.test.ts`:
    - las mismas entradas dan la misma respuesta;
    - las probabilidades 1 y 0 se respetan, y `contaminar` emite el secreto indicado;
    - pedir `mock` para una corrida `real` lanza error en `desarrollo`, `pruebas` y `produccion`;
    - un cliente de prueba inyectado se acepta con `ECO_ENTORNO = pruebas` y una fila
      `adaptador = 'prueba'` creada dentro de la prueba, y se rechaza en `desarrollo` y `produccion`.
  - Depende de: T5

- [x] **T9. Selección y prompts** [NUCLEO-DEMO] (R3.4–3.6, R10.1–10.2, R15.5–5b)
  - `A/seleccion.ts`: `EstrategiaSeleccion` y `EstrategiaMixta`.
  - `A/prompts.ts`: prompts por tipo con plantillas, `prefijo` solo para las reglas de
    `AUDITORIA_PREFIJO_REGLAS`, y cálculo de `cota_usd` y `hash_prompt`.
  - **Terminado:** pasan `seleccion.test.ts` y `prompts.test.ts`:
    - la selección es determinista por semilla;
    - una obra de pago solo recibe `recuerdo`;
    - las obras `prohibido` quedan excluidas;
    - ningún prompt de obra ni de control negativo contiene un secreto.
  - Depende de: T4, T6
  - **Notas de cierre (2026-12-08):**
    - `seleccion.ts` tiene 7 pruebas. El resultado no depende del orden de entrada, porque ordena por
      id antes de barajar. Además, en 6 corridas sucesivas se auditan todas las obras de un titular.
    - `prompts.ts` tiene 9 pruebas, que usan las plantillas reales leídas del archivo de migración
      (`pruebas/ayudas/plantillas_migracion.ts`). Si se le pasa por error el contenido con el canario,
      lanza `prompt_con_secreto`.
    - La cota de costo se redondea hacia arriba a 6 decimales.

- [x] **T10a. Fases sembrar, planear y preregistrar** [NUCLEO-DEMO] (R1, R2.1–2.2, R2.5, R6, R10.1–10.2, R15.3–15.5b)
  - `A/fases/sembrar.ts`, `A/fases/planear.ts`, `A/fases/preregistrar.ts` y `A/fases/motor.ts`. El motor
    despacha por fase y guarda el cursor y el avance de fase en la misma transacción.
  - Planear crea pruebas, sondeos, controles negativos (1:1, con mínimo) y un control positivo por
    modelo, con `on conflict do nothing`.
  - Prueba `A/pruebas_bd/fases_planeacion.bd.test.ts`:
    - planear dos veces da los mismos conteos;
    - `pruebas_planeadas` y `sondeos_planeados` coinciden con las filas;
    - `hash_prompts` es reproducible con la misma semilla para los prompts de obra y de control negativo; el
      control positivo usa un secreto aleatorio por diseño, así que su hash no se compara entre corridas;
    - tras el preregistro, insertar un sondeo falla;
    - un titular sin consentimiento no tiene canarios ni sondeos.
  - **Terminado:** la prueba pasa.
  - Depende de: T2, T3, T7, T8, T9
  - **Notas de cierre (2026-12-08):**
    - `fases_planeacion.bd.test.ts` tiene 11 pruebas (la de conteos corre en `simulado` y en `real`).
    - El motor (`fases/motor.ts`) toma el arriendo, relee la corrida con bloqueo y guarda cursor y avance
      de fase en la misma transacción del lote. Las fases con llamadas externas (`ejecutar`) tendrán
      `transaccional = false`.
    - Acceso a la base con el cliente `postgres` (`bd.ts`): en producción necesita `SUPABASE_DB_URL`
      (la inyecta Supabase); su validación en `config.ts` queda para T10d.
    - Los controles solo se crean si hay sondeos de obras. Un titular que ya tiene pruebas en la corrida
      conserva sus obras al replanear (no se vuelve a seleccionar).
    - El `hash_prompts` no coincide entre dos corridas porque el control positivo lleva un secreto
      aleatorio; sí coinciden los hashes de los prompts de obra y de control negativo.

- [x] **T10b. Fase ejecutar con reservas y presupuesto global** [NUCLEO-DEMO] (R3.7, R8, R10.4–10.7, R12.2–12.4)
  - `A/fases/ejecutar.ts`: arriendo, reserva por lotes, llamada al `ClienteModelo`, detector y guardado
    uno por uno. Corta al llegar a `LOTE_MAX_SEGUNDOS`.
  - Al reservar, marca `omitido` lo que perdió consentimiento o regla permitida.
  - Cada `PeticionModelo` lleva `clave` (la `clave_idempotencia` del sondeo) y `tipo` (el tipo de
    sondeo), según design §8.2.
  - Cada llamada va dentro de `conReintentos` (design §8.4). Sus `reintentos` se guardan en el sondeo.
  - `ReintentoDiferido` deja el sondeo en `pendiente` con `no_antes_de = ahora + esperaMs`, sin
    marcarlo como error, y el lote sigue con otros sondeos.
  - Si el adaptador devuelve `tokensEntrada` o `tokensSalida` en `null`, se cobra la `cota_usd` del
    sondeo y se anota `error = 'tokens_estimados'`.
  - Prueba `A/pruebas_bd/fase_ejecutar.bd.test.ts`:
    - cada llamada al cliente recibe la `clave` y el `tipo` de su sondeo (cliente que registra las
      peticiones);
    - un 429 con `Retry-After` mayor que el tope deja el sondeo `pendiente` con `no_antes_de` y sin
      costo, y el siguiente lote no lo reserva antes de esa hora;
    - con tokens `null`, el costo guardado es la cota y `error = 'tokens_estimados'`;
    - dos lotes concurrentes no toman el mismo sondeo;
    - repetir un lote no duplica costo ni resultados;
    - una reserva vencida vuelve a `pendiente` y su cota pasa a `costo_incierto_usd`;
    - con un presupuesto bajo quedan sondeos sin reservar y el gasto queda ≤ presupuesto;
    - un `guardar_sondeo` con un `lote_id` viejo no escribe.
  - **Terminado:** la prueba pasa.
  - Depende de: T10a
  - **Notas de cierre (2026-12-08):**
    - `fase_ejecutar.bd.test.ts` tiene 11 pruebas. El adaptador `prueba` y `crearMotor({ clientePrueba })`
      solo funcionan con `ECO_ENTORNO = pruebas` (`crearMotor` lanza `cliente_prueba_no_permitido`
      en otro entorno) y cada lote que lo usa deja el aviso `cliente_prueba_en_uso`.
    - `ejecutar` no es transaccional. Termina cuando no hay reservados, ni sondeos esperando un
      `Retry-After`, ni sondeos que sigan cabiendo en el presupuesto (los que quedan sin reservar por
      presupuesto los resuelve `cerrar` en T10d). Con `cancelacion_pedida` termina sin reservados.
    - Un error de configuración del modelo (p. ej. adaptador no permitido) deja sus sondeos en `error`
      con `tipo_error = 'configuracion'` y no frena a los demás. Si el canario se retiró entre planear y
      ejecutar, el sondeo queda en `error` (`sin_objetivo`) sin llamar al modelo.
    - Al guardar un sondeo `ok` con tokens completos se cobra `ceil6(tokens · precio / 1e6)`.
    - Cuidado con `jsonb` en `postgres.js`: `${JSON.stringify(x)}::jsonb` codifica dos veces; se usa
      `::text::jsonb`.

- [x] **T10c. Fases validar, evaluar, holm_ordenar y holm_ajustar** [NUCLEO-DEMO] (R2.3–2.6, R5.2–5.6)
  - `A/fases/validar.ts`, `A/fases/evaluar.ts` y `A/fases/holm.ts`.
  - Prueba `A/pruebas_bd/fases_evaluacion.bd.test.ts`:
    - un control positivo fallido o un control negativo detectado invalida solo a ese modelo;
    - `log_p_crudo` coincide con `logBinomialCola`;
    - el Holm en SQL sobre una familia de 300 pruebas coincide con `holmEnMemoria`, tanto en un lote
      como en lotes de 50;
    - las pruebas no evaluadas quedan con p = 1.
  - **Terminado:** la prueba pasa.
  - Depende de: T10b
  - **Notas de cierre (2026-12-09):**
    - `fases_evaluacion.bd.test.ts` tiene 5 pruebas (el Holm de 300 corre en un lote y en lotes de 50).
    - La validez de un modelo no tiene columna: `validar` crea las alertas `control_positivo` y
      `control_negativo` (una por modelo) y `evaluar` la recalcula de los sondeos con `validezDeModelos`.
      Un control positivo que no terminó `ok` (error, pendiente u omitido) invalida al modelo.
    - Decisión conservadora: las pruebas de un modelo inválido y las sin sondeos `ok` conservan
      `log_p_crudo = 0` (p = 1), aunque `n_sondeos` y `k_detecciones` sí se guardan. Así no inflan ni
      desplazan a las demás en la familia de Holm. El nivel `invalido` lo asigna `resumir` (T10d).
    - `holm_ordenar` deja `cursor_fase = '0'` para `holm_ajustar` con `ResultadoFase.cursorSiguiente`.

- [x] **T10d. Fases resumir, cerrar y publicar, y endpoints de `auditoria`** [NUCLEO-DEMO] (R4, R7.2, R12.1, R12.5, R13.1–13.2, R13.5)
  - `A/fases/resumir.ts`: niveles y conteos.
  - `A/fases/cerrar.ts`: estados `completada`, `parcial` y `abortada_presupuesto`.
  - `A/fases/publicar.ts`: escribe `auditorias` solo en modo `real` y marca `visible_titular`.
  - `A/index.ts` con los endpoints `POST /corridas`, `GET /corridas/{id}`, `POST /corridas/{id}/avanzar`
    (409 `lote_en_curso`), `POST /canarios/sembrar` y `POST /canarios/retirar`. La llave se compara en
    tiempo constante y los errores usan `_shared/http.ts`.
  - Si `supabase/config.jsonc` necesita `verify_jwt = false` para la función, hacer el cambio mínimo y
    registrarlo.
  - Prueba `A/pruebas_bd/endpoints_auditoria.bd.test.ts`:
    - sin llave o con una llave incorrecta responde 401;
    - con el mock, una corrida **simulada** llega a `terminada` solo con llamadas a `avanzar`, no
      escribe en `auditorias` y no marca `visible_titular`;
    - **publicación real sin mock:** una corrida `real` preparada directamente en la base de datos
      (pruebas y sondeos ya evaluados, fase `resumir`) avanza por `avanzar` hasta `terminada`, escribe
      una fila en `auditorias` por (obra, modelo) y marca `visible_titular`. No se llama a ningún modelo;
    - `POST /corridas` con `modo = real` y solo el modelo mock activo falla con el error de la fábrica;
    - repetir `avanzar` sobre una corrida terminada no llama al modelo.
  - **Terminado:** la prueba pasa.
  - Depende de: T10c
  - **Notas de cierre (2026-12-09):**
    - `endpoints_auditoria.bd.test.ts` tiene 8 pruebas, ejecutadas contra el manejador con objetos `Request`
      (`manejador.ts`); `index.ts` solo arma las dependencias de producción y llama a `Deno.serve`.
    - `config.ts` valida `SUPABASE_DB_URL` como obligatoria (debe ser `postgres://` o `postgresql://`; su
      valor nunca aparece en los errores) y guarda `ingestaSecret` y `dbUrl`. También acepta
      `AUDITORIA_MOCK_PROBABILIDAD` (defecto 0) y `AUDITORIA_MOCK_SEMILLA` para el mock de las corridas
      simuladas lanzadas por la API.
    - Decisiones conservadoras: `POST /corridas` valida los modelos con la fábrica al crear; con solo el
      mock activo en modo `real` devuelve 400 con el código de la fábrica (`mock_no_permitido_en_real`);
      sin modelos activos, 400 `sin_modelos_activos`. `cerrar` marca `abortada_presupuesto` si quedan
      sondeos `pendiente` o `reservado` (ejecutar solo termina así por presupuesto), `parcial` si hay un
      sondeo en `error` y `cancelada` (que no se publica) si se pidió cancelar.
    - `avanzar` sobre una corrida con fase `terminada` responde 200 `terminada: true` sin llamar al modelo.
    - `verify_jwt`: no hay sección de funciones en `supabase/config.jsonc` y las demás funciones se
      despliegan con `--no-verify-jwt`; no se cambió ningún archivo de configuración. Local: `functions serve
      --no-verify-jwt`.

- [x] **T11. Edge Function `informe`** [NUCLEO-DEMO] (R8)
  - `I/index.ts` y `I/consultas.ts`. `consultasInforme(db, creadorId, ...)` es el único punto de acceso
    a datos: usa `service_role` y filtra por `creador_id`.
  - Cubre:
    - validación de parámetros y autenticación;
    - 403 por propiedad, y 403 cuando un JWT pide `modo=simulado`;
    - 404 y los casos 200 especiales;
    - paginación por cursor y textos por idioma;
    - ruta `/informe/v1/` y alias con `Deprecation`.
  - Ajustar `D/informe-contrato.md` si algo cambió respecto a T1b, y actualizar la sección `/informe`
    de `docs/openapi.yaml`.
  - **Terminado:** la respuesta real con datos sintéticos tiene la misma forma que el ejemplo del
    contrato, y `/informe/v1/{creador}` figura como `implementado` en `D/contexto-para-p3.md`.
  - Depende de: T1b, T10d
  - **Notas de cierre (2026-12-09):**
    - La prueba con base de datos vive en `A/pruebas_bd/informe.bd.test.ts` (7 pruebas, contra el manejador con
      objetos `Request` y datos sintéticos) y cubre también casi todo T15 (401, 403, 403 con JWT y
      `modo=simulado`, 400, 404, 200 inactiva y sin obras, 3 páginas). `I/consultas.test.ts` (2 pruebas, sin
      base de datos) verifica con un espía que cada consulta de datos del titular lleva `creador_id`.
    - La forma se compara con el JSON del ejemplo de `D/informe-contrato.md` leído del propio archivo.
    - Decisiones conservadoras: `obras_auditadas` cuenta obras con al menos una prueba en la corrida (no solo
      las evaluadas), como pide design §11.7; las pruebas de un modelo `invalido` muestran `p_crudo = 1` y
      `p_ajustado = 1`; en modo `simulado`, `resumen` empieza con `SIMULACION: `.
    - La función lee con una conexión directa a Postgres (`SUPABASE_DB_URL`, privilegios de servicio) y no con
      `supabase-js`, porque necesita agregados y comparación de tuplas para el cursor; el JWT se valida con
      `auth.getUser` del cliente `service_role`. Reutiliza `validarConfig` de `auditoria`, así que comparte sus
      secretos.
    - Se actualizó `docs/openapi.yaml` (solo la sección `/informe`) y `docs/auditoria/contexto-para-p3.md`.

- [x] **T12. Datos sintéticos, seed de desarrollo y demo** [NUCLEO-DEMO] (R14, R16.3)
  - `A/herramientas/datos_sinteticos.ts`: N titulares, M obras y semilla, con UUID aleatorios, usuarios
    Auth locales y mezcla de reglas e idiomas.
  - `A/herramientas/seed_desarrollo.sql`: fila del modelo mock en `auditoria_modelos`, nunca en
    migraciones.
  - `A/herramientas/demo.ts`: recibe el titular por `ECO_DEMO_CREADOR_ID`, solo crea corridas
    `simulado` y se niega a correr en producción.
  - **Terminado:** dos ejecuciones con la misma semilla producen la misma forma de datos sin ningún id
    fijo, y `demo.ts` con `ECO_ENTORNO=produccion` termina con error.
  - Depende de: T10d
  - **Notas de cierre (2026-12-09):**
    - `herramientas.bd.test.ts` tiene 5 pruebas. El plan de datos (`generarPlan`) es puro y depende solo de la
      semilla; `insertarPlan` crea usuarios de Auth locales (`@sintetico.invalid`), titulares, obras y fragmentos
      con UUID aleatorios y, por defecto, activa el consentimiento.
    - `seed_desarrollo.sql` solo agrega el modelo `eco-mock`; se aplica a mano o lo aplica `demo.ts` si no hay un
      mock activo. No está en ninguna migración.
    - `demo.ts` exige `ECO_DEMO_CREADOR_ID`, activa el consentimiento de ese titular, crea la corrida `simulado`
      (periodo `ECO_DEMO_PERIODO` o el mes anterior) y llama a `avanzar` en bucle. Termina con código 1 con
      `ECO_ENTORNO=produccion` o sin entorno; la prueba lo verifica también como proceso.
    - La prueba del proceso necesita `--allow-run`; el task `test` de `deno.json` ya lo incluye.
    - Decisión conservadora: la planeación recorre a todos los titulares con consentimiento, no solo al de la
      demo; en una base de desarrollo limpia solo hay uno.

- [x] **T13. Pruebas de RLS** [NUCLEO-DEMO] (R7.4–7.6, R21.5)
  - `A/pruebas_bd/rls.bd.test.ts`, por PostgREST con el JWT de 3 titulares:
    - A no ve filas de B;
    - **ningún titular ve filas `simulado` ni de corridas en curso o sin publicar, aunque sean suyas**;
    - cada titular ve sus filas publicadas (de la corrida real preparada en la base, como en T10d);
    - un `select *` sobre `auditoria_resultados` da `permission denied` y el `select` explícito
      documentado en T1b funciona;
    - las preferencias solo son propias;
    - `anon` no ve nada;
    - `authenticated` no lee canarios, sondeos, corridas, modelos, plantillas, envíos, alertas ni
      métricas.
  - **Terminado:** todas las aserciones pasan.
  - Depende de: T10d, T12
  - **Notas de cierre (2026-12-09):**
    - `rls.bd.test.ts` tiene 3 pruebas con 3 usuarios reales de Auth local (alta por la API de administración y
      sesión por contraseña) y llamadas reales a PostgREST. Se salta si no hay API local; toma las claves de
      `ECO_API_URL`, `ECO_ANON_KEY` y `ECO_SERVICE_ROLE_KEY` o de `supabase status -o env` (por eso necesita
      `--allow-run`).
    - Cubre, además de lo pedido: una corrida simulada, una real en curso y una real terminada sin publicar con
      filas de los mismos titulares (ninguna se ve); columnas no concedidas (`creador_id`, `modo`,
      `visible_titular`, `log_p_crudo`, `auditoria_id`) dan `42501`; el titular no escribe ni borra resultados;
      el upsert de la preferencia ajena da 403 y no cambia nada; `auditar_prohibidas` da `42501`; `anon` no
      ve resultados ni preferencias; `authenticated` no ejecuta las funciones `auditoria_*` por RPC.
    - `auditoria_metricas` no existe todavía (T21): hoy responde 404, que cuenta como "no se puede leer".

- [x] **T14. Workflows n8n de corrida y siembra** [NUCLEO-DEMO] (R10.4)
  - `N/auditoria_corrida.json` y `N/auditoria_siembra.json` según design §12, sin URL ni llaves en el
    JSON. El modo de la corrida es un parámetro del workflow (`real` por defecto).
  - **Terminado:** los workflows se importan en n8n y, contra `functions serve` local, el de corrida
    lleva una corrida simulada a `terminada`.
  - Depende de: T10d
  - **Notas de cierre (2026-12-09):**
    - Verificado con n8n 3.4.5 en Docker y `functions serve` local mediante `A/herramientas/probar_n8n.sh`: los dos
      workflows se importan (`n8n import:workflow`) y se ejecutan con `n8n execute`. Resultados: corrida `simulado`
      2026-09 hasta `terminada/completada` sin filas en `auditorias`; repetir el workflow no cambia costo ni sondeos
      (`0.000094/11`); con el arriendo ocupado espera 30 s ante el 409 y termina (42 s); con `max_minutos = 0` corta sin
      avanzar; el de siembra sembró 4 de 4 obras.
    - Ni URL ni llaves en el JSON: credencial «ECO · x-eco-ingesta-key» y `$vars.eco_base_url || $env.ECO_BASE_URL`
      (las variables de n8n requieren licencia; el respaldo por entorno es para instalaciones sin ella).
    - n8n necesita arrancar una vez (`n8n start`) para crear sus llaves de cifrado antes de importar credenciales por
      CLI; el script lo hace dentro del contenedor.
    - `saveDataSuccessExecution: none` en ambos para no guardar respuestas.

- [x] **T15. Pruebas de informe y punta a punta** [NUCLEO-DEMO] (R8, R21.4, R21.6)
  - `A/pruebas_bd/informe.bd.test.ts`:
    - respuestas 401, 403, 403 con JWT y `modo=simulado`, 400 y 404;
    - 200 con auditoría inactiva y 200 sin obras;
    - 3 páginas sin repetir ni omitir filas, con los mismos totales en cada una.
  - `A/pruebas_bd/punta_a_punta.bd.test.ts`, en modo `simulado`, con un titular sin obras, uno con una y
    uno con 12:
    - mock con probabilidad 1 → `evidencia`;
    - mock con probabilidad 0 → `sin_hallazgos`;
    - `contaminar` → `invalido`.
  - **Terminado:** ambas pruebas pasan.
  - Depende de: T11, T12
  - **Notas de cierre (2026-12-09):**
    - `informe.bd.test.ts` se escribió en T11 (7 pruebas): 401, 403, 403 con JWT y `modo=simulado`, 400, 404, 405,
      200 con auditoría inactiva y sin obras, y 3 páginas (5 + 5 + 2) sin repetir ni omitir filas y con totales
      iguales en cada una. T15 agrega `punta_a_punta.bd.test.ts`.
    - `punta_a_punta.bd.test.ts` usa solo `POST /corridas` y `POST .../avanzar` del manejador de `auditoria` y el
      informe con la llave, con 3 titulares (0, 1 y 12 obras; `AUDITORIA_OBRAS_POR_TITULAR=12`): mock con
      probabilidad 1 → `evidencia` en las 12 y la 1; probabilidad 0 → `sin_hallazgos` con p = 1;
      `contaminar` → `invalido` con p = 1, `modelos_invalidos = ['eco-mock/mock-1']`, controles negativos
      detectados y una alerta `control_negativo`. Además comprueba que nada simulado llega a `auditorias`.

- [x] **HITO DEMO (cierra el bloque)** [NUCLEO-DEMO]
  - Arranque: `supabase db reset`, `functions serve` y el modelo mock.
  - Recorrido:
    1. `demo.ts` siembra en modo simulado, crea una corrida simulada y la avanza hasta `terminada`.
    2. `GET /informe/v1/{creador}?modo=simulado` con la llave devuelve un informe rotulado
       "SIMULACION", con niveles, límites y paginación.
    3. El mismo informe pedido con el JWT del titular responde 403.
    4. El informe `real` de ese titular responde 404 `informe_no_disponible`.
  - **Terminado:** el guion es reproducible y está en `D/como-correr-y-probar.md` (borrador), y todas
    las pruebas del bloque pasan.
  - **Notas de cierre (2026-12-09):** el guion está en `D/como-correr-y-probar.md` (§4) y se automatiza con
    `A/herramientas/hito_demo.sh`. Se corrió tras `supabase db reset` y `functions serve --no-verify-jwt` real
    (edge runtime): los 4 pasos dieron lo esperado (11 lotes hasta `terminada`; informe `SIMULACION` con 3 obras, 7
    límites y `siguiente_cursor`; 403 `modo_no_permitido` con el JWT del titular; 404 `informe_no_disponible` en
    `real`). Después, `supabase db reset` y `deno test` completo: 199 + 2 + 22 en verde.
    Hallazgo: dos obras con el mismo título compartían anclaje, y el mock solo recordaba un secreto por anclaje (un
    modelo real tampoco habría podido distinguirlas). Corregido después del HITO: ver «Corrección de anclajes».
    T14 (workflows de n8n) no se hizo en esta tanda: sigue abierta, así que el bloque NUCLEO-DEMO no queda
    totalmente cerrado aunque el recorrido y las pruebas del HITO pasan.

### Corrección de anclajes (2026-12-09, posterior al HITO)

* La plantilla `canario.anclaje` pasó a la versión 2 con `{codigo}` (8 primeros caracteres del UUID de la obra, en
  mayúsculas), en `es` y `en`: migración nueva `M/20261210000800_auditoria_plantillas_anclaje_v2.sql`, sin tocar la
  `0400` ya aplicada. `VERSION_METODOLOGIA` subió a `1.1.0`; design §7.1, §15 y §6.7 actualizados.
* `prompts.ts`: `codigoDeObra`, `codigoDeControl` (mismo aspecto, derivado del índice y de la semilla de la corrida, así
  los hashes de los prompts de control negativo siguen siendo reproducibles) y `anclajeDeTexto`. Los prompts `recuerdo` y
  `prefijo` usan el anclaje **sembrado** (leído de `texto_canario`), no el de la plantilla vigente, así que los canarios
  ya sembrados con la versión 1 siguen alineados con sus prompts.
* El mock elige la anclaje más larga cuando varias aparecen en el prompt.
* Pruebas nuevas: `anclajes.bd.test.ts` (dos obras con el mismo título de titulares distintos: anclajes distintos, cada
  respuesta trae el secreto de su obra y no el de la otra, y con memoria solo de A la detección es de A y B queda
  `sin_hallazgos`), una prueba en `prompts.test.ts` y otra en `mock.test.ts`.

---

## Bloque NUCLEO-LANZAMIENTO

Orden de ejecución: primero T16, T17, T18, T19 y T26; luego el resto.

- [x] **T16. Prueba de humo en Edge Runtime** [NUCLEO-LANZAMIENTO] (R21.3b)
  - `A/pruebas/humo_edge.sh`: `functions serve auditoria` sobre la base local, con siembra y retiro en
    una obra sintética usando el embedding real de gte-small.
  - **Terminado:** el embedding tiene 384 dimensiones y no es nulo tras sembrar y tras retirar, y el
    contenido queda restaurado.
  - Depende de: T10d
  - **Notas de cierre (2026-12-09):** `A/pruebas/humo_edge.sh` pasa contra `functions serve --no-verify-jwt` (edge
    runtime 1.80.0): `POST /auditoria/canarios/sembrar` en modo `real` sembró la obra sintética y el fragmento mediano
    quedó con el canario y `vector_dims(embedding) = 384`; `POST /auditoria/canarios/retirar` respondió `retirado`, el
    MD5 del contenido coincide con el original, el embedding sigue con 384 dimensiones y `obras.canario` quedó en null.
    El script borra el titular sintético al terminar. Avisos: el runtime advierte que la inferencia ONNX integrada
    (`Supabase.ai.Session("gte-small")`) se está considerando para deprecación, lo que afecta a `_shared/embeddings.ts`
    de P1; y `functions serve` se reinicia al detectar cambios en archivos de la carpeta, así que la primera llamada
    tras editar algo puede dar 502.

- [x] **T17. Adaptadores reales y resiliencia** [NUCLEO-LANZAMIENTO] (R3.8, R11.4–11.7)
  - `A/clientes/openai_compatible.ts`, `anthropic.ts`, `gemini.ts` y `A/reintentos.ts`.
  - **Terminado:** `clientes.test.ts` y `reintentos.test.ts` pasan con respuestas grabadas y sin red.
    Cubren 429 con `Retry-After` corto y largo, 5xx, 408, timeout, 4xx sin reintento y formato inválido.
  - Depende de: T8, T10b

- [x] **T18. Modelo caído no invalida a los demás** [NUCLEO-LANZAMIENTO] (R11.7, R12.5)
  - Prueba BD en modo `simulado` con dos modelos mock, uno que siempre falla.
  - **Terminado:** la corrida cierra `parcial` y el modelo que funciona tiene niveles válidos.
  - Depende de: T17, T10d
  - **Notas de cierre (2026-12-09):** `modelo_caido.bd.test.ts` (1 prueba) corre una corrida simulada por la API con
    dos modelos mock y 3 obras: el mock caído (`ConfigMock.falla = 'http_5xx'`) deja todos sus sondeos en `error`
    con `reintentos = 3` y costo 0; el sano los deja `ok`. La corrida cierra `parcial` con alerta `corrida_parcial`;
    el modelo sano tiene `evidencia` en sus 3 pruebas y el caído `invalido` (su control positivo falló, con alerta
    `control_positivo`). Para poder tener un mock distinto por modelo, `configMockDe` recibe ahora el `modelo_id` y
    `ejecutar` arma la configuración del mock por modelo. Prueba extra en `mock.test.ts`.

- [x] **T19. Presupuesto por titular, concurrencia y tasa** [NUCLEO-LANZAMIENTO] (R10.3, R10.8, R12.3–12.4)
  - Concurrencia por modelo en `ejecutar`. Pruebas del tope por titular, de `limite_por_minuto` y del
    cierre `abortada_presupuesto`.
  - **Terminado:** en todas las pruebas el gasto real queda ≤ presupuesto y ningún titular pasa su tope.
  - Depende de: T10b, T10d
  - **Notas de cierre (2026-12-09):** `presupuesto.bd.test.ts` tiene 4 pruebas y en todas verifica que
    `costo_usd + costo_incierto_usd ≤ presupuesto_max_usd`, que ningún titular gasta más de
    `pct_max_por_titular · presupuesto` y que la suma de costos de los sondeos coincide con el de la corrida:
    - tope por titular (0,05 % de 2 USD, dos titulares): cada uno ejecuta algo, quedan sondeos de obra pendientes, los
      controles se ejecutan todos y la corrida cierra `abortada_presupuesto` con alerta `presupuesto_agotado`;
    - presupuesto global de 0,003 USD con tokens nulos (se cobra la cota) y una reserva vencida (costo incierto):
      cierra `abortada_presupuesto` sin pasarse;
    - `limite_por_minuto = 3`: el lote reserva 3, el siguiente en el mismo minuto 0 y, pasado el minuto, 3 más;
    - `concurrencia_maxima` 2, 1 y 4: el máximo de llamadas simultáneas medido coincide con el límite.
    No hizo falta cambiar código: la concurrencia por modelo ya estaba en `ejecutar` (T10b).

- [x] **T26. Corrección de `alta_creador`** [NUCLEO-LANZAMIENTO] (R19)
  - `M/20261210001000_auditoria_alta_creador.sql` y `A/pruebas_bd/alta_creador.bd.test.ts`.
  - Commit aparte "p4: cambio en modulo ajeno", con registro en `D/cambios-en-otros-modulos.md` y
    pruebas de P1 y P2 antes y después.
  - **Terminado:** los 4 casos de design §16 pasan.
  - Depende de: T0
  - **Notas de cierre (2026-12-09):**
    - `alta_creador.bd.test.ts` tiene 5 pruebas: los 4 casos de design §16 (sin confirmar no enlaza; al confirmar se
      enlaza el precargado y se borra el propio vacío, también si el usuario se crea ya confirmado; con obras propias no
      se fusiona y queda un `warning`; el email de otro usuario no se toca y, si nadie lo tiene, va al titular propio) y
      los permisos de las funciones nuevas.
    - Pruebas de P1 y P2: 22/22 antes y 22/22 después. Registrado en `D/cambios-en-otros-modulos.md`, con lo que
      falta del lado del operador (activar la confirmación de correo).
    - Número 0600 según design §5, aunque 0800 ya existe: en local se aplica con `supabase db reset`. Se corrigió el
      comentario de la 0800, que decía lo contrario (solo comentario).

- [x] **T20. Cancelar, fallida y salud** [NUCLEO-LANZAMIENTO] (R12.6, R13.3–13.4)
  - `POST /corridas/{id}/cancelar`, paso a `fallida` por `errores_seguidos` y `GET /auditoria/salud`.
  - **Terminado:** las pruebas comprueban que:
    - una corrida cancelada no reserva más sondeos;
    - 3 errores seguidos llevan a `fallida`;
    - `salud` sin llave no expone la configuración;
    - `salud` con llave lista los proveedores sin valores de llaves.
  - Depende de: T10d
  - **Notas de cierre (2026-12-09):** `cancelar_salud.bd.test.ts` tiene 4 pruebas.
    - `POST /corridas/{id}/cancelar` pone `cancelacion_pedida = true` (idempotente; 409 `corrida_no_cancelable` si ya
      terminó o falló; 404 si no existe). `auditoria_reservar_sondeos` ya no reserva nada; `ejecutar` termina cuando no
      quedan reservas vigentes y salta a `cerrar`; las fases sin llamadas a modelos también saltan a `cerrar`. `cerrar`
      marca `cancelado` lo pendiente o reservado, suma a `costo_incierto_usd` la cota de reservas vencidas y deja la
      corrida `cancelada` en fase `terminada` sin publicar. Verificado: tras cancelar, 0 llamadas nuevas al cliente.
    - `fallida`: cada error inesperado de un lote suma `errores_seguidos` (fuera de la transacción deshecha); un lote
      bueno lo vuelve a 0; al llegar a 3 la corrida queda `fallida` con `motivo_fin` = nombre y código del error (nunca
      el mensaje), `terminada_en` y alerta `corrida_fallida`.
    - `GET /auditoria/salud`: sin llave (o con llave incorrecta, o sin configuración válida) solo `{estado, version}`, 200
      si todo está bien y 503 si la configuración o la base fallan. Con llave: `bd`, `configuracion` (solo nombres,
      incluidas las llaves de modelos activos que faltan) y `proveedores` con `llave_configurada` booleana. La prueba
      comprueba que el valor de una llave no aparece en la respuesta.

- [x] **T21. Observabilidad y alertas** [NUCLEO-LANZAMIENTO] (R14)
  - `M/20261210000700_auditoria_vistas.sql` con `auditoria_metricas`. El número es 0700 y no 0300 para
    no quedar antes de migraciones ya aplicadas.
  - Creación de alertas en las fases, endpoints de alertas y `N/auditoria_alertas.json`.
  - `registro.test.ts` completo: corre una corrida simulada capturando `console.log` y exige cero
    apariciones de secretos, texto de obra, correos y llaves de prueba.
  - **Terminado:** las pruebas pasan y cada tipo de alerta se genera en alguna prueba.
  - Depende de: T10d, T18
  - **Notas de cierre (2026-12-10):**
    - La migración es `M/20261210001100_auditoria_vistas.sql`, no `0700`: 0800, 0900 y 1000 ya estaban aplicadas y
      `supabase db push` rechaza un número menor que uno aplicado.
    - `auditoria_metricas` (por corrida y modelo): sondeos por estado, costo, p50 y p95 de latencia, errores por tipo.
      Sin acceso para `anon` y `authenticated`.
    - `alertas.ts` y rutas `GET /auditoria/alertas/pendientes` y `POST /auditoria/alertas/{id}/atendida`; cada alerta
      lleva `accion_sugerida`. Las fases ya creaban las alertas (T10d, T18, T19, T20).
    - `N/auditoria_alertas.json`: cada 15 min, un correo por alerta al operador y `atendida` solo si el correo salió.
      `probar_n8n.sh` (caso E) lo prueba con `herramientas/smtp_sumidero.py`, un SMTP local que rechaza el primer envío.
    - `pruebas_bd/observabilidad.bd.test.ts` (3 pruebas): `costo_alto` con `AUDITORIA_PCT_ALERTA_COSTO=0.0001` (el 0 no
      es válido en la configuración), endpoints de alertas, vista de métricas y logs de una corrida completa sin
      secretos, texto de obra, correos, nombres ni llaves. Los otros cinco tipos los generan `presupuesto`,
      `modelo_caido`, `punta_a_punta` y `cancelar_salud`.
    - Resultado: auditoría 229 pruebas OK, informe 2 OK, `probar_n8n.sh` OK.

- [x] **T22. Correo mensual** [NUCLEO-LANZAMIENTO] (R9)
  - Endpoints de envíos, token de baja HMAC, `GET /auditoria/baja` y `N/auditoria_correo.json`.
  - **Terminado:** las pruebas comprueban que:
    - hay un solo envío por (titular, periodo, modo);
    - un fallo programa un reintento;
    - reanudar no reenvía;
    - los correos simulados solo van al operador;
    - el cuerpo no contiene secretos;
    - la baja pone `correo_activo = false`.
    Además, `GET /auditoria/baja` figura como `implementado` en `D/contexto-para-p3.md`.
  - Depende de: T11, T21
  - **Notas de cierre (2026-12-10):**
    - `envios.ts` y rutas `POST /auditoria/envios/lote`, `POST /auditoria/envios/{id}/resultado` y `GET /auditoria/baja?t=`
      (pública, sin llave; la autoriza el token). `config.ts` suma `urlFunciones` (`ECO_URL_FUNCIONES`, opcional; por
      defecto `SUPABASE_URL/functions/v1`) y `secretoBaja`. `informe/manejador.ts` exporta `construirInforme` (cambio en
      mi propio módulo) para redactar el correo con el mismo resumen y límites del informe.
    - El lote crea una fila por titular elegible (correo, consentimiento, `correo_activo` y resultados visibles), reserva
      hasta `max` envíos (10 min) y devuelve el correo ya redactado. Revisa de nuevo la elegibilidad al reservar. El
      modo `simulado` crea una sola fila sin titular y el correo va al operador, con «SIMULACION» al inicio.
    - Reintentos: espera de 15 min que se duplica hasta 6 h; 4 intentos y queda `fallido`. Un error se recorta a 200
      caracteres y se le quitan los correos.
    - Token de baja: `creador.vence.hmac` con HMAC-SHA256 y `AUDITORIA_SECRETO_BAJA`, 60 días, comparación en tiempo
      constante. La baja no cambia el consentimiento de auditoría y cancela los envíos que no salieron.
    - `N/auditoria_correo.json`: día 8 a las 09:00 UTC, cada hora del 9 al 14, o manual; repite hasta que el lote venga
      vacío, con corte a 100 vueltas.
    - Pruebas: `pruebas/envios.test.ts` (5) y `pruebas_bd/correo.bd.test.ts` (5): un solo envío por (titular, periodo,
      modo), fallo con reintento, reanudar sin reenviar, correos simulados solo al operador, cuerpo sin secretos y baja.
      `probar_n8n.sh` caso F con el SMTP local: un rechazo deja un envío pendiente y la reanudación manda solo el que
      faltaba.
    - Resultado: auditoría 239 pruebas OK, informe 2 OK, P1 y P2 22 OK, `probar_n8n.sh` OK.
    - Corrección posterior: `correo.bd.test.ts` falló una vez en la suite completa. Sin reloj inyectado, el lote
      comparaba con la hora de la función, que puede ir unos milisegundos atrás del `now()` con que se creó la fila. Ahora
      usa `now()` de la base salvo que la prueba inyecte un reloj.

- [x] **T23. Consentimiento, retiro y borrado** [NUCLEO-LANZAMIENTO] (R15.4, R15.6–15.7)
  - Retiro de canarios al desactivar la auditoría, `POST /creadores/{id}/borrar` y
    `auditoria_borrar_datos_de_creador`.
  - **Terminado:** las pruebas comprueban que:
    - desactivar a mitad de corrida marca `omitido`;
    - la siguiente siembra retira el canario y restaura el fragmento;
    - borrar al titular en `creadores` deja cero filas suyas en `auditoria_*`.
    Además, `POST /auditoria/creadores/{id}/borrar` figura como `implementado` en
    `D/contexto-para-p3.md`.
  - Depende de: T7, T10d
  - **Notas de cierre (2026-12-09):** `consentimiento_borrado.bd.test.ts` tiene 5 pruebas:
    - desactivar a mitad de corrida: los sondeos que faltaban quedan `omitido` (`sin_consentimiento`) y el cliente no
      recibe ninguna llamada por esas obras;
    - la siguiente `POST /canarios/sembrar` retira los 2 canarios, los fragmentos quedan idénticos a los originales,
      `obras.canario` en null, y una corrida nueva no planea nada para ese titular;
    - `POST /auditoria/creadores/{id}/borrar` sobre una corrida `real` publicada: retira y borra los 2 canarios, borra
      preferencias, resultados, sondeos, envíos y las filas de `auditorias` publicadas para él; deja cero filas suyas,
      restaura los fragmentos y conserva los controles de la corrida; repetirlo responde 200; 404 y 400 según el id;
    - con una corrida en curso responde 409 `corrida_en_curso` y no borra nada (decisión conservadora: quitar
      pruebas de una familia preregistrada rompería Holm);
    - borrar al titular en `creadores` deja cero filas suyas en `auditoria_*` (cascada) y en `auditorias`.
    - Migración nueva `M/20261210000900_auditoria_borrado.sql` con `auditoria_borrar_datos_de_creador` y
      `auditoria_borrar_canarios_retirados` (solo `service_role`). El borrado de filas de `auditorias` (P1) quedó
      registrado en `D/cambios-en-otros-modulos.md`; `contexto-para-p3.md` marca el endpoint como implementado.

- [x] **T24. Retención** [NUCLEO-LANZAMIENTO] (R7.8)
  - `auditoria_purgar_retencion` y `M/20261210000500_auditoria_cron.sql` (solo si existe `pg_cron`).
  - **Terminado:** en la prueba, los sondeos viejos quedan sin prompt ni respuesta y conservan sus
    hashes.
  - Depende de: T2
  - **Notas de cierre (2026-12-10):**
    - `M/20261210001200_auditoria_retencion.sql` (`auditoria_purgar_retencion(dias)`, solo `service_role`) y
      `M/20261210001300_auditoria_cron.sql` (trabajo diario 03:17 UTC con `pg_cron` si la extensión existe; si no, un
      NOTICE). Los números son 1200 y 1300 y no 0500, por la misma razón que en T21.
    - El cron usa 90 días fijos porque corre dentro de Postgres y no ve `AUDITORIA_RETENCION_DIAS`. Para usar la
      variable está `POST /auditoria/retencion/purgar`. Queda en `operacion.md` y `limites-conocidos.md`.
    - `pruebas_bd/retencion.bd.test.ts` (3 pruebas): lo viejo pierde `prompt` y `respuesta` y conserva hashes, costo y
      clave; lo reciente y lo sin terminar no se toca; repetir da 0; `anon` y `authenticated` no ejecutan; el cron está
      programado; el endpoint usa la variable y exige la llave. Las tres migraciones nuevas se reaplicaron con `psql`
      sin errores.
    - Resultado: auditoría 242 pruebas OK, informe 2 OK, P1 y P2 22 OK.

- [x] **T25. Candado de producción** [NUCLEO-LANZAMIENTO] (R16.3)
  - **Terminado:** con `ECO_ENTORNO=produccion`, la corrida simulada responde 400, el informe simulado
    con llave responde 400 y `demo.ts` falla. Con `ECO_PERMITIR_SIMULADO=true` las tres cosas se
    permiten. En ningún caso la fábrica acepta `mock` en una corrida `real`.
  - Depende de: T11, T12
  - **Notas de cierre (2026-12-09):** `candado.bd.test.ts` tiene 3 pruebas.
    - `ECO_ENTORNO=produccion` sin bandera: `POST /corridas` simulado 400 `modo_no_permitido`; `avanzar` sobre una
      corrida simulada creada antes también 400 (candado nuevo en el motor) sin cambiar su fase; `POST
      /canarios/sembrar` simulado 400; `GET /informe/v1/...?modo=simulado` con llave 400; `demo.ts` termina con código 1
      sin crear sondeos.
    - Con `ECO_PERMITIR_SIMULADO=true`: `demo.ts` lleva una corrida simulada a `terminada`, `POST /corridas` crea o
      devuelve corridas simuladas y el informe simulado responde 200 con `rotulo = SIMULACION`; una corrida `real` con
      solo el mock activo sigue respondiendo 400 `mock_no_permitido_en_real`.
    - `crearCliente` rechaza `mock` en modo `real` en `desarrollo`, `pruebas` y `produccion`.
    - Cambio de comportamiento: `demo.ts` (T12) ahora corre en producción si y solo si `ECO_PERMITIR_SIMULADO=true`,
      como pide este criterio; sin la bandera sigue fallando, así que el criterio de T12 se mantiene.

- [x] **T27. Monte Carlo** [NUCLEO-LANZAMIENTO] (R21.7)
  - **Terminado:** `montecarlo.test.ts` pasa con semilla:
    - bajo H0, la tasa de `evidencia` queda ≤ alfa;
    - con secretos de 12 bits, la tasa empírica queda ≤ p0 dentro del intervalo;
    - con q conocida, la potencia queda dentro del intervalo al 99 %.
  - Depende de: T5, T8

- [x] **T28. Reanudación y Holm por lotes a escala** [NUCLEO-LANZAMIENTO] (R5.5, R10.5–10.7, R21.8)
  - `reanudacion.bd.test.ts`: aborta un lote a la mitad.
  - Holm en SQL con 5000 pruebas en lotes de 2000, comparado con `holmEnMemoria`.
  - **Terminado:** cada clave de idempotencia aparece una vez, ninguna queda `pendiente` y el Holm
    coincide.
  - Depende de: T10b, T10c
  - **Notas de cierre (2026-12-10):** `pruebas_bd/reanudacion.bd.test.ts` tiene 2 pruebas.
    - Lote que muere a la mitad: lotes de 3 sondeos; después de dos lotes normales, un tercero reserva 2 sondeos y
      muere sin llamar a ningún modelo. Mientras su reserva vive, el proceso nuevo no los toca; al vencer, vuelven a
      `pendiente` y se ejecutan una sola vez. Resultado: la corrida llega a `terminada/completada`, cada clave de
      idempotencia aparece una vez y ninguna clave se llamó dos veces (9 sondeos, 9 llamadas), ninguno queda
      `pendiente` o `reservado`, el costo es la suma de los sondeos, la reserva muerta queda en `costo_incierto_usd` y no
      hay pruebas duplicadas ni sin evaluar.
    - Holm con 5000 pruebas (50 obras × 50 modelos × 2 pruebas, mitad con empates) en 1 lote de ordenar y 3 de ajustar
      (2000, 2000, 1000): la diferencia máxima con `holmEnMemoria` es menor que 1e-9, los 5000 rangos son distintos y
      repetir los rangos ya aplicados no cambia ningún valor.
    - Resultado: auditoría 244 pruebas OK, informe 2 OK, P1 y P2 22 OK.

- [x] **T29. Prueba de carga** [NUCLEO-LANZAMIENTO] (R21.9)
  - `carga.bd.test.ts` con 200 titulares × 1–10 obras, en modo simulado.
  - **Terminado:** tiempo < `PRUEBA_CARGA_MAX_SEGUNDOS`, costo ≤ presupuesto y aislamiento comprobado
    en 20 titulares al azar. Los resultados quedan anotados en `D/como-correr-y-probar.md`.
  - Depende de: T13, T19
  - **Notas de cierre (2026-12-10):** `pruebas_bd/carga.bd.test.ts` corre en la suite normal (unos 18 s).
    - 200 titulares con 1 a 10 obras (semilla 2029), corrida simulada por la API con lotes de 200 sondeos y 3 obras por
      titular. Comprueba `terminada/completada`, tiempo menor que `PRUEBA_CARGA_MAX_SEGUNDOS` (300), costo más costo
      incierto dentro del presupuesto, todos los sondeos `ok` y aislamiento del informe en 20 titulares al azar.
    - Medido: 1155 obras, 542 pruebas, 1322 sondeos, 12,8 s de corrida, 0,012574 USD. Anotado en
      `D/como-correr-y-probar.md` §3. El mock no tiene latencia de red; el tiempo con proveedores reales no está medido.
    - `correrSimulada` acepta un número máximo de lotes (por defecto 100, como antes).
    - Resultado: auditoría 249 pruebas OK, informe 2 OK, P1 y P2 22 OK.

- [x] **T30. Contrato contra openapi** [NUCLEO-LANZAMIENTO] (R8.8, R21.10)
  - **Terminado:** `contrato.test.ts` valida las respuestas de `informe.bd.test.ts` contra el esquema de
    `docs/openapi.yaml`, y `redocly lint` no da errores.
  - Depende de: T11
  - **Notas de cierre (2026-12-10):**
    - `pruebas/ayudas/esquema_openapi.ts` lee `docs/openapi.yaml` con `@std/yaml` y valida `type`, `required`,
      `properties`, `items`, `enum`, `nullable`, `format` (uuid, date-time), `pattern`, `minimum`, `maximum` y `$ref`
      locales. En modo estricto, una propiedad no declarada es un fallo.
    - `pruebas_bd/informe.bd.test.ts`: `pedir` valida **cada** respuesta contra el esquema que openapi declara para su
      código (200 → `InformeAuditoria`, 4xx → `Error`), en modo estricto. Una prueba final exige al menos 30 respuestas
      validadas y al menos una de cada código 200, 400, 401, 403, 404 y 405.
    - `pruebas/contrato.test.ts` (3 pruebas): openapi declara esas respuestas, el ejemplo y el error de
      `docs/auditoria/informe-contrato.md` cumplen el esquema, y el validador detecta tipo, enum, nullable, requeridos,
      formato, propiedades extra y errores anidados.
    - `deno task contrato:lint` corre `@redocly/cli@2.88.0 lint docs/openapi.yaml`: 0 errores y 11 avisos (falta
      `operationId` en 5 operaciones, descripción en 3 tags, respuesta 4xx en 2 operaciones y `info.license`). Los avisos
      son de todo el archivo, compartido con P1 y P2. No lo edité.
    - De paso, `consentimiento_borrado.bd.test.ts` falló una vez en la suite completa: comparaba dos `Result` de
      `postgres` con `assertEquals` y sus metadatos pueden diferir con los mismos datos. Ahora compara filas planas.
    - Resultado: auditoría 248 pruebas OK, informe 2 OK, P1 y P2 22 OK.

- [x] **T31. Integración continua** [NUCLEO-LANZAMIENTO] (R16.5)
  - `.github/workflows/auditoria.yml` según design §18, con un `grep` que falle si aparecen ids o correos
    del seed en el código o las migraciones del módulo.
  - **Terminado:** el workflow pasa en un push a `p4/auditoria`.
  - Depende de: T15, T30
  - **Estado (2026-12-10): pendiente.** El workflow está escrito y sus pasos pasan en local, pero el criterio pide que
    pase en un push a `p4/auditoria`. No hice push: es una acción sobre el repositorio compartido y requiere
    aprobación.
    - `.github/workflows/auditoria.yml` tiene dos trabajos. `estatico`: búsqueda de datos del seed, `deno lint` y
      `deno fmt --check` de `auditoria` e `informe`, pruebas sin base y `@redocly/cli@2.88.0 lint`.
      `base_de_datos`: Supabase CLI 3.5.0, cliente `psql` 17, `supabase start` sin Edge Runtime, `db reset`,
      reaplicación de cada `*_auditoria_*.sql` con `ON_ERROR_STOP` y pruebas con `BD_PRUEBAS_URL`.
    - `herramientas/revisar_datos_fijos.sh` extrae del seed los UUID, correos, la llave `eco_test_` y los nombres de
      creadores, y falla si alguno aparece en `auditoria`, `informe`, `n8n/auditoria` o las migraciones `*_auditoria_*`.
      Probado: con un id del seed insertado a propósito falla con código 1; sin él, 16 valores en 112 archivos y sin
      coincidencias.
    - En local, tras `supabase db reset`: las 9 migraciones del módulo se reaplicaron sin errores; `deno lint` y
      `deno fmt --check` limpios (se quitó un import sin uso de `observabilidad.bd.test.ts`); auditoría 249 OK sin base
      ignora 118 y con base pasa 249; informe 2 OK; redocly 0 errores. El YAML del workflow se leyó con `@std/yaml`, pero
      ningún runner de GitHub lo ejecutó.
    - Para cerrarla: push de `p4/auditoria` y revisar el resultado en la pestaña Actions.


- [x] **T32. Documentación final** [NUCLEO-LANZAMIENTO] (R7, R15.8–15.9, R18.2, R20)
  - Crear `D/metodologia.md` con:
    - p0, la binomial, los controles y su cota `1 - 0.05^(1/n)`, Holm, los niveles y el preregistro;
    - D8 y la expectativa de memorización;
    - el titular que ve su canario, y que la evidencia es la corrida preregistrada;
    - **estado de validación:** si el modo `real` con proveedores externos ya se ejecutó o no (con
      fecha, modelos y resultado si se ejecutó), y que la demo y todas las pruebas automáticas usan el
      modelo simulado.
  - Crear `D/operacion.md`: correr, reanudar, cancelar, rotar llaves, qué hacer ante cada alerta y
    activar la confirmación de correo en Supabase.
  - Crear `D/privacidad.md`:
    - subencargados;
    - los compradores reciben texto con canario;
    - borrador de aviso y términos marcado "requiere revisión legal";
    - verificación de los términos de los proveedores.
  - Crear `D/limites-conocidos.md`, con archivo y línea, incluido que `obras.canario` es legible por el
    titular. Indica también si el modo `real` con proveedores externos fue ejecutado o no, y que la demo
    usa el modelo simulado.
  - Completar `D/como-correr-y-probar.md`, `D/informe-contrato.md`, `D/contexto-para-p3.md` (estado
    actual de cada endpoint) y `D/cambios-en-otros-modulos.md`, y agregar las filas de `auditoria_*` en
    `docs/contratos.md`.
  - **Terminado:** cada documento existe y enlaza con los demás, el estado de validación del modo `real`
    es explícito en `metodologia.md` y `limites-conocidos.md`, y los comandos de
    `como-correr-y-probar.md` funcionan en una base limpia.
  - Depende de: T15 (los borradores pueden empezar antes)
  - **Notas de cierre (2026-12-10):**
    - Documentos nuevos: `D/operacion.md` (despliegue, modelos reales, correr, reanudar, cancelar, salud, alertas,
      rotar llaves, retención, confirmación de correo, baja y borrado), `D/privacidad.md` (datos, subencargados,
      compradores, canario visible al titular, derechos, D1 a D8 y borrador de aviso marcado «requiere revisión legal»)
      y `D/README.md` (índice).
    - Documentos actualizados: `metodologia.md` (versión 1.2.0, prueba difusa, modo `publicado`, tolerancia y estado de
      validación), `limites-conocidos.md` (se quitó lo ya hecho; se agregó lo que no se pudo cerrar, con motivo y archivo
      y línea), `como-correr-y-probar.md`, `informe-contrato.md`, `contexto-para-p3.md` (estado de cada endpoint y modo
      `publicado`) y `cambios-en-otros-modulos.md`. En `docs/contratos.md` se agregaron las filas de `auditoria_*` en un
      commit aparte «p4: cambio en modulo ajeno». `design.md` §5 y §6.7 quedaron con los números de migración y la
      versión reales.
    - Cada documento enlaza con los demás. Las rutas de archivo citadas en `docs/auditoria/*.md` se comprobaron con un
      guion (todas existen), y las citas con línea se revisaron una por una.
    - El estado del modo `real` es explícito en `metodologia.md` §10 y `limites-conocidos.md` §1: no ejecutado.
    - Los comandos de §7 de `como-correr-y-probar.md` se ejecutaron tal como están escritos, después de
      `supabase db reset`: auditoría 262 OK, informe 2 OK, P1 y P2 22 OK, `humo_edge.sh`, `hito_demo.sh` y
      `probar_n8n.sh` OK. No hubo que corregir ningún comando. El único ajuste fue no lanzar un segundo
      `functions serve`, porque ya corría.

---

## Bloque EXTENSION

- [x] **T33. Prueba difusa** [EXTENSION] (R5.10–5.11)
  - Sondeo `continuacion` solo en reglas de `AUDITORIA_PREFIJO_REGLAS`, p-valor por permutación y tope
    `indicio` con N < 99.
  - **Terminado:** pasan las pruebas unitarias y el Monte Carlo de la prueba difusa.
  - Depende de: T10c, T27
  - **Notas de cierre (2026-12-10):**
    - `difusa.ts` (funciones puras): normalización de palabras, LCS de palabras, similitud = LCS / palabras de la
      continuación, p por permutación `(1 + #{nulo ≥ obs}) / (1 + N)`, resolución `1/(1+N)` y
      `dividirParaContinuacion` (inicio de hasta `AUDITORIA_MAX_PREFIJO_CARACTERES`, nunca más de la mitad del
      fragmento; continuación de 400 caracteres; las dos en límite de palabra y con 8 palabras como mínimo).
    - La extensión va apagada por defecto: `AUDITORIA_PRUEBA_DIFUSA=false`. Con `true`, `planear` crea una prueba
      `difusa` y un sondeo `continuacion` por obra con regla en `AUDITORIA_PREFIJO_REGLAS` (D8), sobre el primer
      fragmento sin canario que se pueda dividir. El inicio se envía con la plantilla nueva `prompt.continuacion`
      (`M/20261210001400_auditoria_plantilla_continuacion.sql`).
    - `evaluar` compara la respuesta con la continuación real y con `AUDITORIA_DIFUSA_NULOS` (99 por defecto)
      continuaciones de otras obras del mismo idioma, elegidas con la semilla de la corrida. Esas continuaciones no se
      envían a nadie. Guarda `similitud`, `resolucion_minima`, n = 1 y k = 0.
    - `nivelDe` suma `difusa` (`indicio` solo exige p crudo ≤ alfa) y aplica `difusaLimitada` si N < 99. Además
      compara con una tolerancia de 1e-9 sobre ln(alfa), porque Postgres devuelve los logaritmos con 15 cifras y p =
      1/100 quedaba por encima de ln(0,01).
    - `VERSION_METODOLOGIA` pasa a `1.2.0` y `hash_configuracion` incluye `pruebaDifusa` y `difusaNulos`.
    - Pruebas: `pruebas/difusa.test.ts` (9, de ellas 3 Monte Carlo con semilla). Bajo H0, con N = 99 y 1500 ensayos,
      la tasa de p ≤ 0,05 no supera alfa más allá del azar (cola al 99 %). Bajo H1, con un 30 % de palabras perdidas,
      la potencia es ≥ 0,95. Con N = 20, p mínimo = 1/21 y el nivel máximo es `indicio`.
    - `pruebas_bd/difusa.bd.test.ts` (2): con 105 obras nulas y N = 99, la continuación reproducida da similitud 1,
      p = 1/100, Holm > alfa y nivel `indicio`; la obra de pago no recibe `continuacion` y el prompt no lleva la
      continuación ni secretos. Con N = 20, resolución 1/21 y `sin_hallazgos` si el modelo no reproduce. Con la
      extensión apagada no hay pruebas difusas ni sondeos `continuacion`.
    - Límite: el p-valor es aproximado, porque las continuaciones de otras obras no son intercambiables en sentido
      estricto (va a `metodologia.md` y `limites-conocidos.md`).
    - Resultado: auditoría 260 pruebas OK, informe 2 OK, P1 y P2 22 OK.

- [x] **T34. Modo `publicado`** [EXTENSION] (R1.13)
  - Nota de instrucciones y `GET /auditoria/canarios/nota/{obra}` con el JWT del dueño.
  - **Terminado:** en la prueba, el dueño obtiene la nota y otro titular recibe 403. El endpoint figura
    como `implementado` en `D/contexto-para-p3.md`.
  - Depende de: T10d
  - **Notas de cierre (2026-12-10):**
    - `M/20261210001500_auditoria_publicado.sql` crea `auditoria_siembra_publicada` (solo `service_role`). Registra
      el canario con `siembra = 'publicado'`, escribe `obras.canario` y no toca `fragmentos`. Un canario simulado
      activo se retira antes; uno sembrado se devuelve como `existente`; un `obras.canario` escrito fuera del módulo
      no se pisa.
    - `SembradorPublicado` (en `sembrador.ts`). La fase `sembrar` lo usa en corridas `real` para titulares con
      `modo_siembra = 'publicado'`; el retiro es el de la 0450. `canarioApto` acepta `publicado` en `real`, y
      `planear` no crea `prefijo` para un canario publicado, porque no hay texto que preceda al secreto.
    - `GET /auditoria/canarios/nota/{obra}`: JWT verificado con `auth.getUser` (`index.ts`). Devuelve
      `{obra_id, idioma, canario, nota}` con la plantilla `nota.publicado` en el idioma de la obra. Responde 401 sin JWT
      válido (también con solo la llave de ingesta), 403 si la obra es de otro titular o no existe, 404
      `nota_no_disponible` si no hay canario publicado y 400 si el id no es UUID.
    - `pruebas_bd/publicado.bd.test.ts`: siembra real en modo publicado sin cambios en fragmentos; el dueño obtiene la
      nota en inglés con su canario; otro titular recibe 403; el retiro limpia `obras.canario`. Se actualizaron
      `seleccion.test.ts` (publicado ahora es apto en `real`) y `siembra.bd.test.ts` (6 funciones de siembra en lugar
      de 5). `D/contexto-para-p3.md` marca el endpoint como implementado.
    - Resultado: auditoría 261 pruebas OK, informe 2 OK, P1 y P2 22 OK.

- [x] **T35. Endpoint de métricas** [EXTENSION] (R14.4)
  - **Terminado:** la prueba con llave pasa.
  - Depende de: T21
  - **Notas de cierre (2026-12-10):** `GET /auditoria/corridas/{id}/metricas` con `x-eco-ingesta-key` lee
    `auditoria_metricas` (T21) y devuelve `{corrida_id, modelos: [{modelo_id, modelo, sondeos {total, pendiente,
    reservado, ok, error, omitido, cancelado}, costo_usd, latencia_p50_ms, latencia_p95_ms, errores_por_tipo}]}`.
    Responde 401 sin llave, 404 si la corrida no existe y 400 si el id no es UUID. La prueba está en
    `pruebas_bd/observabilidad.bd.test.ts` (4.ª prueba): con llave, conteos y costo coinciden con `auditoria_sondeos`.
    Resultado: auditoría 262 pruebas OK, informe 2 OK, P1 y P2 22 OK.

## FUTURO (solo se documenta en `D/metodologia.md` y `D/limites-conocidos.md`)

- [ ] **T36.** Pendiente para versiones futuras:
  - buscar el secreto en buscadores web;
  - variar las plantillas de anclaje por obra;
  - monitor externo o tablero de métricas;
  - uso de `auditar_prohibidas`.

---

## T37. Verificación de lanzamiento [NUCLEO-LANZAMIENTO]

Cada punto se marca `[x]` (cumplido) o `[ ]` (pendiente), con la prueba o el documento que lo
demuestra. Los puntos [DECISION] solo se cumplen con la decisión escrita del equipo o de la asesoría
legal.

Estado final al 2026-12-10. Las rutas de prueba son relativas a `supabase/functions/auditoria/` (`pruebas/` sin base,
`pruebas_bd/` con `BD_PRUEBAS_URL`). Última verificación, tras `supabase db reset` y con los comandos de
`docs/auditoria/como-correr-y-probar.md` §7 tal como están escritos: auditoría 262 OK, informe 2 OK, P1 y P2 22 OK,
`pruebas/humo_edge.sh` OK, `herramientas/hito_demo.sh` OK y `herramientas/probar_n8n.sh` OK (casos A a F).

**Multi-titular y datos**
- [x] Sin ids, correos, nombres, idiomas ni umbrales de personas en código, migraciones ni plantillas: `herramientas/revisar_datos_fijos.sh` (16 valores del seed en 118 archivos, sin coincidencias; falla con un id del seed insertado a propósito). Verificado por el responsable del modulo en GitHub Actions el 2026-12-08 (workflow auditoria en verde, rama p4/auditoria).
- [x] Toda lectura y escritura de datos de titular filtrada por `creador_id`: `informe/consultas.test.ts`, `pruebas_bd/rls.bd.test.ts`.
- [x] Punta a punta con 3 titulares: `pruebas_bd/punta_a_punta.bd.test.ts`, `pruebas_bd/rls.bd.test.ts`.
- [x] Carga con 200 titulares: `pruebas_bd/carga.bd.test.ts` (12,8 s de corrida, costo dentro del presupuesto, aislamiento en 20 titulares).
- [x] Paginación de `/informe`: `pruebas_bd/informe.bd.test.ts`, `herramientas/hito_demo.sh` (`limite=2`).
- [x] Contrato y contexto entregables a P3 con el estado de cada endpoint al día: `docs/auditoria/informe-contrato.md`, `docs/auditoria/contexto-para-p3.md` §1, validados contra `docs/openapi.yaml` por `pruebas/contrato.test.ts` y `pruebas_bd/informe.bd.test.ts`.

**Canarios y estadística**
- [x] Secretos de 80 bits, únicos: `pruebas/canarios.test.ts`.
- [x] Siembra y retiro restauran el fragmento: `pruebas_bd/siembra.bd.test.ts`; en Edge Runtime: `pruebas/humo_edge.sh` (ejecutado OK el 2026-12-10).
- [x] Binomial y Holm contra referencias: `pruebas/estadistica.test.ts` con `pruebas/referencias.json`, `pruebas_bd/fases_evaluacion.bd.test.ts`.
- [x] Holm por lotes a escala: `pruebas_bd/reanudacion.bd.test.ts` (5000 pruebas en lotes de 2000, diferencia < 1e-9).
- [x] Monte Carlo: `pruebas/montecarlo.test.ts`; prueba difusa: `pruebas/difusa.test.ts`.
- [x] Preregistro inmutable: `pruebas_bd/preregistro.bd.test.ts`.
- [x] Controles negativos y positivos invalidan cuando deben: `pruebas_bd/fases_evaluacion.bd.test.ts`, `pruebas_bd/punta_a_punta.bd.test.ts`.

**Ejecución**
- [x] Lotes reanudables sin duplicar: `pruebas_bd/fase_ejecutar.bd.test.ts`, `pruebas_bd/reanudacion.bd.test.ts`.
- [x] Modelo caído aislado: `pruebas_bd/modelo_caido.bd.test.ts`.
- [x] Presupuesto global y por titular con corte duro: `pruebas_bd/fase_ejecutar.bd.test.ts`, `pruebas_bd/presupuesto.bd.test.ts`.
- [x] Cancelar, `fallida` y salud: `pruebas_bd/cancelar_salud.bd.test.ts`.
- [x] La fábrica rechaza `mock` en modo `real` en todos los entornos: `pruebas/fabrica.test.ts`, `pruebas_bd/candado.bd.test.ts`.

**Seguridad y RLS**
- [x] RLS: aislamiento, sin simulados ni corridas sin publicar para titulares, `anon` sin acceso: `pruebas_bd/rls.bd.test.ts`.
- [x] `/informe` valida la propiedad en código y usa `service_role` filtrado: `pruebas_bd/informe.bd.test.ts`, `informe/consultas.test.ts`.
- [x] Sin secretos en logs: `pruebas_bd/observabilidad.bd.test.ts` (corrida completa capturando `console.*`). En correos: `pruebas_bd/correo.bd.test.ts`. En el repo: revisión de `git log -p --all` con patrones de llaves (`sk-`, JWT, `AKIA`, `AUDITORIA_LLAVE_*=`); la única coincidencia es el valor de desarrollo documentado `INGESTA_SECRET=demo-llave-local-solo-para-desarrollo` de `docs/auditoria/como-correr-y-probar.md` §2. `supabase/functions/.env` nunca se versionó.
- [ ] `alta_creador` corregido (hecho: `pruebas_bd/alta_creador.bd.test.ts`, migración `20261210001000`). Pendiente: activar la confirmación de correo en el proyecto (operador; `docs/auditoria/operacion.md` §10).

**Operación y despliegue**
- [x] Alertas de los 4 tipos (los 6 del esquema): `pruebas_bd/observabilidad.bd.test.ts` (`costo_alto`), `presupuesto.bd.test.ts`, `modelo_caido.bd.test.ts`, `punta_a_punta.bd.test.ts` y `cancelar_salud.bd.test.ts`; aviso al operador: `herramientas/probar_n8n.sh` caso E. `docs/auditoria/operacion.md` §7.
- [x] Candado de producción: `pruebas_bd/candado.bd.test.ts`. Migraciones idempotentes: las 12 `*_auditoria_*.sql` reaplicadas con `ON_ERROR_STOP` tras `supabase db reset` sin errores (T31, local).
- [x] CI pasa. Verificado por el responsable del modulo en GitHub Actions el 2026-12-08 (workflow auditoria en verde, rama p4/auditoria) (T31).
- [ ] Llaves de modelos y SMTP cargadas como secretos (operador). Pendiente; pasos en `docs/auditoria/operacion.md` §2 y §8.
- [ ] Precios e ids de modelos verificados y anotados en `auditoria_modelos.nota` (operador). Pendiente; pasos en `docs/auditoria/operacion.md` §2.
- [x] Modo `real` con proveedores externos declarado como no ejecutado: `docs/auditoria/metodologia.md` §10 y `limites-conocidos.md` §1.

**Internacionalización**
- [x] `es` y `en` completas; respaldo de idioma registrado: `pruebas_bd/plantillas_datos.bd.test.ts`, `pruebas/plantillas.test.ts`, `pruebas/prompts.test.ts`.

**Privacidad [DECISION]** (sin decisión escrita del equipo ni de la asesoría legal; estado en `docs/auditoria/privacidad.md` §6)
- [ ] D1: consentimiento por defecto decidido. Provisional `opt_in`.
- [ ] D2: tratamiento de las obras `prohibido` decidido. Provisional: se excluyen.
- [ ] D3: retención decidida. Provisional: 90 días (implementada en T24).
- [ ] D4: términos de los proveedores verificados antes del modo `real`.
- [ ] D5: base legal y aviso decididos. Borrador en `docs/auditoria/privacidad.md` §7.
- [ ] D8: texto de obra hacia proveedores decidido. Provisional: solo obras `libre`.
- [ ] Borrador de aviso y términos revisado por asesoría legal.

**Documentación**
- [x] `metodologia.md`, `operacion.md`, `privacidad.md`, `como-correr-y-probar.md`, `informe-contrato.md`, `contexto-para-p3.md`, `limites-conocidos.md`, `cambios-en-otros-modulos.md`: los 8 existen en `docs/auditoria/`, con índice en `README.md`, y enlazan entre sí (T32).
- [x] Límites fijos presentes en el informe (`pruebas_bd/informe.bd.test.ts`), el correo (`pruebas_bd/correo.bd.test.ts`, límites 4 y 7 en el cuerpo) y la documentación (`docs/auditoria/metodologia.md` §12, `informe-contrato.md`).
