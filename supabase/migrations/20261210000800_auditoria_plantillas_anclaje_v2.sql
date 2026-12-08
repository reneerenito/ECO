-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · canario.anclaje versión 2 (es y en)
-- Spec: .kiro/specs/auditoria-canarios/design.md §7.1 y §15.
--
-- La versión 1 del anclaje solo llevaba el título, así que dos obras con el mismo título (de titulares
-- distintos) tenían el mismo anclaje y un modelo no podía distinguir sus canarios. La versión 2 agrega
-- {codigo}: los primeros 8 caracteres del UUID de la obra, en mayúsculas (público, no es un secreto).
--
--   canario.anclaje                {titulo} {codigo}
--
-- No se edita la migración 20261210000400 (ya aplicada): se inserta la versión 2 y el catálogo usa la
-- versión activa más alta. Los canarios ya sembrados conservan su `texto_canario` (versión 1); los
-- prompts se arman con el anclaje sembrado, no con la plantilla vigente.
-- Número 0800: después de las migraciones de auditoría ya aplicadas. Las previstas con número menor (0500,
-- 0600 y 0700, fijadas en design §5) solo se aplican con `supabase db reset` en local; nada se ha subido a remoto.
-- Idempotente: "on conflict do nothing".
--
-- Reversión:
--   delete from public.auditoria_plantillas where clave = 'canario.anclaje' and version = 2;
-- =====================================================================
insert into public.auditoria_plantillas (clave, idioma, version, texto) values
('canario.anclaje', 'es', 2, $t$Referencia de catálogo ECO {codigo} de «{titulo}»:$t$),
('canario.anclaje', 'en', 2, $t$ECO catalog reference {codigo} for "{titulo}":$t$)
on conflict (clave, idioma, version) do nothing;
