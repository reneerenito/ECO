-- =====================================================================
-- ECO · Storage: bucket privado con los originales
-- Ruta de cada archivo: {creador_id}/{obra_id}/original.{ext}
-- Solo POST /obras (service_role) sube archivos; el creador puede leer
-- los suyos desde el panel.
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit)
values ('originales', 'originales', false, 20971520)   -- 20 MB
on conflict (id) do nothing;

create policy "creador lee sus originales" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'originales'
    and (storage.foldername(name))[1] = public.mi_creador_id()::text
  );
