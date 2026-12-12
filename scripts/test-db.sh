#!/usr/bin/env bash
# מרים מסד נתונים Postgres זמני ומקומי לבדיקות בלבד (לא נוגע ב-Supabase האמיתי).
# שימוש: bash scripts/test-db.sh && DATABASE_URL=postgresql://postgres@localhost:54329/matara_test npm test
set -e
D=/var/tmp/matara-pg
BIN=$(ls -d /usr/lib/postgresql/*/bin | tail -1)
if ! pg_isready -h /tmp -p 54329 >/dev/null 2>&1; then
  rm -rf "$D" && mkdir -p "$D" && chown postgres "$D"
  su postgres -c "$BIN/initdb -D $D -A trust -U postgres >/dev/null && $BIN/pg_ctl -D $D -o '-p 54329 -k /tmp' -l $D/log.txt start >/dev/null"
  sleep 2
  psql -h /tmp -p 54329 -U postgres -c "create database matara_test" >/dev/null
fi
DATABASE_URL="postgresql://postgres@localhost:54329/matara_test" npx prisma db push --skip-generate >/dev/null
echo "test DB ready: postgresql://postgres@localhost:54329/matara_test"
