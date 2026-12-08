#!/usr/bin/env bash
# Falla si el codigo, las migraciones o los workflows del modulo de auditoria contienen ids, correos, nombres o
# llaves del seed de desarrollo (supabase/seed.sql). Lo usa CI (T31; R1 multi-titular). Uso, desde la raiz:
#   bash supabase/functions/auditoria/herramientas/revisar_datos_fijos.sh
set -euo pipefail
SEED="supabase/seed.sql"
[ -f "$SEED" ] || { echo "no existe $SEED"; exit 1; }

# valores fijos que aparecen en el seed: UUID, correos, llave de prueba en claro y nombres de creadores
PATRONES="$(mktemp)"; trap 'rm -f "$PATRONES"' EXIT
grep -oE "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}" "$SEED" | sort -u >> "$PATRONES"
grep -oE "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}" "$SEED" | sort -u >> "$PATRONES"
grep -oE "eco_test_[A-Za-z0-9_]+" "$SEED" | sort -u >> "$PATRONES"
grep -oE "'(Ana|Beto) [A-ZÁÉÍÓÚ][a-záéíóúñ]+'" "$SEED" | tr -d "'" | sort -u >> "$PATRONES"
[ -s "$PATRONES" ] || { echo "no se extrajo ningun valor del seed"; exit 1; }

ARCHIVOS=()
while IFS= read -r f; do ARCHIVOS+=("$f"); done < <(
  find supabase/functions/auditoria supabase/functions/informe n8n/auditoria -type f \
       \( -name '*.ts' -o -name '*.sql' -o -name '*.json' -o -name '*.sh' -o -name '*.py' -o -name '*.env' \) \
       ! -name 'deno.lock' ! -name 'referencias.json' ! -name 'revisar_datos_fijos.sh'
  ls supabase/migrations/*_auditoria_*.sql
)
if grep -nF -f "$PATRONES" "${ARCHIVOS[@]}"; then
  echo "FALLA: hay datos fijos del seed en el modulo (arriba). Usa datos sinteticos con ids aleatorios."
  exit 1
fi
echo "OK: $(wc -l < "$PATRONES") valores del seed revisados en ${#ARCHIVOS[@]} archivos, sin coincidencias."
