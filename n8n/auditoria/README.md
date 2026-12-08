# Workflows de n8n · auditoría (Persona 4)

| Archivo | Qué hace | Disparadores |
|---|---|---|
| `auditoria_corrida.json` | Crea la corrida del mes anterior (`POST /auditoria/corridas`) y llama a `POST /auditoria/corridas/{id}/avanzar` en bucle hasta `terminada`. Ante 409 `lote_en_curso` espera 30 s. Corta a los 50 min; el horario reanuda. | Día 1 a las 03:00 UTC, cada hora los días 1 a 7, y manual |
| `auditoria_siembra.json` | Llama a `POST /auditoria/canarios/sembrar` con el cursor de cada respuesta hasta `pendientes = 0`. | Cada 6 horas y manual |
| `auditoria_alertas.json` | Cada 15 min: `GET /auditoria/alertas/pendientes`, un correo por alerta al operador y `POST /auditoria/alertas/{id}/atendida` solo si el correo salió. | Cada 15 minutos y manual |
| `auditoria_correo.json` | Día 8 (09:00 UTC) y cada hora del 9 al 14: `POST /auditoria/envios/lote` devuelve el correo ya redactado, se envía por SMTP y se informa el resultado con `POST /auditoria/envios/{id}/resultado`. Repite hasta que el lote venga vacío. | Día 8, cada hora días 9 a 14, y manual |

Configuración (nada de esto está en el JSON):

* Credencial **HTTP Header Auth** llamada `ECO · x-eco-ingesta-key`, con cabecera `x-eco-ingesta-key` y el valor de
  `INGESTA_SECRET`. Al importar, n8n pide asociarla a los nodos HTTP.
* URL base de las funciones (termina en `/functions/v1`): variable de n8n `eco_base_url` o, sin licencia de variables,
  variable de entorno `ECO_BASE_URL` del proceso de n8n (con `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`).
* Credencial **SMTP** llamada `ECO · SMTP` (workflows de alertas y de correo) y variables `eco_correo_operador` y
  `eco_correo_remitente` (o `ECO_CORREO_OPERADOR` y `ECO_CORREO_REMITENTE`).
* `modo`: en el nodo **Parámetros**, `real` por defecto. Para una demo, `simulado`.

Prueba automática contra `functions serve` local (n8n en Docker, CLI `n8n execute`):
`bash supabase/functions/auditoria/herramientas/probar_n8n.sh` (ver `docs/auditoria/como-correr-y-probar.md`).
