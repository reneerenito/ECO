-- =====================================================================
-- ECO · Ingesta robusta (dueña: Persona 1) · responde al reporte de P3
-- (docs/p3/reporte-p1-obras-procesando.md, 2026-12-09)
--
-- 1. Limpia las obras que quedaron atascadas en "procesando" por el error
--    de CPU de /obras: pasan a "error" con un mensaje claro. Desde esta
--    versión, /obras reemplaza un registro en "error" si se vuelve a subir
--    la misma obra, así que el creador puede intentarlo otra vez.
-- 2. rss_url solo acepta direcciones http:// o https:// (n8n descarga lo
--    que diga esa columna).
-- 3. pg_cron llama a POST /obras/reindexar cada minuto, SOLO mientras haya
--    fragmentos sin embedding. La URL y la llave se leen de Supabase Vault
--    (nunca se escriben en el repo). Hay que crearlas una vez:
--      select vault.create_secret('https://<proyecto>.supabase.co/functions/v1', 'eco_base_url');
--      select vault.create_secret('<INGESTA_SECRET>', 'eco_ingesta_secret');
--    Sin esos secretos el trabajo no hace nada.
--
-- Reversión:
--   select cron.unschedule('obras_reindexar');
--   alter table public.creadores drop constraint if exists creadores_rss_url_http;
-- =====================================================================

-- 1. Obras atascadas ----------------------------------------------------
update public.obras
   set estado = 'error',
       error  = 'El procesamiento se interrumpió (límite de CPU de /obras, ya corregido). Vuelve a subir la obra.'
 where estado = 'procesando'
   and num_fragmentos = 0
   and creado_en < now() - interval '10 minutes';

-- 2. rss_url solo http(s) ----------------------------------------------
update public.creadores set rss_url = null
 where rss_url is not null and rss_url !~* '^https?://';

alter table public.creadores
  add constraint creadores_rss_url_http check (rss_url is null or rss_url ~* '^https?://');

-- 3. Reindexar con pg_cron + pg_net ---------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_cron;
    create extension if not exists pg_net with schema extensions;
    perform cron.unschedule(jobid) from cron.job where jobname = 'obras_reindexar';
    perform cron.schedule('obras_reindexar', '* * * * *', $cmd$
      select net.http_post(
               url := (select decrypted_secret from vault.decrypted_secrets where name = 'eco_base_url')
                      || '/obras/reindexar?limite=10',
               headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-eco-ingesta-key',
                 (select decrypted_secret from vault.decrypted_secrets where name = 'eco_ingesta_secret')),
               timeout_milliseconds := 30000)
       where exists (select 1 from public.fragmentos where embedding is null)
         and exists (select 1 from vault.decrypted_secrets where name = 'eco_base_url')
         and exists (select 1 from vault.decrypted_secrets where name = 'eco_ingesta_secret')
    $cmd$);
  else
    raise notice 'pg_cron o pg_net no están disponibles: obras_reindexar no quedó programado';
  end if;
exception when others then
  raise notice 'no se pudo programar obras_reindexar: %', sqlerrm;
end
$$;
