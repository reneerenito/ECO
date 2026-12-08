#!/usr/bin/env bash
# Prueba (T14) de los workflows de n8n de auditoria contra `functions serve` local, con n8n en Docker.
# Importa los workflows de n8n/auditoria/ y los ejecuta con la CLI de n8n (`n8n execute`). Comprueba que:
#   A. la corrida simulada llega a `terminada` solo con las llamadas del workflow;
#   B. repetir el workflow sobre una corrida terminada no hace nada;
#   C. ante 409 `lote_en_curso` espera 30 s y continua; con `max_minutos = 0` corta sin terminar;
#   D. el workflow de siembra siembra las obras pendientes;
#   E. el workflow de alertas envia un correo por alerta pendiente al operador y la marca atendida; si el SMTP
#      falla, la alerta sigue pendiente;
#   F. el workflow de correo manda el informe real a titulares elegibles, un fallo SMTP deja el envio pendiente con
#      espera y al reanudar solo sale el que falto; no hay correo duplicado.
# Requisitos: docker, deno 2, psql, python3, `supabase start`, `supabase db reset` y
# `supabase functions serve --no-verify-jwt --env-file supabase/functions/.env` corriendo.
# Uso, desde la raiz del repo:  bash supabase/functions/auditoria/herramientas/probar_n8n.sh
set -euo pipefail
command -v deno >/dev/null || { echo "Falta deno 2 en el PATH"; exit 1; }

RAIZ="$(pwd)"
DB="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
LLAVE="$(grep -E '^INGESTA_SECRET=' supabase/functions/.env | cut -d= -f2-)"
BASE="${ECO_BASE_URL:-http://127.0.0.1:54321/functions/v1}"
IMAGEN="${N8N_IMAGEN:-docker.n8n.io/n8nio/n8n:latest}"
TMP="$(mktemp -d)"; chmod 777 "$TMP"; mkdir "$TMP/data"; chmod 777 "$TMP/data"
PUERTO_SMTP="${PUERTO_SMTP:-2527}"
CORREO_OPERADOR="operador@ejemplo-prueba.org"
CONTENEDOR="eco_n8n_prueba_$$"
PID_SMTP=""
limpiar() { [ -n "$PID_SMTP" ] && kill "$PID_SMTP" 2>/dev/null || true; docker rm -f "$CONTENEDOR" >/dev/null 2>&1 || true; rm -rf "$TMP"; }
trap limpiar EXIT
ok() { echo "   OK: $1"; }
falla() { echo "   FALLA: $1"; exit 1; }

# n8n necesita arrancar una vez para crear sus llaves de cifrado; despues se usa su CLI dentro del contenedor.
# Puertos propios para no chocar con un n8n que ya este corriendo en la maquina.
docker run -d --name "$CONTENEDOR" --network host -v "$TMP/data:/home/node/.n8n" -v "$TMP:/prueba" \
  -e N8N_ENCRYPTION_KEY=prueba -e N8N_PORT=5799 -e N8N_RUNNERS_ENABLED=false -e N8N_RUNNERS_BROKER_PORT=5689 \
  -e N8N_BLOCK_ENV_ACCESS_IN_NODE=false -e ECO_BASE_URL="$BASE" \
  -e ECO_CORREO_OPERADOR="$CORREO_OPERADOR" -e ECO_CORREO_REMITENTE="eco@ejemplo-prueba.org" "$IMAGEN" start >/dev/null
for _ in $(seq 1 60); do curl -s -o /dev/null -m 2 http://127.0.0.1:5799/healthz && break; sleep 2; done
sleep 5
n8n() { docker exec -e N8N_PORT=5798 -e N8N_RUNNERS_BROKER_PORT=5688 "$CONTENEDOR" n8n "$@"; }
preparar() { # origen id modo periodo max_minutos
  python3 - "$@" "$TMP" <<'PY'
import json, sys
origen, id_, modo, periodo, max_min, tmp = sys.argv[1:7]
w = json.load(open(origen)); w["id"] = id_
for n in w["nodes"]:
    if n["name"] == "Parámetros":
        for a in n["parameters"]["assignments"]["assignments"]:
            if a["name"] == "modo": a["value"] = modo
            if a["name"] == "periodo" and periodo != "-": a["value"] = periodo
            if a["name"] == "max_minutos" and max_min != "-": a["value"] = int(max_min)
json.dump([w], open(f"{tmp}/{id_}.json", "w"), ensure_ascii=False)
PY
  chmod 644 "$TMP/$2.json"
}
ejecutar() { # id
  n8n import:workflow --input="/prueba/$1.json" >/dev/null 2>&1
  n8n execute --id="$1" --rawOutput > "$TMP/salida_$1.txt" 2>&1

}
sql() { psql "$DB" -tAc "$1"; }

echo "== preparacion: credencial, modelo mock y un titular sintetico"
cat > "$TMP/cred.json" <<JSON
[{"id":"eco-ingesta","name":"ECO · x-eco-ingesta-key","type":"httpHeaderAuth","data":{"name":"x-eco-ingesta-key","value":"$LLAVE"}},
 {"id":"eco-smtp","name":"ECO · SMTP","type":"smtp","data":{"host":"127.0.0.1","port":$PUERTO_SMTP,"user":"prueba","password":"prueba","secure":false,"disableStartTls":true,"hostName":""}}]
JSON
chmod 644 "$TMP/cred.json"
n8n import:credentials --input=/prueba/cred.json 2>&1 | grep -q "Successfully imported" || falla "no se importo la credencial"
psql "$DB" -q -f supabase/functions/auditoria/herramientas/seed_desarrollo.sql
export SUPABASE_DB_URL="$DB"
CREADOR1=$(deno run --allow-env --allow-net --allow-read supabase/functions/auditoria/herramientas/datos_sinteticos.ts \
  --titulares 1 --obras 3 --semilla 5 | python3 -c "import sys,json; print(json.load(sys.stdin)[0]['creadorId'])")
PERIODO_A="${PERIODO_A:-2026-09}"; PERIODO_C="${PERIODO_C:-2026-08}"

echo "== A. corrida simulada hasta terminada con el workflow de corrida"
preparar n8n/auditoria/auditoria_corrida.json wfA simulado "$PERIODO_A" -
ejecutar wfA || { tail -20 "$TMP/salida_wfA.txt"; falla "el workflow termino con error"; }
[ "$(sql "select fase||'/'||estado from auditoria_corridas where periodo='$PERIODO_A' and modo='simulado'")" = "terminada/completada" ] \
  && ok "la corrida $PERIODO_A quedo terminada/completada" || falla "la corrida no termino"
[ "$(sql "select count(*) from auditorias a join obras o on o.id=a.obra_id where o.creador_id='$CREADOR1'")" = "0" ] \
  && ok "no escribio en auditorias (simulado)" || falla "escribio en auditorias"

echo "== B. repetir el workflow sobre la corrida terminada no hace nada"
ANTES=$(sql "select c.costo_usd||'/'||count(*) from auditoria_corridas c join auditoria_sondeos s on s.corrida_id=c.id where c.periodo='$PERIODO_A' group by c.costo_usd")
ejecutar wfA || falla "la repeticion termino con error"
DESPUES=$(sql "select c.costo_usd||'/'||count(*) from auditoria_corridas c join auditoria_sondeos s on s.corrida_id=c.id where c.periodo='$PERIODO_A' group by c.costo_usd")
[ "$ANTES" = "$DESPUES" ] && ok "costo y sondeos iguales ($ANTES)" || falla "cambio ($ANTES -> $DESPUES)"

echo "== C. 409 lote_en_curso: espera 30 s y continua"
CID=$(curl -s -X POST "$BASE/auditoria/corridas" -H "x-eco-ingesta-key: $LLAVE" -H "content-type: application/json" \
  -d "{\"periodo\":\"$PERIODO_C\",\"modo\":\"simulado\"}" | python3 -c "import sys,json; print(json.load(sys.stdin)['corrida']['id'])")
sql "select auditoria_tomar_lote('$CID'::uuid, gen_random_uuid(), 20)" >/dev/null
preparar n8n/auditoria/auditoria_corrida.json wfC simulado "$PERIODO_C" -
T0=$(date +%s)
ejecutar wfC || { tail -20 "$TMP/salida_wfC.txt"; falla "el workflow termino con error"; }
T1=$(date +%s)
[ "$(sql "select fase from auditoria_corridas where id='$CID'")" = "terminada" ] && ok "termino tras esperar ($((T1-T0)) s)" || falla "no termino"
[ $((T1-T0)) -ge 28 ] && ok "espero al menos 28 s por el 409" || falla "no espero ante el 409"

echo "== C2. corte por tiempo: con max_minutos = 0 y el lote ocupado, termina sin avanzar"
sql "select auditoria_tomar_lote('$CID'::uuid, gen_random_uuid(), 1)" >/dev/null || true
PERIODO_C2="${PERIODO_C2:-2026-07}"
CID2=$(curl -s -X POST "$BASE/auditoria/corridas" -H "x-eco-ingesta-key: $LLAVE" -H "content-type: application/json" \
  -d "{\"periodo\":\"$PERIODO_C2\",\"modo\":\"simulado\"}" | python3 -c "import sys,json; print(json.load(sys.stdin)['corrida']['id'])")
sql "select auditoria_tomar_lote('$CID2'::uuid, gen_random_uuid(), 120)" >/dev/null
preparar n8n/auditoria/auditoria_corrida.json wfC2 simulado "$PERIODO_C2" 0
ejecutar wfC2 || falla "el workflow termino con error"
[ "$(sql "select fase from auditoria_corridas where id='$CID2'")" = "sembrar" ] \
  && ok "corto sin avanzar (la fase sigue en sembrar)" || falla "avanzo pese al corte"

echo "== D. workflow de siembra"
CREADOR2=$(deno run --allow-env --allow-net --allow-read supabase/functions/auditoria/herramientas/datos_sinteticos.ts \
  --titulares 1 --obras 4 --semilla 6 | python3 -c "import sys,json; print(json.load(sys.stdin)[0]['creadorId'])")
[ "$(sql "select count(*) from auditoria_canarios c join obras o on o.id=c.obra_id where o.creador_id='$CREADOR2'")" = "0" ] || falla "ya habia canarios"
preparar n8n/auditoria/auditoria_siembra.json wfD simulado - -
ejecutar wfD || { tail -20 "$TMP/salida_wfD.txt"; falla "el workflow de siembra termino con error"; }
SEMBRADAS=$(sql "select count(*) from auditoria_canarios c join obras o on o.id=c.obra_id where o.creador_id='$CREADOR2' and c.sembrado and c.retirado_en is null")
OBRAS=$(sql "select count(*) from obras where creador_id='$CREADOR2' and regla <> 'prohibido'")
[ "$SEMBRADAS" = "$OBRAS" ] && [ "$OBRAS" -gt 0 ] && ok "$SEMBRADAS de $OBRAS obras sembradas" || falla "sembradas $SEMBRADAS de $OBRAS"

echo "== E. alertas al operador"
python3 supabase/functions/auditoria/herramientas/smtp_sumidero.py "$PUERTO_SMTP" "$TMP/correos" 1 & PID_SMTP=$!
sleep 1
sql "delete from auditoria_alertas where corrida_id is null" >/dev/null
sql "insert into auditoria_alertas (corrida_id, tipo, clave, detalle) values (null, 'costo_alto', 'prueba_n8n_1', '{\"pct_alerta\": 80}'::jsonb), (null, 'corrida_parcial', 'prueba_n8n_2', '{\"errores\": 3}'::jsonb)" >/dev/null
preparar n8n/auditoria/auditoria_alertas.json wfE - - -
ejecutar wfE || { tail -20 "$TMP/salida_wfE.txt"; falla "el workflow de alertas termino con error"; }
ATENDIDAS=$(sql "select count(*) from auditoria_alertas where clave like 'prueba_n8n_%' and atendida_en is not null")
CORREOS=$(ls "$TMP/correos" 2>/dev/null | wc -l)
[ "$ATENDIDAS" = "1" ] && [ "$CORREOS" = "1" ] && ok "el SMTP rechazo el primer envio: 1 alerta atendida, 1 correo, 1 sigue pendiente" || falla "atendidas=$ATENDIDAS correos=$CORREOS"
ejecutar wfE || falla "la segunda vuelta termino con error"
ATENDIDAS=$(sql "select count(*) from auditoria_alertas where clave like 'prueba_n8n_%' and atendida_en is not null")
CORREOS=$(ls "$TMP/correos" | wc -l)
[ "$ATENDIDAS" = "2" ] && [ "$CORREOS" = "2" ] && ok "la segunda vuelta envio la que faltaba" || falla "atendidas=$ATENDIDAS correos=$CORREOS"
grep -q "X-Sumidero-Para: .*$CORREO_OPERADOR" "$TMP"/correos/mensaje_001.eml && ok "el correo va al operador" || falla "destinatario incorrecto"
sql "delete from auditoria_alertas where clave like 'prueba_n8n_%'" >/dev/null

echo "== F. correo mensual"
kill "$PID_SMTP" 2>/dev/null || true; sleep 1
python3 supabase/functions/auditoria/herramientas/smtp_sumidero.py "$PUERTO_SMTP" "$TMP/correos_f" 1 & PID_SMTP=$!
sleep 1
PERIODO_F="1999-05"
sql "delete from auditoria_corridas where periodo='$PERIODO_F' and modo='real'" >/dev/null
sql "delete from creadores where email like '%@correo-n8n-prueba.org'" >/dev/null
psql "$DB" -q -v ON_ERROR_STOP=1 <<SQL
with m as (select id from auditoria_modelos where proveedor = 'eco-mock' limit 1),
c as (insert into auditoria_corridas (periodo, modo, estado, fase, alfa, semilla, hash_configuracion, version_metodologia,
        presupuesto_max_usd, pct_max_por_titular)
      values ('$PERIODO_F', 'real', 'completada', 'terminada', 0.01, 1, 'x', '1.1.0', 2, 100) returning id),
t as (insert into creadores (nombre, email) values ('Titular correo n8n 1', 'uno@correo-n8n-prueba.org'),
                                                   ('Titular correo n8n 2', 'dos@correo-n8n-prueba.org') returning id),
p as (insert into auditoria_preferencias (creador_id, auditoria_activa) select id, true from t),
o as (insert into obras (creador_id, titulo, hash_sha256, regla, estado, num_fragmentos)
      select id, 'Obra correo n8n', md5(id::text) || md5(id::text), 'libre', 'lista', 1 from t returning id, creador_id)
insert into auditoria_resultados (corrida_id, modo, creador_id, obra_id, modelo_id, prueba, version_metodologia, nivel,
                                  visible_titular)
select c.id, 'real', o.creador_id, o.id, m.id, 'exacta', '1.1.0', 'sin_hallazgos', true from c, o, m;
SQL
preparar n8n/auditoria/auditoria_correo.json wfF real "$PERIODO_F" -
ejecutar wfF || { tail -20 "$TMP/salida_wfF.txt"; falla "el workflow de correo termino con error"; }
[ "$(ls "$TMP/correos_f" 2>/dev/null | wc -l)" = "1" ] && [ "$(sql "select count(*) from auditoria_envios where periodo='$PERIODO_F' and estado='enviado'")" = "1" ] \
  && [ "$(sql "select count(*) from auditoria_envios where periodo='$PERIODO_F' and estado='pendiente' and intentos=1")" = "1" ] \
  && ok "uno enviado y el otro quedo pendiente con espera tras el rechazo del SMTP" || falla "estado tras la primera vuelta"
grep -q "Si no quieres recibir este correo mensual" "$TMP"/correos_f/mensaje_001.eml && grep -q "baja?t=" "$TMP"/correos_f/mensaje_001.eml \
  && ok "el correo lleva el enlace de baja" || falla "falta el enlace de baja"
ejecutar wfF || falla "la repeticion termino con error"
[ "$(ls "$TMP/correos_f" | wc -l)" = "1" ] && ok "repetir antes de la espera no reenvia" || falla "reenvio"
sql "update auditoria_envios set siguiente_intento_en = now() - interval '1 minute' where periodo='$PERIODO_F' and estado='pendiente'" >/dev/null
ejecutar wfF || falla "la reanudacion termino con error"
[ "$(ls "$TMP/correos_f" | wc -l)" = "2" ] && [ "$(sql "select count(*) from auditoria_envios where periodo='$PERIODO_F' and estado='enviado'")" = "2" ] \
  && ok "la reanudacion envio solo el que faltaba (2 correos, 2 enviados)" || falla "estado tras reanudar"
ejecutar wfF || falla "la ultima vuelta termino con error"
[ "$(ls "$TMP/correos_f" | wc -l)" = "2" ] && ok "sin duplicados" || falla "duplicados"
sql "delete from auditoria_corridas where periodo='$PERIODO_F' and modo='real'" >/dev/null
sql "delete from creadores where email like '%@correo-n8n-prueba.org'" >/dev/null

echo "== n8n: OK"
