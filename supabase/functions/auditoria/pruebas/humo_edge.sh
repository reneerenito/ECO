#!/usr/bin/env bash
# T16 · Prueba de humo en Edge Runtime (R21.3b): siembra y retiro de un canario en una obra sintetica,
# llamando a la funcion `auditoria` servida por `supabase functions serve`, con el embedding REAL de
# gte-small (`_shared/embeddings.ts`). Verifica que el embedding del fragmento tiene 384 dimensiones y no es
# nulo tras sembrar y tras retirar, y que el contenido queda restaurado byte a byte.
# Requisitos: `supabase start`, `supabase functions serve --no-verify-jwt --env-file supabase/functions/.env`,
# psql. Uso, desde la raiz del repo:  bash supabase/functions/auditoria/pruebas/humo_edge.sh
set -euo pipefail
DB="${SUPABASE_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
BASE="${ECO_BASE_URL:-http://127.0.0.1:54321/functions/v1}"
LLAVE="$(grep -E '^INGESTA_SECRET=' supabase/functions/.env | cut -d= -f2-)"
sql() { psql "$DB" -tAc "$1"; }
falla() { echo "FALLA: $1"; exit 1; }
post() { curl -s -m 120 -X POST "$BASE/auditoria$1" -H "x-eco-ingesta-key: $LLAVE" -H "content-type: application/json" -d "$2"; }

# titular sintetico con consentimiento y una obra de texto lista con 3 fragmentos (sin embedding)
CREADOR=$(sql "insert into creadores (nombre) values ('humo edge $(date +%s)') returning id" | head -1)
limpiar() { sql "delete from creadores where id = '$CREADOR'" >/dev/null; }
trap limpiar EXIT
sql "insert into auditoria_preferencias (creador_id, auditoria_activa) values ('$CREADOR', true)" >/dev/null
OBRA=$(sql "insert into obras (creador_id, titulo, tipo, hash_sha256, regla, estado, num_fragmentos)
            values ('$CREADOR', 'Obra de humo', 'texto', md5(random()::text) || md5(random()::text), 'libre', 'lista', 3)
            returning id" | head -1)
for i in 1 2 3; do
  sql "insert into fragmentos (obra_id, orden, contenido) values ('$OBRA', $i, 'Párrafo $i de la obra de humo: el ahorro empieza con un presupuesto mensual.')" >/dev/null
done
FRAG=$(sql "select id from fragmentos where obra_id = '$OBRA' and orden = 2")
ORIGINAL_HASH=$(sql "select md5(contenido) from fragmentos where id = $FRAG")
echo "obra $OBRA, fragmento mediano $FRAG"

echo "== sembrar (modo real, SembradorFragmentos con gte-small)"
for _ in $(seq 1 20); do
  R=$(post /canarios/sembrar '{"modo":"real"}')
  echo "   $R"
  [ "$(sql "select count(*) from auditoria_canarios where obra_id = '$OBRA' and sembrado and retirado_en is null")" = "1" ] && break
done
[ "$(sql "select siembra from auditoria_canarios where obra_id = '$OBRA' and retirado_en is null")" = "servido" ] || falla "no se sembro"
SEMBRADO=$(sql "select fragmento_id from auditoria_canarios where obra_id = '$OBRA' and retirado_en is null")
DIM=$(sql "select coalesce(vector_dims(embedding)::text, 'null') from fragmentos where id = $SEMBRADO")
[ "$DIM" = "384" ] || falla "tras sembrar el embedding es $DIM"
sql "select contenido like '%' || (select texto_canario from auditoria_canarios where obra_id = '$OBRA' and retirado_en is null) from fragmentos where id = $SEMBRADO" | grep -q t \
  || falla "el fragmento no termina con el canario"
[ "$(sql "select count(*) from obras where id = '$OBRA' and canario is not null")" = "1" ] || falla "obras.canario vacio"
echo "   OK: canario en el fragmento $SEMBRADO, embedding de $DIM dimensiones"

echo "== retirar"
R=$(post /canarios/retirar "{\"obra_id\":\"$OBRA\"}")
echo "   $R"
echo "$R" | grep -q '"estado":"retirado"' || falla "el retiro no respondio retirado"
DIM=$(sql "select coalesce(vector_dims(embedding)::text, 'null') from fragmentos where id = $SEMBRADO")
[ "$DIM" = "384" ] || falla "tras retirar el embedding es $DIM"
[ "$(sql "select md5(contenido) from fragmentos where id = $FRAG")" = "$ORIGINAL_HASH" ] || falla "el contenido no quedo restaurado"
[ "$(sql "select count(*) from obras where id = '$OBRA' and canario is null and canario_insertado_en is null")" = "1" ] || falla "obras.canario no se limpio"
echo "   OK: contenido restaurado, embedding de $DIM dimensiones, obras.canario en null"
echo "== humo en Edge Runtime: OK"
