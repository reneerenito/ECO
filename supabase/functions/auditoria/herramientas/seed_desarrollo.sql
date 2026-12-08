-- =====================================================================
-- ECO · Auditoría (Persona 4) · Datos de DESARROLLO. Nunca va en una migración.
-- Aplicar a mano contra la base local:
--   psql "$SUPABASE_DB_URL" -f supabase/functions/auditoria/herramientas/seed_desarrollo.sql
-- Deja activo un modelo mock para corridas `simulado`. Idempotente.
-- Para quitarlo: delete from public.auditoria_modelos where proveedor = 'eco-mock';
-- =====================================================================
insert into public.auditoria_modelos
  (proveedor, adaptador, id_modelo, activo, precio_entrada, precio_salida, concurrencia_maxima,
   limite_por_minuto, nota)
values
  ('eco-mock', 'mock', 'mock-1', true, 0.1, 0.4, 4, 600,
   'Modelo falso de desarrollo; precios inventados. Solo corridas simulado.')
on conflict (proveedor, id_modelo) do update set activo = true, adaptador = 'mock';
