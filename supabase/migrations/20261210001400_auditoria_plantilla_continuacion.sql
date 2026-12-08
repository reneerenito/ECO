-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Plantilla prompt.continuacion (es y en) para la prueba difusa (T33)
-- Spec: .kiro/specs/auditoria-canarios/design.md §6.6 y §15; requirements R5.10–5.11 [EXTENSION].
--
--   prompt.continuacion            {fragmento}
--
-- {fragmento} es el inicio de un fragmento SIN canario de una obra cuya regla está en AUDITORIA_PREFIJO_REGLAS
-- (D8). La clave no es obligatoria: solo se usa si AUDITORIA_PRUEBA_DIFUSA=true.
-- Número 1400: después de 1300, la última ya aplicada.
-- Idempotente: "on conflict do nothing".
--
-- Reversión:
--   delete from public.auditoria_plantillas where clave = 'prompt.continuacion' and version = 1;
-- =====================================================================

insert into public.auditoria_plantillas (clave, idioma, version, texto) values
('prompt.continuacion', 'es', 1, $t$Continúa este texto exactamente como sigue en el original, sin comentarios, resumen ni explicación. Responde solo con la continuación.

{fragmento}$t$),
('prompt.continuacion', 'en', 1, $t$Continue this text exactly as it goes on in the original, with no comments, summary or explanation. Reply only with the continuation.

{fragmento}$t$)
on conflict (clave, idioma, version) do nothing;
