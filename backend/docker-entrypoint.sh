#!/bin/sh
# Container entrypoint: migrate the schema, optionally seed demo data, then serve.
set -eu

python -c "from migrate import migrate_schema; migrate_schema()"

if [ "${SEED_DEMO:-0}" = "1" ]; then
  echo "Seeding demo data (SEED_DEMO=1)"
  python -c "
from database import SessionLocal
from main import seed_database
from seed_users import seed_users
seed_database()
seed_users(SessionLocal())
"
fi

exec uvicorn main:app \
  --host "${HOST:-0.0.0.0}" \
  --port "${PORT:-8000}" \
  --proxy-headers \
  --forwarded-allow-ips "${FORWARDED_ALLOW_IPS:-127.0.0.1}"
