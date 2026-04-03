#!/usr/bin/env bash
set -euo pipefail

# Rebuild a disposable PostgreSQL container seeded from the bundled Northwind SQL file.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NORTHWIND_SQL="${ROOT_DIR}/fixture/pg-northwind/northwind.sql"

CONTAINER_NAME="${CONTAINER_NAME:-basedeck-northwind-postgres}"
POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:16}"
POSTGRES_PORT="${POSTGRES_PORT:-5433}"
POSTGRES_USER="${POSTGRES_USER:-northwind}"
POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-northwind}"
POSTGRES_DB="${POSTGRES_DB:-northwind}"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is required" >&2
  exit 1
fi

if [[ ! -f "$NORTHWIND_SQL" ]]; then
  echo "missing SQL asset: $NORTHWIND_SQL" >&2
  exit 1
fi

existing_container_id="$(docker ps -aq --filter "name=^/${CONTAINER_NAME}$")"
if [[ -n "$existing_container_id" ]]; then
  docker rm -f "$CONTAINER_NAME" >/dev/null
fi

echo "Starting ${CONTAINER_NAME} on 127.0.0.1:${POSTGRES_PORT}..."
docker run -d \
  --name "$CONTAINER_NAME" \
  -e POSTGRES_USER="$POSTGRES_USER" \
  -e POSTGRES_PASSWORD="$POSTGRES_PASSWORD" \
  -e POSTGRES_DB="$POSTGRES_DB" \
  -p "127.0.0.1:${POSTGRES_PORT}:5432" \
  -v "$NORTHWIND_SQL:/docker-entrypoint-initdb.d/01-northwind.sql:ro" \
  "$POSTGRES_IMAGE" >/dev/null

echo "Waiting for Northwind import to finish..."
for _attempt in $(seq 1 60); do
  customer_count="$(
    docker exec \
      -e PGPASSWORD="$POSTGRES_PASSWORD" \
      "$CONTAINER_NAME" \
      psql -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atqc "SELECT COUNT(*) FROM public.customers;" 2>/dev/null || true
  )"

  if [[ "$customer_count" =~ ^[0-9]+$ ]] && [[ "$customer_count" -gt 0 ]]; then
    echo
    echo "Northwind is ready."
    echo "Connection string: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:${POSTGRES_PORT}/${POSTGRES_DB}"
    echo "Stop and delete it with: docker rm -f ${CONTAINER_NAME}"
    exit 0
  fi

  sleep 2
done

echo "Timed out waiting for PostgreSQL to finish initialization." >&2
docker logs "$CONTAINER_NAME" >&2
exit 1
