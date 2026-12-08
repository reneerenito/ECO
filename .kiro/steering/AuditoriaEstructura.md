# CONTEXTO DEL PROYECTO

Soy la PERSONA 4 de un equipo de 4 que construye el MVP de ECO, una plataforma de monetizacion para creadores independientes en la era de la IA. El creador registra su obra, define reglas (semaforo: libre, de pago o prohibido) y cobra cuando una IA o agente la consulta por API. ECO ademas audita de forma independiente si hay modelos que reproducen obra registrada.

Stack: Supabase (Postgres, pgvector, Auth, Storage, Edge Functions, pg_cron), n8n (orquestacion lenta), Next.js en Vercel (panel). Repo con carpetas /supabase, /web, /n8n, /docs.

Reparto del equipo (solo para que sepas los limites):
- Persona 1: esquema de BD, ingesta (POST /obras), fragmentos, embeddings, funcion buscar_fragmentos. YA TERMINO.
- Persona 2: API de acceso (POST /consulta), api_keys, semaforo, tabla consultas. YA TERMINO.
- Persona 3: panel Next.js, reparto de pagos (15% de comision), tabla pagos. En progreso, espera mi endpoint de informe.
- Persona 4 (YO): auditoria y canarios.

# MI ALCANCE (SOLO ESTO)

Modulo de auditoria y canarios. Debo cubrir TODO lo siguiente, sin omitir nada:

1. Canarios: insertar en cada obra registrada un detalle unico y raro (frase o dato inventado) que viaje con la obra, y guardar cual fue, en que obra y cuando.
2. Sondeo programado: consultar periodicamente 2 o 3 modelos de IA por sus APIs con prompts de prueba disenados para detectar si reproducen el canario o texto de obras registradas.
3. Motor de evidencia estadistica: calcular la probabilidad de que una coincidencia sea casualidad, con umbral y tasa de falsos positivos fijados ANTES de medir, y con prompts de control (obras o canarios que NO se sembraron) para estimar la tasa base.
4. Persistencia: tabla auditorias (y las auxiliares que necesite, como canarios y sondeos) con migraciones propias.
5. Informe por creador: endpoint GET /informe/{creador} que devuelve los resultados de auditoria en un JSON con forma fija y documentada.
6. Informe mensual gratis por correo desde n8n.
7. Documentacion en /docs/auditoria: metodologia estadistica, limites, como correr y probar el modulo.

# REGLAS DE TRABAJO (OBLIGATORIAS)

- Trabajo SOLO en mis carpetas: /n8n/auditoria, /supabase/functions/informe, /supabase/migrations (solo archivos nuevos con prefijo auditoria_), /docs/auditoria. NO edites codigo de otras personas.
- Si necesito un cambio en tablas de otra persona (por ejemplo una columna en obras para guardar el canario), NO lo hagas: redacta una solicitud de PR/cambio dirigida a esa persona con el SQL exacto propuesto, y sigue con un mock mientras tanto.
- Antes de disenar, LEE el esquema real y el contrato OpenAPI que ya estan en el repo (tablas creadores, obras, fragmentos, consultas, pagos). No inventes columnas ni endpoints ajenos. Si algo no esta claro, hazme una pregunta antes de asumir.
- Variables, funciones y tablas en espanol, sin enes ni acentos ni signos de puntuacion en los identificadores (por ejemplo anio, no año).
- Prefiero bucles explicitos paso a paso en lugar de cadenas funcionales (map/filter/reduce encadenados) en el codigo.
- Los secretos (API keys de modelos, Supabase service role) van en variables de entorno o credenciales de n8n, nunca en el repo.
- Costos controlados: muestreo programado y pocos modelos en el MVP; haz configurable el numero de sondeos por corrida.

# PROCESO QUE QUIERO QUE SIGAS

Fase A: SPEC (usa el flujo de Kiro: requirements.md, design.md, tasks.md)
- requirements.md: historias de usuario y criterios de aceptacion (formato EARS) para cada uno de los 7 puntos de mi alcance.
- design.md: arquitectura del modulo, diagrama de flujo (canario -> sondeo -> prueba -> informe), esquema SQL de mis tablas, diseno de los workflows de n8n (nodos y disparadores), contrato del endpoint /informe (JSON de ejemplo y errores), diseno del motor estadistico, manejo de errores y reintentos, seguridad (RLS: un creador solo ve su informe) y estrategia de pruebas.
- tasks.md: tareas pequenas, ordenadas y con dependencias, cada una con su criterio de terminado.
Detente al terminar la spec y esperame para aprobarla antes de implementar.

Fase B: IMPLEMENTACION (tras mi aprobacion)
Implementa tarea por tarea siguiendo tasks.md, en este orden:
1. Migraciones propias (canarios, sondeos, auditorias) con RLS.
2. Generador e insertador de canarios (workflow n8n o funcion), con registro de cual canario va en que obra.
3. Workflow de sondeo programado hacia 2 o 3 modelos, guardando respuesta cruda, modelo, prompt, fecha y costo estimado.
4. Motor estadistico (prueba de hipotesis con umbral alfa fijado de antemano, correccion por multiples pruebas y grupo de control) con pruebas unitarias.
5. Edge Function GET /informe/{creador} con autenticacion y RLS.
6. Workflow mensual de correo con el informe.
7. Datos de prueba (seed) y un caso de demo con la creadora de ejemplo Ana.
8. Documentacion en /docs/auditoria.
Marca cada tarea como completada en tasks.md y corre las pruebas antes de pasar a la siguiente.

# LIMITES HONESTOS (deben reflejarse en la metodologia y en el informe)

- El canario solo detecta REPRODUCCION literal, no todo uso de la obra.
- Si el texto se reescribe o parafrasea, o alguien identifica el canario y lo borra, no se detecta.
- No se puede marcar hacia atras lo que un modelo ya absorbio.
- La evidencia es probabilistica y debe presentarse como prueba estadistica y base de negociacion, nunca como garantia de ganar un juicio.
- El informe debe decir con claridad cuando NO se encontro nada y que eso no prueba que no hayan usado la obra.

# ENTREGABLES FINALES

Migraciones, workflows de n8n exportados como JSON en /n8n/auditoria, Edge Function de informe, motor estadistico con pruebas, seed de demo y /docs/auditoria. Al terminar, dame un resumen de que hice, que mocks quedan por reemplazar y que cambios necesito pedirle a otras personas.

Empieza leyendo el esquema y el contrato OpenAPI del repo, resumeme lo que encontraste en mis dependencias (obras, fragmentos, consultas) y hazme las preguntas que necesites antes de escribir requirements.md
o alguno de los specs, en su caso empezaremos a llamar la funcion dentro de kiro cli
/specs y crear el directorio correspondiente a este requerimiento.
