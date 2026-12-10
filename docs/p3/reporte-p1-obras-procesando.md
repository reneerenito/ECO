# Reporte para P1 · `POST /obras` deja obras en «procesando» para siempre

> **Estado: resuelto por P1** (commit `1a17457`, migración `20261211000300_ingesta_robusta.sql`):
> embeddings en segundo plano con el cron `obras_reindexar`, limpieza de las obras atascadas,
> reemplazo al volver a subir una obra fallida y error `url_no_soportada`. El panel se ajustó a esos
> cambios. Este documento se conserva como registro.

| | |
|---|---|
| De | P3 (panel del creador) |
| Para | P1 (datos e ingesta) |
| Módulo afectado | `supabase/functions/obras/index.ts` (P1). P3 no modificó ese código. |
| Encontrado | 2026-12-09, en Supabase local (CLI 3.5.0, edge-runtime 1.80.0), subiendo obras desde el panel |
| Gravedad | Alta para la demo: el creador no puede registrar obras de más de ~1 KB y no puede corregirlo |

## 1. Síntoma

Al registrar desde el panel un archivo `.md`/`.txt`, o un texto de más de ~1 KB:

1. `POST /functions/v1/obras` responde **HTTP 500 genérico**, sin el formato `{ error: { codigo, mensaje } }`:
   `{"code":"Internal Server Error","message":"Request failed due to an internal server error"}`.
2. La obra **sí queda en `obras`**, con `estado = 'procesando'`, `num_fragmentos = 0` y sin filas en `fragmentos`.
3. Nunca pasa a `lista` ni a `error`.
4. Si el creador la vuelve a subir, recibe `409 obra_duplicada`, porque el hash ya quedó guardado.
5. El creador no puede arreglarlo: el trigger `obras_transiciones_estado` solo le permite `lista ↔ retirada`, y `authenticated` no puede borrar obras.

## 2. Causa

En `crearObra` el orden es:

1. `insert` de la obra con `estado: "procesando"` (paso 6).
2. Por cada fragmento, hasta `EMBEDDINGS_EN_LINEA` (por defecto 20), `embeber()` con gte-small (paso 7).
3. `insert` de los fragmentos y `update` a `lista`/`error`.

Calcular embeddings consume mucha CPU. Con 2 o más fragmentos, la función supera el límite de
tiempo de CPU del worker y el runtime la **mata** entre los pasos 2 y 3. El `try/catch` no alcanza a
ejecutarse, así que nadie cambia el estado. Logs del contenedor `supabase_edge_runtime_eco`:

```
CPU time soft limit reached: isolate: …
CPU time hard limit reached: isolate: …
failed to send request to user worker: request cancelled: worker exceeded its resource limits
[functions] worker error WorkerResourceExhausted: request cancelled: worker exceeded its resource limits
```

Es la misma limitación documentada en el README para `/obras/reindexar` («con 50 la función se
queda sin recursos»).

## 3. Reproducción (local)

Con el JWT de un creador y la llave publishable:

```bash
# ~1 KB de texto ≈ 2 fragmentos de 1000 caracteres
curl -X POST "$SUPABASE_URL/functions/v1/obras" \
  -H "apikey: $PUBLISHABLE_KEY" -H "Authorization: Bearer $JWT" -H "Content-Type: application/json" \
  -d '{"titulo":"Prueba","contenido":"<~1100 caracteres de texto>","regla":"libre"}'
```

| Contenido | Fragmentos | Resultado |
|---|---|---|
| 32 y 68 bytes | 1 | 201, `lista` |
| ~1.1 KB | 2 | 500 en 1.6 s, queda `procesando` |
| ~3.3 KB | 3 | 500 en 3.5 s, queda `procesando` |
| Archivos de 2.5 KB, 3.4 KB, 12.6 KB, 33 KB y 135 KB | ≥ 3 | 500, quedan `procesando` |

No se comprobó en la nube. Si allí el límite de CPU es parecido, el problema aparecerá con cualquier
artículo real (el RSS de Ana funcionó, quizá porque sus artículos eran cortos o la CPU es más rápida).

## 4. Arreglos propuestos (decide P1)

**A. Mínimo, sin cambiar código:** poner `EMBEDDINGS_EN_LINEA=0` (o `1`) en los secretos de la función
y dejar que `POST /obras/reindexar` complete los embeddings. La obra queda `lista` al momento y
`buscar_fragmentos` funciona por texto mientras tanto. Requiere que `/obras/reindexar` se ejecute
periódicamente (n8n o pg_cron + pg_net).

**B. Robusto:** reordenar el paso 7 para que la obra nunca quede a medias:
1. Fragmentar e `insert` de los fragmentos **sin** embedding.
2. `update` de la obra a `lista` con `num_fragmentos`.
3. Calcular embeddings en línea **solo si sobra presupuesto** (por ejemplo, el primero), y dejar el resto
   a `/obras/reindexar`.

Así, aunque el worker muera en el paso 3, la obra ya está `lista` y consultable.

**Además:**
- **Limpieza** de las obras atascadas (con `service_role`): pasarlas a `error` con un mensaje, o borrarlas
  junto con su original en Storage para que el creador pueda volver a subirlas.
- **Mensaje de error confuso** en URLs: cuando una página no trae texto en el HTML (sitios que se
  arman con JavaScript, como Twitch), el error dice «No se encontró texto (¿PDF escaneado?)».
  Se sugiere un mensaje que no hable solo de PDF.
- **Calidad del modo URL:** con Facebook y YouTube la obra queda `lista`, pero el texto guardado es la
  pantalla de inicio de sesión o el pie de página, no la obra. Valdría la pena limitar el modo URL a
  páginas de artículos o avisarlo en la documentación de `/obras`.

## 5. Qué hizo P3 en el panel (mientras tanto)

- Si `/obras` responde un 5xx sin el formato de ECO, el panel ya no dice «No pudimos registrar la obra».
  Avisa que la obra pudo quedar registrada en «Procesando», pide no volver a subirla y enlaza a la lista.
- `409 obra_duplicada` enlaza a la obra existente (usa el `obra_id` que devuelve `/obras`).
- El detalle de una obra en `error` muestra la columna `obras.error`, y una obra que lleva más de
  5 minutos en `procesando` se marca como atascada.
- En el modo URL se avisa que solo funcionan artículos públicos, no redes sociales ni plataformas de video.
