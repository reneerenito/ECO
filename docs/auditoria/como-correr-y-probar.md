# Cómo correr y probar el módulo de auditoría

Documentos del módulo: [README.md](README.md) (índice), [metodologia.md](metodologia.md), [operacion.md](operacion.md),
[privacidad.md](privacidad.md), [como-correr-y-probar.md](como-correr-y-probar.md), [informe-contrato.md](informe-contrato.md),
[contexto-para-p3.md](contexto-para-p3.md), [limites-conocidos.md](limites-conocidos.md) y
[cambios-en-otros-modulos.md](cambios-en-otros-modulos.md).

Guía para levantar el módulo en local, probarlo y correr la demo. Metodología: [metodologia.md](metodologia.md). Lo que
falta o no se verificó: [limites-conocidos.md](limites-conocidos.md). Contrato del informe:
[informe-contrato.md](informe-contrato.md). Estado de cada endpoint: [contexto-para-p3.md](contexto-para-p3.md). Cambios en
tablas de otros módulos: [cambios-en-otros-modulos.md](cambios-en-otros-modulos.md). Operación en producción:
[operacion.md](operacion.md). Privacidad: [privacidad.md](privacidad.md).

Todo lo de esta guía usa el modelo simulado `eco-mock/mock-1` o un cliente de prueba inyectado. El modo `real` con
proveedores externos no se ha ejecutado.

## 1. Requisitos

* Deno 2 (`export PATH="$HOME/.deno/bin:$PATH"`), Supabase CLI, `psql`, `curl`, `python3` (guiones y SMTP local) y Docker.
* `npx` (Node) solo para `deno task contrato:lint`.
* Todos los comandos se corren desde la raíz del repo, salvo `deno test`, que se corre en cada carpeta de función.

## 2. Arranque local

```bash
# Supabase sin los servicios que no usa el módulo
supabase start -x studio,imgproxy,vector,logflare,realtime,mailpit,postgres-meta,supavisor
supabase db reset                      # aplica migraciones y el seed de P1

# variables de las funciones (el archivo está en .gitignore; los valores de abajo son de desarrollo)
cat > supabase/functions/.env <<'ENV'
INGESTA_SECRET=demo-llave-local-solo-para-desarrollo
ECO_ENTORNO=desarrollo
ECO_IDIOMA_POR_DEFECTO=es
ECO_URL_PANEL=http://localhost:3000
AUDITORIA_SECRETO_BAJA=demo-secreto-baja-local
AUDITORIA_ALFA=0.01
AUDITORIA_PRESUPUESTO_MAX_USD=2.00
AUDITORIA_CONSENTIMIENTO_POR_DEFECTO=opt_in
AUDITORIA_MOCK_PROBABILIDAD=1
AUDITORIA_MOCK_SEMILLA=1
ENV

# las funciones; --no-verify-jwt porque se autentican con x-eco-ingesta-key o con el JWT dentro del código
supabase functions serve --no-verify-jwt --env-file supabase/functions/.env
```

Opcionales (lista completa en `supabase/functions/auditoria/entorno.ejemplo.env`): `ECO_URL_FUNCIONES` (base del
enlace de baja del correo), `AUDITORIA_PRUEBA_DIFUSA` y `AUDITORIA_DIFUSA_NULOS` (prueba difusa, apagada por defecto) y
`AUDITORIA_RETENCION_DIAS`.

`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y `SUPABASE_DB_URL` los inyecta el servidor de funciones. El modelo
mock (`eco-mock/mock-1`) no está en ninguna migración: lo activa `demo.ts` con
`auditoria/herramientas/seed_desarrollo.sql` si hace falta.

## 3. Pruebas

```bash
export BD_PRUEBAS_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
cd supabase/functions/auditoria && deno test --allow-env --allow-read --allow-net --allow-run
cd ../informe && deno test --allow-env --allow-read --allow-net
cd ../../.. && deno test --allow-env --allow-read supabase/functions/_shared/ supabase/functions/consulta/   # P1 y P2
```

* Resultado del 2026-12-10 tras `supabase db reset`: auditoría 262 pruebas, informe 2 y P1 y P2 22, todas OK. Sin
  `BD_PRUEBAS_URL`, auditoría corre 140 e ignora las 122 de base.
* Sin `BD_PRUEBAS_URL` se saltan las pruebas con base de datos (quedan las puras).
* `rls.bd.test.ts` además necesita la API local (`supabase status`); si no está, se salta.
* `--allow-run` lo piden la prueba del proceso de `demo.ts` y la lectura de `supabase status`.
* Las pruebas usan ids aleatorios y borran lo que crean. No dependen del seed, pero suponen una base **sin otros titulares con
  consentimiento ni otros modelos activos**: la demo los deja (titulares sintéticos con `auditoria_activa`, el modelo `eco-mock` y
  sus corridas), así que corre `supabase db reset` entre la demo y las pruebas.

### Lint, formato, contrato y datos fijos

```bash
(cd supabase/functions/auditoria && deno lint && deno fmt --check && deno task contrato:lint)
bash supabase/functions/auditoria/herramientas/revisar_datos_fijos.sh   # falla si hay ids o correos del seed en el módulo
```

`.github/workflows/auditoria.yml` corre lo mismo en CI, más las migraciones reaplicadas y las pruebas con base (todavía
no se ha ejecutado en GitHub, ver [limites-conocidos.md](limites-conocidos.md) §2).

### Prueba de humo en Edge Runtime

Con `functions serve` corriendo: `bash supabase/functions/auditoria/pruebas/humo_edge.sh`. Siembra y retira un canario en
una obra sintética con el embedding real `gte-small` y comprueba que el fragmento queda restaurado byte a byte.

### Prueba de carga (T29)

`pruebas_bd/carga.bd.test.ts` corre dentro de la suite: 200 titulares con 1 a 10 obras (semilla 2029), una corrida
simulada completa por la API con el mock (probabilidad 0,5) y el informe de 20 titulares elegidos al azar. Variables:
`PRUEBA_CARGA_TITULARES` (200 por defecto) y `PRUEBA_CARGA_MAX_SEGUNDOS` (300 por defecto).

Resultado del 2026-12-10 en la máquina de desarrollo, con la base local recién reseteada: 1155 obras, 200 titulares
auditados, 542 pruebas, 1322 sondeos (todos `ok`), 4,6 s de inserción, 12,8 s de corrida, 0,012574 USD de costo
simulado sobre 2,00 USD de presupuesto, estado `completada`. Los 20 informes traen solo obras de su titular y sus
totales coinciden con la base. El mock no tiene latencia de red: con proveedores reales el tiempo lo domina la latencia
de cada llamada, y no está medido.

## 4. Guion del HITO DEMO

Con lo anterior corriendo, desde la raíz del repo:

```bash
bash supabase/functions/auditoria/herramientas/hito_demo.sh
```

El guion hace, en orden, y falla si algún paso no da lo esperado:

0. Crea un usuario de Auth local con contraseña y un titular sintético enlazado a él (3 obras).
1. `demo.ts`: siembra canarios simulados, crea la corrida `simulado` del periodo y la avanza lote por lote hasta
   `terminada` (11 lotes: sembrar … publicar). No escribe en `auditorias` ni marca `visible_titular`.
2. `GET /functions/v1/informe/v1/{creador}?modo=simulado&mes=…` con la llave: informe con `rotulo = "SIMULACION"`, niveles,
   los 7 límites y paginación (`limite=2` deja `siguiente_cursor`).
3. El mismo informe con el JWT del titular: 403 `modo_no_permitido`.
4. El informe `real` del titular: 404 `informe_no_disponible`.

Para usar otro periodo: `ECO_DEMO_PERIODO=2026-10 bash …`. Para ver `sin_hallazgos` en lugar de `evidencia`, pon
`AUDITORIA_MOCK_PROBABILIDAD=0` en `supabase/functions/.env` (para `demo.ts`).

Dos obras con el mismo título ya no se confunden: el anclaje del canario lleva un código de 8 caracteres del UUID de la
obra. Aun así conviene `supabase db reset` entre demos para partir de una base limpia.

## 5. Workflows de n8n

```bash
bash supabase/functions/auditoria/herramientas/probar_n8n.sh   # ~4 min; necesita docker
```

Levanta n8n en Docker (`docker.n8n.io/n8nio/n8n`, puertos 5799, 5798, 5688 y 5689), importa la credencial y los
workflows de `n8n/auditoria/` y los ejecuta con `n8n execute` contra `functions serve`. Comprueba: corrida simulada hasta
`terminada`; repetir no cambia costo ni sondeos; ante 409 espera 30 s y sigue; con `max_minutos = 0` corta sin avanzar; el
workflow de siembra siembra las obras pendientes; el de alertas manda un correo por alerta al operador y, si el SMTP
rechaza uno, esa alerta sigue pendiente; el de correo mensual manda el informe con enlace de baja, un rechazo deja el envío
pendiente con espera y la reanudación manda solo el que faltaba, sin duplicados. El SMTP es local
(`herramientas/smtp_sumidero.py`, puerto 2527) y no envía nada fuera. Deja datos sintéticos: `supabase db reset` después.

## 6. Herramientas

| Archivo | Para qué |
|---|---|
| `auditoria/herramientas/datos_sinteticos.ts` | N titulares con M obras desde una semilla; `--usuarios id1,id2` enlaza usuarios de Auth existentes |
| `auditoria/herramientas/seed_desarrollo.sql` | Activa el modelo mock; solo desarrollo |
| `auditoria/herramientas/demo.ts` | Corrida simulada completa; se niega a correr con `ECO_ENTORNO=produccion` |
| `auditoria/herramientas/hito_demo.sh` | El guion de arriba |
| `auditoria/herramientas/probar_n8n.sh` | Prueba de los workflows de n8n (§5) |
| `auditoria/herramientas/smtp_sumidero.py` | SMTP local que guarda los correos como `.eml` y puede rechazar los primeros |
| `auditoria/herramientas/revisar_datos_fijos.sh` | Busca ids, correos, nombres y la llave del seed en el módulo (CI) |
| `auditoria/pruebas/humo_edge.sh` | Siembra y retiro con el embedding real (§3) |

## 7. Orden recomendado desde una base limpia

```bash
supabase start -x studio,imgproxy,vector,logflare,realtime,mailpit,postgres-meta,supavisor
supabase db reset                       # 1. base limpia (obligatorio antes de las pruebas de BD)
# 2. crear supabase/functions/.env como en §2
export BD_PRUEBAS_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
export PATH="$HOME/.deno/bin:$PATH"
(cd supabase/functions/auditoria && deno test --allow-env --allow-read --allow-net --allow-run)
(cd supabase/functions/informe && deno test --allow-env --allow-read --allow-net)
deno test --allow-env --allow-read supabase/functions/_shared/ supabase/functions/consulta/   # P1 y P2
supabase db reset                       # 3. otra vez antes de la demo o de probar_n8n.sh
supabase functions serve --no-verify-jwt --env-file supabase/functions/.env   # en otra terminal
bash supabase/functions/auditoria/pruebas/humo_edge.sh
bash supabase/functions/auditoria/herramientas/hito_demo.sh
supabase db reset                       # 4. antes de probar_n8n.sh o de volver a probar
bash supabase/functions/auditoria/herramientas/probar_n8n.sh
supabase db reset                       # 5. deja la base limpia
```

Verificado el 2026-12-10: se ejecutó este bloque tal como está escrito, con el `.env` de §2, en un solo guion con
`set -euo pipefail`. `supabase functions serve` ya corría en otra terminal, así que no se lanzó otro. Resultados:
auditoría 262 OK, informe 2 OK, P1 y P2 22 OK, `humo_edge.sh` OK (embedding de 384 dimensiones al sembrar y al retirar),
`hito_demo.sh` OK y `probar_n8n.sh` OK en los casos A a F. Duró unos 7 minutos. `supabase start` con el stack ya
levantado no falla.

## 8. Migraciones

Las migraciones del módulo llevan el prefijo `auditoria_` y son idempotentes. Se pueden reaplicar a mano:

```bash
psql "$BD_PRUEBAS_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261210001000_auditoria_alta_creador.sql
```

Orden: `0100` tablas, `0200` funciones, `0400` plantillas, `0450` siembra, `0800` plantillas de anclaje v2, `0900` borrado,
`1000` corrección de `alta_creador`, `1100` vista de métricas, `1200` retención, `1300` cron de retención, `1400` plantilla
de la prueba difusa y `1500` siembra publicada. Para reaplicarlas todas:

```bash
for f in supabase/migrations/*_auditoria_*.sql; do psql "$BD_PRUEBAS_URL" -q -v ON_ERROR_STOP=1 -f "$f" || break; done
```

## 9. Qué falta para correr en real

Cargar las llaves de los modelos como secretos (`AUDITORIA_LLAVE_*`, `supabase secrets set`), activar los modelos reales en
`auditoria_modelos` con precios e ids verificados, activar la confirmación de correo en Supabase y verificar los términos de
los proveedores. Pasos en [operacion.md](operacion.md) §2 y §10; pendientes en [limites-conocidos.md](limites-conocidos.md).
