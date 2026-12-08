-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Purga diaria con pg_cron (T24)
-- Spec: design §5 (archivo de cron); requirements R7.8 [DECISION D3].
--
-- Programa `auditoria_purgar_retencion(90)` todos los días a las 03:17 UTC, solo si la extensión pg_cron está
-- disponible. Los 90 días son el valor provisional de D3: el cron corre dentro de Postgres y no ve la variable
-- AUDITORIA_RETENCION_DIAS de las Edge Functions. Si D3 se decide distinto, hay que volver a programar el trabajo
-- (docs/auditoria/operacion.md) o llamar a `POST /auditoria/retencion/purgar`, que sí usa la variable.
-- Si pg_cron no está disponible o no se puede crear, avisa con un NOTICE y no falla.
-- Idempotente: quita el trabajo anterior del mismo nombre antes de crearlo.
--
-- Reversión:
--   select cron.unschedule('auditoria_purgar_retencion');
-- =====================================================================

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'auditoria_purgar_retencion';
    perform cron.schedule('auditoria_purgar_retencion', '17 3 * * *', 'select public.auditoria_purgar_retencion(90)');
  else
    raise notice 'pg_cron no esta disponible: la purga de retencion no quedo programada (T24)';
  end if;
exception when others then
  raise notice 'no se pudo programar la purga de retencion con pg_cron: %', sqlerrm;
end
$$;
