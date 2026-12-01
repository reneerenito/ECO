# Requisitos · Datos e ingesta (Persona 1)

## R1. Esquema compartido
**Historia:** Como equipo, queremos un esquema único desde el día 1 para trabajar con mocks sin bloquearnos.
1. THE SYSTEM SHALL tener las tablas creadores, obras, fragmentos, compradores, api_keys, consultas, pagos y auditorias.
2. THE SYSTEM SHALL tener RLS activo en todas las tablas.
3. WHEN un creador autenticado consulta cualquier tabla THE SYSTEM SHALL devolver solo filas de sus obras.
4. WHEN el rol anon consulta cualquier tabla THE SYSTEM SHALL negar el acceso.
5. WHEN un usuario se registra en Auth THE SYSTEM SHALL crear su creador o enlazar uno existente con el mismo email.

## R2. Registro de obra (POST /obras)
**Historia:** Como creadora, quiero registrar mi obra para probar que es mía y decidir cómo se usa.
1. WHEN llega un archivo, contenido o URL THE SYSTEM SHALL guardar el original en Storage.
2. THE SYSTEM SHALL calcular el SHA-256 del original y guardar el sello de tiempo del registro.
3. WHEN el hash o el guid_rss ya existen para ese creador THE SYSTEM SHALL responder 409 con el id existente.
4. WHEN la obra es de texto THE SYSTEM SHALL dividirla en fragmentos de máximo ~1000 caracteres y generar embeddings de 384 dimensiones.
5. WHEN la regla es de_pago y el precio es 0 o falta THE SYSTEM SHALL usar el precio por defecto del creador o responder 400.
6. WHEN la obra es audio, video o imagen THE SYSTEM SHALL registrarla sin fragmentos y avisarlo.

## R3. Búsqueda (buscar_fragmentos)
**Historia:** Como Persona 2, quiero buscar fragmentos relevantes para responder /consulta.
1. THE SYSTEM SHALL devolver como máximo n fragmentos (n ≤ 50) ordenados por relevancia.
2. THE SYSTEM SHALL excluir siempre obras prohibidas y obras que no estén en estado lista.
3. THE SYSTEM SHALL devolver regla, precio, autor y título de cada fragmento.
4. WHEN no llega embedding THE SYSTEM SHALL buscar solo por texto en español.
5. WHEN el rol no es service_role THE SYSTEM SHALL negar la ejecución.

## R4. Ingesta RSS
1. WHEN corre el workflow THE SYSTEM SHALL leer el feed de cada creador con rss_url y enviar cada artículo a /obras.
2. WHEN un artículo ya existe THE SYSTEM SHALL ignorarlo sin detener el workflow.
3. THE SYSTEM SHALL completar los embeddings pendientes al final de cada corrida.
