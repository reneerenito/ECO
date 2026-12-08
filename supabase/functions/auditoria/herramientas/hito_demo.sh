#!/usr/bin/env bash
# HITO DEMO (tasks.md): recorrido de la auditoria en modo simulado, de punta a punta.
# Requisitos (ver docs/auditoria/como-correr-y-probar.md §2):
#   * supabase start (sin servicios opcionales) y `supabase db reset` hecho
#   * `supabase functions serve --no-verify-jwt --env-file supabase/functions/.env` corriendo
#   * deno 2 y python3
# Uso, desde la raiz del repo:  bash supabase/functions/auditoria/herramientas/hito_demo.sh
set -euo pipefail
command -v deno >/dev/null || { echo "Falta deno 2 en el PATH (por ejemplo: export PATH=\$HOME/.deno/bin:\$PATH)"; exit 1; }

eval "$(supabase status -o env 2>/dev/null | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
export SUPABASE_DB_URL="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
ENV_FUNCIONES="supabase/functions/.env"
LLAVE="$(grep -E '^INGESTA_SECRET=' "$ENV_FUNCIONES" | cut -d= -f2-)"
PERIODO="${ECO_DEMO_PERIODO:-2026-11}"
CORREO="demo-$(date +%s)@ejemplo.invalid"
CLAVE="Clave-demo-$RANDOM$RANDOM"
AUD="supabase/functions/auditoria"
json() { python3 -c "import sys,json; d=json.load(sys.stdin); print($1)"; }

echo "== 0. titular de prueba con sesion (usuario de Auth local + 3 obras sinteticas)"
USER_ID=$(curl -s -X POST "$API_URL/auth/v1/admin/users" -H "apikey: $SERVICE_ROLE_KEY" \
  -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H "content-type: application/json" \
  -d "{\"email\":\"$CORREO\",\"password\":\"$CLAVE\",\"email_confirm\":true}" | json "d['id']")
CREADOR_ID=$(deno run --allow-env --allow-net --allow-read "$AUD/herramientas/datos_sinteticos.ts" \
  --titulares 1 --obras 3 --semilla 7 --usuarios "$USER_ID" | json "d[0]['creadorId']")
echo "   creador: $CREADOR_ID"

echo "== 1. demo.ts: siembra simulada, corrida simulada y avanzar hasta terminada"
SUPABASE_URL="$API_URL" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" ECO_DEMO_CREADOR_ID="$CREADOR_ID" \
  ECO_DEMO_PERIODO="$PERIODO" ECO_DEMO_SEMILLA=7 \
  deno run --env-file="$ENV_FUNCIONES" --allow-env --allow-net --allow-read "$AUD/herramientas/demo.ts"

B="$API_URL/functions/v1/informe/v1/$CREADOR_ID"
echo "== 2. informe simulado con la llave (rotulo SIMULACION, niveles, limites, paginacion)"
curl -s -H "x-eco-ingesta-key: $LLAVE" "$B?modo=simulado&mes=$PERIODO&limite=2" | python3 -c "
import sys, json
d = json.load(sys.stdin)
for k in ['modo', 'rotulo', 'periodo', 'estado_corrida', 'obras_auditadas', 'detecciones']:
    print('  ', k, '=', d[k])
print('   niveles =', [r['nivel'] for r in d['resultados']], '| siguiente_cursor =', bool(d['pagina']['siguiente_cursor']))
print('   limites =', len(d['limites']), '| resumen =', d['resumen'][:90], '...')
assert d['rotulo'] == 'SIMULACION' and len(d['limites']) == 7"

TOKEN=$(curl -s -X POST "$API_URL/auth/v1/token?grant_type=password" -H "apikey: $ANON_KEY" \
  -H "content-type: application/json" -d "{\"email\":\"$CORREO\",\"password\":\"$CLAVE\"}" | json "d['access_token']")
echo "== 3. el mismo informe con el JWT del titular debe dar 403"
CODIGO=$(curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer $TOKEN" "$B?modo=simulado&mes=$PERIODO")
echo "   HTTP $CODIGO"; [ "$CODIGO" = "403" ]

echo "== 4. el informe real del titular debe dar 404 informe_no_disponible"
RESPUESTA=$(curl -s -w " HTTP %{http_code}" -H "Authorization: Bearer $TOKEN" "$B")
echo "   $RESPUESTA"; [[ "$RESPUESTA" == *informe_no_disponible*HTTP\ 404 ]]

echo "== HITO DEMO: OK"
