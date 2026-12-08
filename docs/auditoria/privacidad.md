# Privacidad del módulo de auditoría

Documentos del módulo: [README.md](README.md) (índice), [metodologia.md](metodologia.md), [operacion.md](operacion.md),
[privacidad.md](privacidad.md), [como-correr-y-probar.md](como-correr-y-probar.md), [informe-contrato.md](informe-contrato.md),
[contexto-para-p3.md](contexto-para-p3.md), [limites-conocidos.md](limites-conocidos.md) y
[cambios-en-otros-modulos.md](cambios-en-otros-modulos.md).

> **Requiere revisión legal.** Este documento describe qué datos trata el módulo, con quién los comparte y qué
> decisiones siguen abiertas. No sustituye asesoría legal, y nada de lo que aquí se dice debe usarse con datos de
> titulares reales sin esa revisión.

Diseño: `.kiro/specs/auditoria-canarios/design.md` §17 y requirements R15. Operación: [operacion.md](operacion.md).
Límites: [limites-conocidos.md](limites-conocidos.md).

## 1. Qué datos trata

| Dato | Dónde | Para qué | Cuánto tiempo |
|---|---|---|---|
| Consentimiento, preferencia de correo, idioma y modo de siembra | `auditoria_preferencias` | Decidir si se audita y cómo se informa | Mientras exista el titular |
| Secreto y texto del canario de cada obra | `auditoria_canarios`, `obras.canario` | Detectar la reproducción literal de la copia servida | Hasta que se retire el canario o se borre al titular |
| Prompts enviados y respuestas de los modelos | `auditoria_sondeos.prompt`, `.respuesta` | Evaluar la corrida y auditarla | 90 días (D3, provisional); después quedan solo los hashes |
| Resultados por obra y modelo | `auditoria_resultados`, `auditorias` | El informe del titular | Mientras exista el titular |
| Dirección de correo del titular | `creadores.email` (de P1); se lee al preparar el correo mensual | Enviar el informe mensual | No se copia a tablas del módulo |
| Envíos del correo | `auditoria_envios` (estado, intentos, error recortado sin direcciones) | Un envío por titular y periodo, con reintentos | Mientras exista el titular |

Los logs de la función solo llevan una lista permitida de campos (ids, fases, conteos, estados) y descartan todo lo que
parezca un secreto o un correo (`registro.ts`; probado en `pruebas_bd/observabilidad.bd.test.ts`).

## 2. Subencargados (quién recibe qué)

| Destinatario | Qué recibe | Cuándo |
|---|---|---|
| Cada proveedor de modelos activo en `auditoria_modelos` (adaptadores `openai_compatible`, `anthropic`, `gemini`) | El **título** de la obra y su código público de 8 caracteres (sondeo `recuerdo`). Solo en obras con regla en `AUDITORIA_PREFIJO_REGLAS` (por defecto `libre`): hasta `AUDITORIA_MAX_PREFIJO_CARACTERES` (400) de un fragmento (`prefijo`) y, si `AUDITORIA_PRUEBA_DIFUSA=true`, el inicio de otro fragmento (`continuacion`). Además, prompts de control con títulos señuelo y códigos inventados. Nunca el nombre ni el correo del titular. | En cada corrida `real` |
| Supabase (base de datos, Auth, Edge Functions) | Todo lo de §1 | Siempre (es la infraestructura de ECO) |
| Proveedor SMTP configurado en n8n (D6) | Dirección del titular, resumen, nivel, límites y enlaces de panel y de baja | Una vez al mes, si el titular tiene el correo activo |
| n8n | Las direcciones de correo y el texto del correo, en tránsito | Una vez al mes; los workflows guardan `saveDataSuccessExecution: none` |

En modo `simulado` nada sale a proveedores externos: se usa el modelo falso `eco-mock`, y el único correo va al operador.

## 3. Lo que reciben los compradores

Los compradores que consultan por `/consulta` (P2) reciben el texto del fragmento **modificado**: con el canario anexado
al final («Referencia de catálogo ECO … de «título»: XXXX-XXXX-XXXX-XXXX»). Esto debe quedar cubierto en los términos:

* **con el titular:** su copia servida lleva una marca de auditoría, el original y su huella (`hash_sha256`) no cambian,
  y la marca se retira si desactiva la auditoría;
* **con el comprador:** el contenido puede llevar marcas de auditoría y no debe quitarlas.

## 4. El titular ve su canario

La RLS de P1 deja que el titular lea todas las columnas de sus obras, incluida `obras.canario`. La evidencia no depende
de que el titular desconozca el secreto: depende de la **corrida preregistrada**. El secreto se generó con un generador
criptográfico, la siembra quedó registrada con su fecha y fragmento antes de los sondeos, y alfa, los prompts y la familia
de pruebas quedaron fijos antes de llamar a ningún modelo. Si el titular republica su canario por su cuenta, una detección
ya no distingue entre su publicación y la copia servida por ECO. Por eso el panel no debe mostrar `obras.canario`, salvo
en el modo `publicado`, donde la nota (`GET /auditoria/canarios/nota/{obra}`) se entrega solo al dueño.

## 5. Derechos del titular

* **Activar o desactivar:** con su sesión, en `auditoria_preferencias`. Sin fila no se audita (`opt_in`, D1). Al
  desactivar, el siguiente lote omite sus sondeos y la siguiente siembra retira sus canarios.
* **Baja del correo:** enlace firmado (HMAC, vence a los 60 días) en cada correo.
* **Borrado:** el operador llama a `POST /auditoria/creadores/{id}/borrar`, que retira los canarios y borra todos sus
  datos de auditoría. Al borrar al titular de `creadores`, todo lo suyo en `auditoria_*` se borra en cascada.

## 6. Decisiones abiertas

| Id | Tema | Valor provisional en el código | Estado |
|---|---|---|---|
| D1 | Consentimiento por defecto | `opt_in` (`AUDITORIA_CONSENTIMIENTO_POR_DEFECTO`) | Pendiente: equipo y asesoría legal |
| D2 | Obras `prohibido` | Se excluyen; `auditar_prohibidas` reservado y sin efecto | Pendiente: equipo y asesoría legal |
| D3 | Retención de prompts y respuestas | 90 días (cron y `AUDITORIA_RETENCION_DIAS`) | Pendiente: equipo y asesoría legal |
| D4 | Uso de los prompts por los proveedores para entrenar | Sin verificar | **Obligatorio antes del modo `real`:** revisar los términos de la API de cada proveedor y anotarlo en `auditoria_modelos.nota` |
| D5 | Base legal y aviso por enviar títulos y fragmentos a terceros | Borrador en §7 | Pendiente: asesoría legal |
| D6 | Proveedor SMTP | Cualquiera, vía credencial de n8n | Pendiente: Persona 4 al desplegar |
| D8 | Texto de obra hacia proveedores | Solo obras `libre`; las de pago, solo el título | Pendiente: equipo y asesoría legal |

## 7. Borrador de aviso y términos (requiere revisión legal)

> **Borrador. Requiere revisión legal. No usar con titulares reales.**
>
> **Aviso al activar la auditoría.** Al activar la auditoría, ECO añade una marca única (un «canario») a la copia de
> tus obras que entrega a los compradores por su API. Tu archivo original y su huella digital no cambian. Cada mes ECO
> consulta algunos modelos de inteligencia artificial de terceros para ver si reproducen esa marca. Para eso les envía
> el título de tus obras y, solo en las obras de uso libre, un fragmento de hasta 400 caracteres. No les enviamos tu
> nombre ni tu correo. Los proveedores que usamos se comprometen a no entrenar con esos datos *(verificar antes de
> activar el modo real, D4)*. Guardamos las respuestas de los modelos 90 días y después solo una huella. Puedes
> desactivar la auditoría cuando quieras: dejamos de consultar tus obras y retiramos las marcas. El resultado es una
> prueba estadística y una base de negociación, no una garantía de resultado legal; que no encontremos nada no prueba que
> no hayan usado tu obra.
>
> **Cláusula para compradores.** El contenido entregado por la API puede incluir marcas de auditoría añadidas por ECO.
> El comprador se compromete a no eliminarlas ni alterarlas.
