-- =====================================================================
-- P3 · Pruebas del reparto de pagos (20261211000200_pagos_reparto.sql)
-- Correr en local:  npx supabase test db
-- Todo ocurre dentro de una transacción que se deshace al final: no deja datos.
-- Usa datos propios en marzo de 2025 (no depende del seed).
-- =====================================================================
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(29);

-- ---------------------------------------------------------------------
-- Datos de prueba
-- ---------------------------------------------------------------------
insert into creadores (id, nombre) values
  ('e3000000-0000-4000-8000-00000000000a', 'Creadora A (prueba P3)'),
  ('e3000000-0000-4000-8000-00000000000b', 'Creador B (prueba P3)');

insert into obras (id, creador_id, titulo, hash_sha256, regla, precio_por_consulta, estado) values
  ('e3000000-0000-4000-8000-0000000000a1', 'e3000000-0000-4000-8000-00000000000a', 'A1', repeat('a', 64), 'de_pago', 0.02, 'lista'),
  ('e3000000-0000-4000-8000-0000000000a2', 'e3000000-0000-4000-8000-00000000000a', 'A2', repeat('b', 64), 'de_pago', 0.03, 'lista'),
  ('e3000000-0000-4000-8000-0000000000b1', 'e3000000-0000-4000-8000-00000000000b', 'B1', repeat('c', 64), 'de_pago', 0.0002, 'lista');

insert into compradores (id, nombre) values ('e3000000-0000-4000-8000-0000000000c1', 'Comprador prueba P3');

-- Fechas con desfase -06 (Ciudad de México): marzo de 2025 local = [2025-03-01 06:00Z, 2025-04-01 06:00Z)
insert into consultas (comprador_id, obra_id, resultado, costo, pagada, creado_en) values
  -- Creadora A: cuentan 0.02 + 0.02 + 0.03 + 0.05 (31 mar 23:30 local) + 0.02 (1 mar 00:00 local) = 0.14 en 5 consultas
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000a1', 'respondida', 0.02, true, '2025-03-10 12:00-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000a1', 'respondida', 0.02, true, '2025-03-11 12:00-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000a2', 'respondida', 0.03, true, '2025-03-12 12:00-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000a1', 'respondida', 0.05, true, '2025-03-31 23:30-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000a1', 'respondida', 0.02, true, '2025-03-01 00:00-06'),
  -- No cuentan: 402 sin pagar, respuesta libre, fuera del mes local
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000a1', 'pago_requerido', 0.02, false, '2025-03-13 12:00-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000a2', 'respondida', 0, false, '2025-03-14 12:00-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000a1', 'respondida', 0.02, true, '2025-04-01 00:10-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000a1', 'respondida', 0.02, true, '2025-02-28 23:59-06'),
  -- Creador B: 5 × 0.0002 = 0.0010 → comisión 0.00015 → redondeo hacia arriba 0.0002, neto 0.0008
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000b1', 'respondida', 0.0002, true, '2025-03-20 10:00-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000b1', 'respondida', 0.0002, true, '2025-03-20 10:01-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000b1', 'respondida', 0.0002, true, '2025-03-20 10:02-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000b1', 'respondida', 0.0002, true, '2025-03-20 10:03-06'),
  ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000b1', 'respondida', 0.0002, true, '2025-03-20 10:04-06');

-- ---------------------------------------------------------------------
-- 1. Existencia y permisos
-- ---------------------------------------------------------------------
select has_function('public', 'pagos_liquidar_periodo', array['date', 'date', 'numeric', 'text']);
select has_function('public', 'pagos_liquidar_mes_anterior', array['numeric', 'text']);
select has_function('public', 'pagos_marcar_pagados_simulado', array['date', 'date']);
select ok(not has_function_privilege('anon', 'public.pagos_liquidar_periodo(date, date, numeric, text)', 'execute'),
          'anon no puede liquidar');
select ok(not has_function_privilege('authenticated', 'public.pagos_liquidar_periodo(date, date, numeric, text)', 'execute'),
          'authenticated (un creador) no puede liquidar');
select ok(not has_function_privilege('authenticated', 'public.pagos_marcar_pagados_simulado(date, date)', 'execute'),
          'authenticated no puede marcar pagos');
select ok(has_function_privilege('service_role', 'public.pagos_liquidar_periodo(date, date, numeric, text)', 'execute'),
          'service_role sí puede liquidar');

-- ---------------------------------------------------------------------
-- 2. Liquidación de marzo 2025
-- ---------------------------------------------------------------------
select is(
  public.pagos_liquidar_periodo('2025-03-01', '2025-03-31') - 'zona' - 'periodo_inicio' - 'periodo_fin' - 'comision_pct',
  '{"creadores_con_ingresos": 2, "insertados": 2, "ya_liquidados": 0}'::jsonb,
  'primera ejecución: 2 creadores, 2 pagos nuevos');

select results_eq(
  $$select num_consultas, total_cobrado, comision_pct, comision, monto_creador, estado::text
      from pagos where creador_id = 'e3000000-0000-4000-8000-00000000000a' and periodo_inicio = '2025-03-01'$$,
  $$values (5, 0.1400::numeric, 15.00::numeric, 0.0210::numeric, 0.1190::numeric, 'pendiente')$$,
  'A: solo respondida + pagada dentro del mes local (incluye 31 mar 23:30 y 1 mar 00:00; excluye 402, libre y meses vecinos)');

select results_eq(
  $$select num_consultas, total_cobrado, comision, monto_creador
      from pagos where creador_id = 'e3000000-0000-4000-8000-00000000000b' and periodo_inicio = '2025-03-01'$$,
  $$values (5, 0.0010::numeric, 0.0002::numeric, 0.0008::numeric)$$,
  'B: la comisión 0.00015 se redondea a 0.0002 (igual que el panel) y neto = total − comisión');

select is((select count(*)::int from pagos where periodo_inicio = '2025-03-01' and comision + monto_creador <> total_cobrado), 0,
          'comision + monto_creador = total_cobrado en todas las filas');

-- ---------------------------------------------------------------------
-- 3. Idempotencia
-- ---------------------------------------------------------------------
select is(
  (public.pagos_liquidar_periodo('2025-03-01', '2025-03-31') ->> 'insertados')::int, 0,
  'segunda ejecución del mismo periodo no inserta nada');
select is(
  (public.pagos_liquidar_periodo('2025-03-01', '2025-03-31') ->> 'ya_liquidados')::int, 2,
  'y reporta los 2 ya liquidados');
select is((select count(*)::int from pagos where periodo_inicio = '2025-03-01' and periodo_fin = '2025-03-31'), 2,
          'sigue habiendo exactamente 2 pagos de marzo');

-- Una consulta que llega tarde a un mes ya liquidado no cambia la liquidación (el pago es inmutable).
insert into consultas (comprador_id, obra_id, resultado, costo, pagada, creado_en)
values ('e3000000-0000-4000-8000-0000000000c1', 'e3000000-0000-4000-8000-0000000000a1', 'respondida', 0.02, true, '2025-03-15 12:00-06');
select lives_ok($$select public.pagos_liquidar_periodo('2025-03-01', '2025-03-31')$$, 'reliquidar marzo no falla');
select is((select total_cobrado from pagos where creador_id = 'e3000000-0000-4000-8000-00000000000a' and periodo_inicio = '2025-03-01'),
          0.1400::numeric, 'reliquidar no modifica un pago existente');

-- ---------------------------------------------------------------------
-- 4. Comisión configurable y guardada
-- ---------------------------------------------------------------------
select lives_ok($$select public.pagos_liquidar_periodo('2025-02-01', '2025-02-28', 12.5)$$, 'liquidar febrero con 12.5% no falla');
select results_eq(
  $$select comision_pct, total_cobrado, comision, monto_creador from pagos
     where creador_id = 'e3000000-0000-4000-8000-00000000000a' and periodo_inicio = '2025-02-01'$$,
  $$values (12.50::numeric, 0.0200::numeric, 0.0025::numeric, 0.0175::numeric)$$,
  'febrero con 12.5%: el porcentaje aplicado queda en comision_pct');

-- ---------------------------------------------------------------------
-- 5. Validaciones
-- ---------------------------------------------------------------------
select throws_ok(
  format('select public.pagos_liquidar_periodo(%L, %L)', date_trunc('month', now())::date, (date_trunc('month', now()) + interval '1 month - 1 day')::date),
  '22023', null, 'no liquida el mes en curso (periodo abierto)');
select throws_ok($$select public.pagos_liquidar_periodo('2025-03-15', '2025-04-10')$$, '23P01', null,
                 'rechaza un periodo que se traslapa con marzo ya liquidado');
select throws_ok($$select public.pagos_liquidar_periodo('2025-03-31', '2025-03-01')$$, '22023', null, 'rechaza fin < inicio');
select throws_ok($$select public.pagos_liquidar_periodo('2025-01-01', '2025-01-31', 150)$$, '22023', null, 'rechaza comisión > 100');
select throws_ok($$select public.pagos_liquidar_periodo('2025-01-01', '2025-01-31', 15.555)$$, '22023', null, 'rechaza más de 2 decimales');
select throws_ok($$select public.pagos_liquidar_periodo('2025-01-01', '2025-01-31', 15, 'Marte/Olympus')$$, '22023', null, 'rechaza zona desconocida');

-- ---------------------------------------------------------------------
-- 6. Ledger simulado
-- ---------------------------------------------------------------------
select is(public.pagos_marcar_pagados_simulado('2025-03-01', '2025-03-31'), 2, 'marca los 2 pagos pendientes de marzo');
select is((select count(*)::int from pagos where periodo_inicio = '2025-03-01' and estado = 'pagado' and referencia_externa like 'SIM-202503-%'), 2,
          'quedan como pagado con referencia SIM-202503-…');
select is(public.pagos_marcar_pagados_simulado('2025-03-01', '2025-03-31'), 0, 'marcar otra vez no cambia nada (idempotente)');

-- ---------------------------------------------------------------------
-- 7. Un creador autenticado no puede ejecutar el reparto
-- ---------------------------------------------------------------------
set local role authenticated;
select throws_ok($$select public.pagos_liquidar_periodo('2025-01-01', '2025-01-31')$$, '42501', null,
                 'con rol authenticated: permission denied');
reset role;

-- ---------------------------------------------------------------------
-- 8. pg_cron
-- ---------------------------------------------------------------------
select is((select schedule from cron.job where jobname = 'pagos_reparto_mensual'), '15 6 1 * *',
          'pg_cron: día 1 a las 06:15 UTC');

select * from finish();
rollback;
