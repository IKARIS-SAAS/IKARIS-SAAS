#!/usr/bin/env bash
# Ejecuta las migraciones y las pruebas de aislamiento en un Postgres local desechable.
# Uso: PGHOST=/tmp PGPORT=54329 PGUSER=postgres bash scripts/test-db.sh
set -euo pipefail
DB="${TEST_DB:-ikaris_test}"
cd "$(dirname "$0")/.."
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -v ON_ERROR_STOP=1 -q -d "$DB" -f supabase/tests/00_stub_supabase.sql
for f in supabase/migrations/*.sql; do
  echo "Aplicando $f"
  psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$f"
done
for t in supabase/tests/10_aislamiento_multiempresa.sql supabase/tests/20_formularios.sql supabase/tests/30_correcciones_y_bloque3.sql supabase/tests/40_contrasenas_visibles.sql supabase/tests/50_taller.sql; do
  psql -v ON_ERROR_STOP=1 -q -d "$DB" -f "$t" 2>&1 | grep -E 'OK  ·|FALLÓ|pasaron|ERROR' | sed 's/^psql:[^ ]* //'
done
