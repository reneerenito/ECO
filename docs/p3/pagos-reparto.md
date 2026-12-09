# Reparto de pagos (Persona 3)

| | |
|---|---|
| Migración | `supabase/migrations/20261211000200_pagos_reparto.sql` (la escribió P3; **la revisa y la aplica P1**) |
| Pruebas | `supabase/tests/p3_pagos_reparto.test.sql` (pgTAP, 29 pruebas) · `npx supabase test db` |
| Tablas que lee | `consultas` (P2), `obras` (P1) |
| Tabla que escribe | `pagos` (P3) |
| Tablas nuevas | Ninguna. No cambia columnas ni políticas. |
| Estado | Probado en local. **No aplicado en la nube.** |

## 1. Qué hace

Al cerrar cada mes, por cada creador con ingresos:

```
total_cobrado = Σ consultas.costo   de sus obras, con resultado = 'respondida' y pagada = true
comision      = round(total_cobrado × comision_pct / 100, 4)
monto_creador = total_cobrado − comision
```

y lo registra en `pagos` con `estado = 'pendiente'`. El operador lo marca como `pagado` (ledger simulado).

### Por qué es «proporcional al uso»

Cada fila de `consultas` es **una obra** usada en una llamada, con el precio de esa obra (`/consulta`
de P2 cobra una vez por obra y solicitud). La obra pertenece a **un** creador. Sumar `costo` por
creador ya reparte el dinero en proporción al uso de sus obras: no hay un fondo común que prorratear,
porque el comprador paga por obra y no una suscripción. ECO retiene el mismo porcentaje a todos.

### Por qué `monto_creador = total − comision`

Si se redondearan los dos por separado (`round(total × 0.85, 4)` y `round(total × 0.15, 4)`), su suma
podría diferir del total en 0.0001. Restando, `comision + monto_creador = total_cobrado` **siempre**.
El panel (`web/lib/ingresos.ts`) usa exactamente la misma fórmula y el mismo redondeo, así que la
estimación del mes coincide al centavo con la liquidación.

## 2. Funciones

| Función | Uso | Devuelve |
|---|---|---|
| `pagos_liquidar_periodo(p_inicio date, p_fin date, p_comision_pct numeric = 15.00, p_zona text = 'America/Mexico_City')` | Liquida un periodo de fechas locales `[p_inicio, p_fin]` (ambas inclusivas) | `jsonb`: `creadores_con_ingresos`, `insertados`, `ya_liquidados`, … |
| `pagos_liquidar_mes_anterior(p_comision_pct = 15.00, p_zona = 'America/Mexico_City')` | Liquida el mes calendario anterior. La ejecuta pg_cron | igual |
| `pagos_marcar_pagados_simulado(p_inicio date, p_fin date)` | MVP: `pendiente → pagado` con `referencia_externa = 'SIM-AAAAMM-xxxxxxxx'` | filas marcadas |

Todas son `security definer` con `search_path` fijo. `execute` solo lo tiene `service_role`
(`anon` y `authenticated` reciben `permission denied`). pg_cron corre como `postgres`.

## 3. Garantías

| Garantía | Cómo |
|---|---|
| **Idempotencia** | `insert … on conflict on constraint pago_periodo_unico do nothing`. Repetir un periodo, o reanudar tras un fallo, no duplica pagos ni modifica los existentes. |
| **Sin ejecuciones simultáneas** | `pg_advisory_xact_lock(hashtext('eco.pagos_reparto'))`: el cron y el operador se esperan. |
| **Atomicidad** | Un solo `insert … select` para todos los creadores, dentro de una transacción. O se liquida a todos, o a ninguno. |
| **Solo periodos cerrados** | Se rechaza `p_fin >= hoy` (en la zona del reparto). Liquidar un mes abierto dejaría fuera las consultas posteriores, y como el pago ya no se recalcula, se perderían. |
| **Sin traslapes** | La restricción única solo evita el **mismo** periodo. Se rechaza un periodo que se cruce con una liquidación de otras fechas (por ejemplo, semana contra mes), porque cobraría dos veces (`23P01`). |
| **Comisión trazable** | El porcentaje es un parámetro (0–100, hasta 2 decimales) y queda guardado en `pagos.comision_pct` de cada fila. Cambiarlo no altera el historial. |
| **Escala** | Una agregación por creador apoyada en el índice `consultas_obra_fecha_idx`. No supone ids conocidos ni un número pequeño de creadores. |

**Nota sobre lotes:** `contexto-para-p3.md` §8.2 sugiere recorrer a los creadores en lotes. Se eligió
una sola sentencia porque, a la escala del MVP, la atomicidad y la simplicidad valen más. Si el
volumen creciera, la función se puede partir por rangos de `creador_id`, y la idempotencia sigue
garantizando que reanudar no duplique.

## 4. Programación (pg_cron)

```
pagos_reparto_mensual   15 6 1 * *   select public.pagos_liquidar_mes_anterior()
```

El día 1 de cada mes a las **06:15 UTC**, que son las 00:15 en la Ciudad de México (sin horario de
verano desde 2022). Los 15 minutos de margen sobre la medianoche evitan perder una consulta cuya
transacción empezó a las 23:59:59 y se confirmó después de que corriera el cron.

Para reprogramar: `select cron.schedule('pagos_reparto_mensual', '<cron>', 'select public.pagos_liquidar_mes_anterior()');`
(con el mismo nombre se reemplaza). Para quitarlo: `select cron.unschedule('pagos_reparto_mensual');`.

## 5. Operación (SQL Editor, como operador)

```sql
-- Ver qué se liquidaría / liquidar un mes concreto
select public.pagos_liquidar_periodo('2026-11-01', '2026-11-30');

-- Comisión distinta para un periodo
select public.pagos_liquidar_periodo('2026-11-01', '2026-11-30', 12.5);

-- Ledger simulado: marcar como pagados los pendientes de noviembre
select public.pagos_marcar_pagados_simulado('2026-11-01', '2026-11-30');

-- Revisar el estado del cron
select jobname, schedule, active from cron.job where jobname = 'pagos_reparto_mensual';
select status, return_message, start_time from cron.job_run_details
 where jobid = (select jobid from cron.job where jobname = 'pagos_reparto_mensual')
 order by start_time desc limit 5;
```

## 6. Decisiones provisionales (por confirmar con el equipo)

| Decisión | Valor actual | Dónde se cambia |
|---|---|---|
| Zona horaria de los periodos | `America/Mexico_City` | Parámetro `p_zona` (y la constante `ZONA_HORARIA` de `web/lib/ingresos.ts`) |
| Periodicidad y hora | Mensual, día 1, 06:15 UTC (se propuso 06:00; se dejaron 15 min de margen, §4) | `cron.schedule` |
| Paso a `pagado` | Manual, por el operador (`pagos_marcar_pagados_simulado`) | No está en el cron |
| Comisión | 15% | Parámetro `p_comision_pct` |

## 7. Verificación hecha (local, 2026-12-09)

* `npx supabase test db`: **29/29** (regla de ingreso, límites del mes en hora local, redondeo de
  0.00015 → 0.0002, idempotencia, inmutabilidad, comisión configurable, validaciones, ledger, permisos y cron).
* Integración con los datos del seed: noviembre de 2026 → Ana 0.0700 / 0.0105 / 0.0595 y Beto
  0.0200 / 0.0030 / 0.0170. Una segunda ejecución inserta 0. Diciembre (en curso) es rechazado. El
  panel de Ana pasó de «Por liquidar (estimado)» a «Liquidado · Pendiente de pago» y, tras el
  ledger, a «Pagado» con `SIM-202611-…`, con las mismas cifras que la estimación.
* Por la API, con la sesión de un creador y como anónimo: las tres funciones y el `insert` en `pagos`
  responden `permission denied`.

## 8. Para P1 (revisión del PR)

* La migración no crea tablas ni cambia columnas o políticas; solo agrega 3 funciones y un trabajo de pg_cron.
* Número `20261211000200`, posterior a `20261211000100` (como se pidió).
* Aplicar en la nube: `npx supabase db push --remote`, avisando antes al equipo. Después:
  `select jobname, schedule from cron.job;` debe listar `pagos_reparto_mensual`.
* El seed tiene un pago de octubre (60 consultas) sin consultas que lo respalden. No interfiere: el
  reparto no lo modifica.
