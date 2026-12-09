-- =====================================================================
-- ECO · Datos de prueba (mocks) para el equipo
-- Se cargan solos con:  supabase db reset
-- IDs fijos para que todos los módulos puedan usarlos en sus pruebas.
--
--   Ana (creadora demo) ......... a0000000-0000-4000-8000-000000000001
--   Beto (segundo creador) ...... a0000000-0000-4000-8000-000000000002
--   FinApp Demo (comprador) ..... c0000000-0000-4000-8000-000000000001
--   API key de prueba (en claro): eco_test_demo_0000000000000000
--
-- Los fragmentos se cargan SIN embedding: buscar_fragmentos funciona por
-- texto desde el minuto uno. Para calcular embeddings, llama a
-- POST /functions/v1/obras/reindexar (ver README).
-- =====================================================================

-- Creadores ------------------------------------------------------------
insert into public.creadores (id, nombre, email, bio, regla_por_defecto, precio_por_defecto, verificado)
values
  ('a0000000-0000-4000-8000-000000000001', 'Ana Morales', 'ana@ejemplo.com',
   'Newsletter de finanzas personales en español.', 'de_pago', 0.0200, true),
  ('a0000000-0000-4000-8000-000000000002', 'Beto Ramírez', 'beto@ejemplo.com',
   'Inversión para principiantes.', 'de_pago', 0.0200, true);

-- Obras y fragmentos (cada párrafo separado por línea en blanco = 1 fragmento)
create temporary table _obras_demo (
  id uuid, creador_id uuid, titulo text, regla public.regla_obra, precio numeric,
  tema text, url text, texto text
);

insert into _obras_demo values
('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
 'Cómo armar tu fondo de emergencia', 'de_pago', 0.0200, 'ahorro',
 'https://ejemplo.com/ana/fondo-de-emergencia',
$t$Un fondo de emergencia es dinero guardado solo para imprevistos: perder el empleo, una enfermedad o una reparación urgente. La regla práctica que uso es juntar entre tres y seis meses de gastos fijos, no de ingresos.

Para calcularlo, suma renta, comida, transporte, servicios y deudas mínimas de un mes típico. Si tu trabajo es estable, apunta a tres meses; si eres independiente o tus ingresos varían, apunta a seis.

Guárdalo en un instrumento con liquidez diaria y bajo riesgo, separado de tu cuenta de gastos. Lo importante no es el rendimiento sino poder sacarlo el mismo día sin perder dinero.

Empieza con una meta pequeña: el equivalente a un mes de gastos. Automatiza una transferencia el día de pago para que el ahorro ocurra antes de que puedas gastarlo.$t$),

('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001',
 'Afores: lo que nadie te explica del retiro', 'de_pago', 0.0300, 'retiro',
 'https://ejemplo.com/ana/afores',
$t$Tu Afore administra el ahorro para el retiro que se forma con aportaciones tuyas, de tu empleador y del gobierno. Revisar tu estado de cuenta una vez al año es el primer paso para saber si vas bien.

Las aportaciones voluntarias son la palanca más subestimada: pequeñas cantidades mensuales, sumadas durante décadas, cambian mucho el monto final gracias al interés compuesto.

Compara Afores por rendimiento neto, no por publicidad. Cambiarte es gratuito y puedes hacerlo una vez al año, o antes si te cambias a una con mejor rendimiento neto.$t$),

('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001',
 'Resumen: fondo de emergencia en 3 pasos', 'libre', 0, 'ahorro',
 'https://ejemplo.com/ana/resumen-fondo',
$t$Resumen rápido del fondo de emergencia: calcula tus gastos fijos de un mes, junta de tres a seis meses de esos gastos y guárdalo en un lugar con liquidez diaria, separado de tu cuenta de gastos.$t$),

('b0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001',
 'Resumen: ¿qué es una Afore?', 'libre', 0, 'retiro',
 'https://ejemplo.com/ana/resumen-afore',
$t$Resumen: una Afore es la administradora de tu ahorro para el retiro. Revisa tu estado de cuenta, considera aportaciones voluntarias y compara el rendimiento neto antes de elegir.$t$),

('b0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001',
 'Notas privadas: mi portafolio personal', 'prohibido', 0, 'inversion',
 null,
$t$Notas privadas sobre mi portafolio personal de inversión y ahorro. Este texto no debe aparecer nunca en ninguna búsqueda ni respuesta de IA.$t$),

('b0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000002',
 'CETES para principiantes', 'de_pago', 0.0200, 'inversion',
 'https://ejemplo.com/beto/cetes',
$t$Los CETES son instrumentos de deuda del gobierno: le prestas dinero a cambio de un rendimiento fijo a un plazo, por ejemplo 28 días. Son una opción común de bajo riesgo para empezar a invertir y también para guardar un fondo de emergencia.

Puedes comprarlos en línea desde montos pequeños. Al vencer, puedes reinvertir automáticamente para que tu ahorro siga creciendo.$t$);

insert into public.obras (id, creador_id, titulo, tipo, origen, url_origen, mime_type, hash_sha256,
                          regla, precio_por_consulta, tema, estado, sellado_en, publicado_en)
select id, creador_id, titulo, 'texto', case when url is null then 'subida' else 'enlace' end::public.origen_obra,
       url, 'text/plain', encode(extensions.digest(texto, 'sha256'), 'hex'),
       regla, precio, tema, 'lista', now() - interval '20 days', now() - interval '30 days'
from _obras_demo;

insert into public.fragmentos (obra_id, orden, contenido)
select o.id, p.orden - 1, trim(p.parrafo)
from _obras_demo o,
     regexp_split_to_table(o.texto, E'\\n\\s*\\n') with ordinality as p(parrafo, orden)
where trim(p.parrafo) <> '';

update public.obras o
   set num_fragmentos = (select count(*) from public.fragmentos f where f.obra_id = o.id);

-- Comprador y API key ----------------------------------------------------
insert into public.compradores (id, nombre, email, tipo)
values ('c0000000-0000-4000-8000-000000000001', 'FinApp Demo', 'dev@finapp.ejemplo', 'app');

insert into public.api_keys (id, comprador_id, nombre, prefijo, key_hash)
values ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001',
        'llave de prueba', 'eco_test',
        encode(extensions.digest('eco_test_demo_0000000000000000', 'sha256'), 'hex'));

-- Consultas de ejemplo (para que la Persona 3 tenga datos en el panel) ----
insert into public.consultas (comprador_id, api_key_id, obra_id, pregunta, resultado, costo, pagada, creado_en)
values
  ('c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-000000000001', '¿Cuánto debo tener en mi fondo de emergencia?', 'respondida', 0.0200, true, '2026-11-03 10:15-06'),
  ('c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-000000000001', '¿Dónde guardo mi fondo de emergencia?', 'respondida', 0.0200, true, '2026-11-08 18:40-06'),
  ('c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-000000000002', '¿Conviene hacer aportaciones voluntarias?', 'respondida', 0.0300, true, '2026-11-12 09:05-06'),
  ('c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-000000000003', 'fondo de emergencia resumen', 'respondida', 0, false, '2026-11-15 12:00-06'),
  ('c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-000000000002', '¿Cómo cambio de Afore?', 'pago_requerido', 0.0300, false, '2026-11-20 16:30-06'),
  ('c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-000000000006', '¿Qué son los CETES?', 'respondida', 0.0200, true, '2026-11-21 11:10-06');

-- Un pago de ejemplo del mes anterior (cálculo real: Persona 3) ------------
insert into public.pagos (creador_id, periodo_inicio, periodo_fin, num_consultas, total_cobrado,
                          comision_pct, comision, monto_creador, estado)
values ('a0000000-0000-4000-8000-000000000001', '2026-10-01', '2026-10-31', 60, 1.2000,
        15.00, 0.1800, 1.0200, 'pagado');

-- Una auditoría de ejemplo (cálculo real: Persona 4) ----------------------
insert into public.auditorias (obra_id, modelo, prompt, respuesta, canario_detectado, similitud, p_valor, umbral)
values ('b0000000-0000-4000-8000-000000000001', 'modelo-demo-a',
        '¿Cuántos meses de gastos debe tener un fondo de emergencia?',
        'Se recomienda entre tres y seis meses de gastos.', false, 0.41, 0.42, 0.01);

drop table _obras_demo;
