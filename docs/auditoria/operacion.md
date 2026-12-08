# Operación del módulo de auditoría

Documentos del módulo: [README.md](README.md) (índice), [metodologia.md](metodologia.md), [operacion.md](operacion.md),
[privacidad.md](privacidad.md), [como-correr-y-probar.md](como-correr-y-probar.md), [informe-contrato.md](informe-contrato.md),
[contexto-para-p3.md](contexto-para-p3.md), [limites-conocidos.md](limites-conocidos.md) y
[cambios-en-otros-modulos.md](cambios-en-otros-modulos.md).

Guía para el operador: quien administra ECO con la llave `x-eco-ingesta-key` (`INGESTA_SECRET`). Cómo levantarlo en local
y probarlo: [como-correr-y-probar.md](como-correr-y-probar.md). Qué mide: [metodologia.md](metodologia.md). Lo que
falta: [limites-conocidos.md](limites-conocidos.md). Datos personales: [privacidad.md](privacidad.md).

Todas las rutas son de la Edge Function `auditoria` (`{SUPABASE_URL}/functions/v1/auditoria/...`) y piden la cabecera
`x-eco-ingesta-key`, salvo `salud` (parcial), `baja` (token del correo) y `canarios/nota` (JWT del titular).

## 1. Despliegue

```bash
supabase db push                                         # migraciones *_auditoria_* (idempotentes)
supabase secrets set ECO_ENTORNO=produccion AUDITORIA_ALFA=0.01 AUDITORIA_PRESUPUESTO_MAX_USD=2.00 \
  AUDITORIA_CONSENTIMIENTO_POR_DEFECTO=opt_in ECO_IDIOMA_POR_DEFECTO=es ECO_URL_PANEL=https://... \
  AUDITORIA_SECRETO_BAJA=...                             # valores de ejemplo; lista completa en entorno.ejemplo.env
supabase functions deploy auditoria --no-verify-jwt
supabase functions deploy informe --no-verify-jwt
```

* `--no-verify-jwt` es obligatorio en las dos: autentican en el código (llave de ingesta, token de baja o JWT).
* `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y `SUPABASE_DB_URL` las inyecta Supabase.
* Si falta una variable o es inválida, toda ruta protegida responde 500 `configuracion_invalida` con los **nombres**,
  nunca los valores. Para revisarlo: `GET /auditoria/salud` con la llave (§6).
* En producción el modo `simulado` está apagado. Solo se enciende con `ECO_PERMITIR_SIMULADO=true`, para una demo.

Workflows de n8n (`n8n/auditoria/`, detalle en su `README.md`): importar `auditoria_corrida.json`,
`auditoria_siembra.json`, `auditoria_correo.json` y `auditoria_alertas.json`. Crear antes las credenciales
`ECO · x-eco-ingesta-key` (HTTP Header Auth) y `ECO · SMTP`, y las variables `eco_base_url`, `eco_correo_operador` y
`eco_correo_remitente`.

## 2. Activar un modelo real

Los modelos viven en `auditoria_modelos`. Ninguna migración trae modelos activos. Antes de activar uno:

1. Verificar en la documentación oficial del proveedor el id del modelo, el precio por millón de tokens y que los
   términos de la API no permiten entrenar con los prompts (decisión D4, [privacidad.md](privacidad.md)).
2. Cargar la llave: `supabase secrets set AUDITORIA_LLAVE_PROVEEDOR_A=...` (el nombre debe cumplir
   `^AUDITORIA_LLAVE_[A-Z0-9_]+$`).
3. Insertar la fila y anotar en `nota` la fuente y la fecha del precio:

```sql
insert into auditoria_modelos (proveedor, adaptador, id_modelo, url_base, variable_llave, activo,
                               precio_entrada, precio_salida, concurrencia_maxima, limite_por_minuto, nota)
values ('proveedor-a', 'openai_compatible', 'id-del-modelo', 'https://api.ejemplo/v1', 'AUDITORIA_LLAVE_PROVEEDOR_A',
        true, 0.15, 0.60, 2, 30, 'precio verificado en <url> el AAAA-MM-DD');
```

`adaptador` es `openai_compatible`, `anthropic` o `gemini`. En `anthropic` y `gemini`, `url_base` puede quedar en `null`
(se usa la del proveedor). `GET /auditoria/salud` con la llave muestra `llave_configurada` por proveedor.

En el MVP conviene tener 2 o 3 modelos activos. El costo de una corrida se acota con `AUDITORIA_PRESUPUESTO_MAX_USD`,
`AUDITORIA_PCT_MAX_POR_TITULAR`, `AUDITORIA_OBRAS_POR_TITULAR` y `AUDITORIA_MAX_SONDEOS_CORRIDA`.

## 3. Correr una corrida

El workflow `auditoria_corrida.json` lo hace solo: el día 1 a las 03:00 UTC crea la corrida `real` del mes anterior
y la avanza; cada hora de los días 1 a 7 la reanuda. A mano:

```bash
B=https://TU-PROYECTO.supabase.co/functions/v1/auditoria; K="x-eco-ingesta-key: $INGESTA_SECRET"
curl -s -X POST "$B/corridas" -H "$K" -H 'content-type: application/json' -d '{"periodo":"2026-11","modo":"real"}'
curl -s -X POST "$B/corridas/<id>/avanzar" -H "$K"        # un lote; repetir hasta "terminada": true
curl -s "$B/corridas/<id>" -H "$K"                        # estado, fase, conteos y costo
curl -s "$B/corridas/<id>/metricas" -H "$K"               # sondeos por estado, costo, latencias, errores por tipo
```

* Crear la misma corrida dos veces devuelve la existente: hay una por (periodo, modo).
* Cada `avanzar` hace un lote de la fase actual. `409 lote_en_curso` significa que otra invocación tiene la corrida:
  esperar unos 30 s y repetir.
* Tras el preregistro ya no se pueden cambiar alfa, semilla, hash de configuración ni la familia de pruebas.
* La siembra fuera de corrida la hace `auditoria_siembra.json` cada 6 horas (`POST /canarios/sembrar` con cursor).

## 4. Reanudar

No hace falta nada especial: se llama otra vez a `avanzar` (o se deja al horario de n8n).

* Un lote que murió a la mitad deja sus sondeos `reservado`. Al vencer la reserva (`AUDITORIA_RESERVA_SEGUNDOS`) vuelven
  a `pendiente` y su cota pasa a `costo_incierto_usd`, porque la llamada pudo cobrarse. Cada clave de idempotencia se
  ejecuta una sola vez (`pruebas_bd/reanudacion.bd.test.ts`).
* Tres errores inesperados seguidos dejan la corrida `fallida` con `motivo_fin` y la alerta `corrida_fallida`
  (`MAX_ERRORES_SEGUIDOS = 3` en `fases/motor.ts`). Una corrida `fallida` no se reanuda. Para repetir el mismo
  periodo hay que corregir la causa y borrar la fila de `auditoria_corridas`, que borra en cascada sus sondeos,
  resultados, envíos y alertas. Es una decisión del operador: el preregistro de esa corrida se pierde.
* El correo mensual también se reanuda solo: los envíos `reservado` vencidos vuelven al lote y lo `enviado` no se
  reenvía.

## 5. Cancelar

```bash
curl -s -X POST "$B/corridas/<id>/cancelar" -H "$K"
```

Desde el siguiente lote no se reserva ningún sondeo. Las fases que no llaman a modelos se saltan hasta `cerrar`, y la
corrida queda `cancelada`: no produce informe ni se publica.

## 6. Salud

`GET /auditoria/salud`: sin llave solo `{estado, version}` (200 o 503). Con llave también devuelve el estado de la base,
la configuración (`faltantes`, `invalidas`, `llaves_faltantes`) y los proveedores con `llave_configurada`. Nunca
devuelve valores de llaves.

## 7. Alertas y qué hacer

Las fases crean alertas en `auditoria_alertas` (una por corrida, tipo y clave). `auditoria_alertas.json` las manda al
operador cada 15 minutos y las marca atendidas solo si el correo salió. A mano: `GET /alertas/pendientes` y
`POST /alertas/{id}/atendida`. La acción sugerida de cada correo sale de `ACCION_SUGERIDA` en `alertas.ts`.

| Tipo | Cuándo | Qué hacer |
|---|---|---|
| `corrida_fallida` | 3 errores inesperados seguidos en lotes | Revisar `salud`, los logs de la función (`lote_con_error`) y `motivo_fin`. Corregir y correr el periodo de nuevo, o el siguiente. |
| `corrida_parcial` | Algún sondeo terminó en `error` | Revisar `errores_por_tipo` en `/corridas/{id}/metricas`, la llave y la cuota del proveedor. El informe se publica con cobertura parcial. |
| `costo_alto` | El gasto cruzó `AUDITORIA_PCT_ALERTA_COSTO` del presupuesto | Revisar precios en `auditoria_modelos` y el volumen de sondeos antes de la siguiente corrida. |
| `control_negativo` | Una respuesta contiene el secreto de un control negativo | Falla del pipeline: secreto filtrado a un prompt, detector permisivo o contaminación. El modelo queda `invalido`; no usar sus resultados hasta revisar. |
| `control_positivo` | El modelo no repitió el código del control positivo | El adaptador, la captura o el detector no funcionan con ese modelo. El modelo queda `invalido`; revisar adaptador y llave. |
| `presupuesto_agotado` | La corrida se cerró con sondeos sin ejecutar | Subir el presupuesto solo si lo decide el equipo, o bajar `AUDITORIA_OBRAS_POR_TITULAR`. |

## 8. Rotar llaves

* **Llave de un modelo:** `supabase secrets set AUDITORIA_LLAVE_X=<nueva>` y
  `supabase functions deploy auditoria --no-verify-jwt`. Revocar la anterior en el proveedor y comprobar
  `llave_configurada` en `salud`.
* **`INGESTA_SECRET`:** la comparten `/obras` (P1), `auditoria`, `informe` y el servidor del panel (P3). Hay que
  coordinar el cambio: secreto nuevo, redeploy de las funciones y actualizar la credencial de n8n y la variable del
  panel.
* **`AUDITORIA_SECRETO_BAJA`:** al cambiarlo, los enlaces de baja ya enviados dejan de servir (responden 400). Conviene
  rotarlo justo después de un envío mensual.
* **SMTP:** se cambia en la credencial `ECO · SMTP` de n8n.

## 9. Retención

`pg_cron` corre `auditoria_purgar_retencion(90)` cada día a las 03:17 UTC (migración
`20261210001300_auditoria_cron.sql`). La purga deja en `null` el prompt y la respuesta de los sondeos terminados hace más
de 90 días y conserva hashes, costos y la estadística. El cron no ve `AUDITORIA_RETENCION_DIAS`. Si la decisión D3 fija
otro plazo, hay dos opciones:

```sql
select cron.unschedule('auditoria_purgar_retencion');
select cron.schedule('auditoria_purgar_retencion', '17 3 * * *', 'select public.auditoria_purgar_retencion(<dias>)');
```

o llamar a `POST /auditoria/retencion/purgar` (usa la variable) desde un horario de n8n.

## 10. Confirmación de correo en Supabase

La migración `20261210001000_auditoria_alta_creador.sql` solo enlaza a un usuario con un titular precargado si su
correo está confirmado. Hay que activar en el panel de Supabase: Authentication → Providers → Email → **Confirm email**.
Sin eso, Supabase marca el correo como confirmado al registrarse y cualquiera que se registre con el email de un
titular precargado toma sus obras. Es un ajuste del proyecto, no del código (pendiente, ver
[limites-conocidos.md](limites-conocidos.md)).

## 11. Baja y borrado de un titular

* Baja del correo: el titular usa el enlace del correo (`GET /auditoria/baja?t=...`) y queda `correo_activo = false`.
  Su consentimiento de auditoría no cambia.
* Borrar sus datos de auditoría: `POST /auditoria/creadores/{id}/borrar`. Retira los canarios de la copia servida y
  borra preferencias, resultados, sondeos, envíos y sus filas de `auditorias`. Si tiene pruebas en una corrida en curso
  responde 409 `corrida_en_curso` y no borra nada: esperar a que termine o cancelarla.
