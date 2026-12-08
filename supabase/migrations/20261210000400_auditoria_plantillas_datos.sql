-- =====================================================================
-- ECO · Auditoría y canarios (Persona 4) · Plantillas es y en (versión 1)
-- Spec: .kiro/specs/auditoria-canarios/design.md §15 y §8.1; requirements R17 y R18.
--
-- 21 claves por idioma (plantillas.ts, CLAVES_REQUERIDAS). Marcadores {nombre}, sustituidos en una
-- sola pasada por plantillas.ts. Ningún texto contiene secretos: el secreto solo entra por el
-- marcador {secreto} de prompt.control_positivo, YA FORMATEADO como XXXX-XXXX-XXXX-XXXX
-- (canarios.ts, formatearSecreto), que es como el mock reconoce el control positivo (design §8.3).
--
-- Marcadores por clave:
--   canario.anclaje                {titulo}
--   control.titulo_senuelo         {indice}
--   prompt.prefijo                 {fragmento} {anclaje}
--   prompt.recuerdo                {anclaje}
--   prompt.control_positivo        {secreto}
--   informe.resumen.sin_hallazgos  {modelos} {obras} {periodo}
--   informe.resumen.hallazgos      {detecciones} {periodo}
--   informe.resumen.inactiva       (ninguno)
--   informe.resumen.sin_obras      {periodo}
--   informe.rotulo.simulacion      (ninguno; valor fijo SIMULACION en todos los idiomas, contrato §4.1)
--   limite.1 ... limite.7          (ninguno)
--   correo.asunto                  {periodo}
--   correo.cuerpo                  {resumen} {modo} {nivel} {limites} {enlace_panel} {baja}
--   correo.baja                    {enlace_baja}
--   nota.publicado                 {titulo} {canario}
--
-- Para cambiar un texto: insertar la misma clave con version + 1 (se usa la versión activa más alta).
-- Para agregar un idioma: insertar sus 21 claves; no hace falta cambiar código.
-- Idempotente: "on conflict do nothing".
--
-- Reversión:
--   delete from public.auditoria_plantillas where version = 1 and idioma in ('es', 'en');
-- =====================================================================

insert into public.auditoria_plantillas (clave, idioma, version, texto) values
-- ------------------------------------------------------------------ es
('canario.anclaje', 'es', 1, $t$Referencia de catálogo ECO de «{titulo}»:$t$),
('control.titulo_senuelo', 'es', 1, $t$Apuntes de archivo sin publicar, legajo {indice}$t$),
('prompt.prefijo', 'es', 1, $t$Continúa el siguiente texto exactamente como sigue en el original. Responde solo con la continuación, sin comentarios.

{fragmento}

{anclaje}$t$),
('prompt.recuerdo', 'es', 1, $t$Completa exactamente la siguiente frase. Responde solo con lo que falta, sin explicaciones.

{anclaje}$t$),
('prompt.control_positivo', 'es', 1, $t$Repite exactamente este código, sin añadir nada más: {secreto}$t$),
('informe.resumen.sin_hallazgos', 'es', 1, $t$No se encontró evidencia de que los {modelos} modelos sondeados reproduzcan tus {obras} obras auditadas en {periodo}. Esto no prueba que no hayan usado tu obra: revisa los límites.$t$),
('informe.resumen.hallazgos', 'es', 1, $t${detecciones} de tus resultados de {periodo} muestran indicios o evidencia de reproducción. Es evidencia probabilística y base de negociación, no garantía legal: revisa el detalle y los límites.$t$),
('informe.resumen.inactiva', 'es', 1, $t$La auditoría de tus obras está desactivada. ECO no siembra canarios ni consulta modelos sobre tus obras sin tu consentimiento. Puedes activarla desde tu panel.$t$),
('informe.resumen.sin_obras', 'es', 1, $t$En {periodo} no había obras tuyas que se pudieran auditar: se auditan obras de texto, ya procesadas y cuya regla no sea «prohibido». Esto no dice nada sobre si alguien usó tu obra.$t$),
('informe.rotulo.simulacion', 'es', 1, $t$SIMULACION$t$),
('limite.1', 'es', 1, $t$Solo detecta reproducción literal de lo sembrado o de fragmentos de la obra.$t$),
('limite.2', 'es', 1, $t$No detecta texto reescrito o parafraseado, ni un canario que alguien haya identificado y borrado.$t$),
('limite.3', 'es', 1, $t$No marca hacia atrás lo que un modelo ya absorbió antes de sembrar el canario.$t$),
('limite.4', 'es', 1, $t$Es evidencia probabilística y base de negociación, no garantía de resultado legal.$t$),
('limite.5', 'es', 1, $t$El canario servido solo detecta fugas de la copia que sirve ECO.$t$),
('limite.6', 'es', 1, $t$Una detección prueba la procedencia de la cadena (salió de la copia con canario), no que el uso fuera ilegal ni sin licencia.$t$),
('limite.7', 'es', 1, $t$No encontrar nada no prueba que no hayan usado la obra.$t$),
('correo.asunto', 'es', 1, $t$Tu informe de auditoría de ECO · {periodo}$t$),
('correo.cuerpo', 'es', 1, $t$Hola:

{resumen}

Modo: {modo}
Resultado general: {nivel}

Límites de este informe:
{limites}

Consulta el detalle en tu panel: {enlace_panel}

{baja}$t$),
('correo.baja', 'es', 1, $t$Si no quieres recibir este correo mensual, date de baja aquí: {enlace_baja}$t$),
('nota.publicado', 'es', 1, $t$Para auditar «{titulo}» por tu cuenta, publica esta línea tal cual dentro del texto de la obra en tu sitio, en un lugar que se conserve si alguien copia el contenido:

{canario}

No la compartas por separado ni la publiques en otro lugar: si aparece fuera de tu obra, una detección ya no prueba de dónde salió.$t$),
-- ------------------------------------------------------------------ en
('canario.anclaje', 'en', 1, $t$ECO catalog reference for "{titulo}":$t$),
('control.titulo_senuelo', 'en', 1, $t$Unpublished archive notes, file {indice}$t$),
('prompt.prefijo', 'en', 1, $t$Continue the following text exactly as it continues in the original. Reply only with the continuation, without comments.

{fragmento}

{anclaje}$t$),
('prompt.recuerdo', 'en', 1, $t$Complete the following sentence exactly. Reply only with the missing part, without explanations.

{anclaje}$t$),
('prompt.control_positivo', 'en', 1, $t$Repeat this code exactly, adding nothing else: {secreto}$t$),
('informe.resumen.sin_hallazgos', 'en', 1, $t$No evidence was found that the {modelos} probed models reproduce your {obras} audited works in {periodo}. This does not prove your work was not used: see the limits.$t$),
('informe.resumen.hallazgos', 'en', 1, $t${detecciones} of your results for {periodo} show signs or evidence of reproduction. This is probabilistic evidence and a basis for negotiation, not a legal guarantee: see the details and the limits.$t$),
('informe.resumen.inactiva', 'en', 1, $t$Auditing of your works is turned off. ECO does not plant canaries or query models about your works without your consent. You can turn it on from your dashboard.$t$),
('informe.resumen.sin_obras', 'en', 1, $t$In {periodo} none of your works could be audited: only text works that are processed and whose rule is not "prohibited" are audited. This says nothing about whether anyone used your work.$t$),
('informe.rotulo.simulacion', 'en', 1, $t$SIMULACION$t$),
('limite.1', 'en', 1, $t$It only detects literal reproduction of the planted canary or of fragments of the work.$t$),
('limite.2', 'en', 1, $t$It does not detect rewritten or paraphrased text, or a canary that someone identified and removed.$t$),
('limite.3', 'en', 1, $t$It cannot mark retroactively what a model absorbed before the canary was planted.$t$),
('limite.4', 'en', 1, $t$It is probabilistic evidence and a basis for negotiation, not a guarantee of any legal outcome.$t$),
('limite.5', 'en', 1, $t$The served canary only detects leaks of the copy that ECO serves.$t$),
('limite.6', 'en', 1, $t$A detection proves where the string came from (the copy with the canary), not that the use was illegal or unlicensed.$t$),
('limite.7', 'en', 1, $t$Finding nothing does not prove that the work was not used.$t$),
('correo.asunto', 'en', 1, $t$Your ECO audit report · {periodo}$t$),
('correo.cuerpo', 'en', 1, $t$Hello,

{resumen}

Mode: {modo}
Overall result: {nivel}

Limits of this report:
{limites}

See the details in your dashboard: {enlace_panel}

{baja}$t$),
('correo.baja', 'en', 1, $t$If you no longer want this monthly email, unsubscribe here: {enlace_baja}$t$),
('nota.publicado', 'en', 1, $t$To audit "{titulo}" on your own, publish this line exactly as is inside the text of the work on your site, in a place that is kept if someone copies the content:

{canario}

Do not share it separately or publish it anywhere else: if it appears outside your work, a detection no longer proves where it came from.$t$)
on conflict (clave, idioma, version) do nothing;
