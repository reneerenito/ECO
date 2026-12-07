-- =====================================================================
-- ECO · Crear un comprador con su API key  (Persona 2)
-- Se corre en Supabase → SQL Editor (no hace falta Docker ni script).
--
-- La llave en claro se muestra UNA sola vez en el resultado: cópiala.
-- En la base solo queda su SHA-256 (api_keys.key_hash), igual que una contraseña.
-- Cambia nombre, email, tipo ('app' | 'agente' | 'empresa') y límites antes de correrlo.
-- =====================================================================

with comprador as (
  insert into public.compradores (nombre, email, tipo)
  values ('Agente de prueba ECO', 'agente@ejemplo.com', 'agente')
  returning id
),
llave as (
  -- 'eco_' + 36 caracteres hex aleatorios. Una CTE con función volátil se calcula una sola vez.
  select 'eco_' || encode(extensions.gen_random_bytes(18), 'hex') as clave
),
nueva as (
  insert into public.api_keys (comprador_id, nombre, prefijo, key_hash, limite_por_minuto, limite_por_dia)
  select c.id, 'principal', left(l.clave, 12), encode(extensions.digest(l.clave, 'sha256'), 'hex'), 60, 1000
  from comprador c, llave l
  returning id, comprador_id, prefijo
)
select n.comprador_id, n.id as api_key_id, n.prefijo, l.clave as api_key_en_claro
from nueva n, llave l;


-- ---------------------------------------------------------------------
-- Otra llave para un comprador que ya existe (cambia el id)
-- ---------------------------------------------------------------------
-- with llave as (select 'eco_' || encode(extensions.gen_random_bytes(18), 'hex') as clave),
-- nueva as (
--   insert into public.api_keys (comprador_id, nombre, prefijo, key_hash)
--   select 'c0000000-0000-4000-8000-000000000001', 'segunda', left(l.clave, 12),
--          encode(extensions.digest(l.clave, 'sha256'), 'hex')
--   from llave l
--   returning id
-- )
-- select n.id as api_key_id, l.clave as api_key_en_claro from nueva n, llave l;


-- ---------------------------------------------------------------------
-- Revocar una llave (deja de funcionar al instante: /consulta responde 401)
-- ---------------------------------------------------------------------
-- update public.api_keys set activa = false, revocada_en = now() where prefijo = 'eco_xxxxxxxx';


-- ---------------------------------------------------------------------
-- Ver compradores y llaves (sin el hash)
-- ---------------------------------------------------------------------
-- select c.nombre, c.tipo, c.activo, k.prefijo, k.activa, k.limite_por_minuto, k.limite_por_dia, k.ultimo_uso_en
-- from public.api_keys k join public.compradores c on c.id = k.comprador_id
-- order by k.creado_en desc;
