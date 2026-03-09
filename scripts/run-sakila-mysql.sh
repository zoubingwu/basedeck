#!/usr/bin/env bash
set -euo pipefail

# Rebuild a disposable MySQL container seeded from the bundled Sakila SQL files.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCHEMA_SQL="${ROOT_DIR}/fixture/mysql-sakila-db/sakila-schema.sql"
DATA_SQL="${ROOT_DIR}/fixture/mysql-sakila-db/sakila-data.sql"

CONTAINER_NAME="${CONTAINER_NAME:-basedeck-sakila-mysql}"
MYSQL_IMAGE="${MYSQL_IMAGE:-mysql:8.0}"
MYSQL_PORT="${MYSQL_PORT:-3307}"
MYSQL_ROOT_PASSWORD="${MYSQL_ROOT_PASSWORD:-sakila}"
MYSQL_DATABASE="sakila"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is required" >&2
  exit 1
fi

for sql_file in "$SCHEMA_SQL" "$DATA_SQL"; do
  if [[ ! -f "$sql_file" ]]; then
    echo "missing SQL asset: $sql_file" >&2
    exit 1
  fi
done

existing_container_id="$(docker ps -aq --filter "name=^/${CONTAINER_NAME}$")"
if [[ -n "$existing_container_id" ]]; then
  docker rm -f "$CONTAINER_NAME" >/dev/null
fi

echo "Starting ${CONTAINER_NAME} on 127.0.0.1:${MYSQL_PORT}..."
docker run -d \
  --name "$CONTAINER_NAME" \
  -e MYSQL_ROOT_PASSWORD="$MYSQL_ROOT_PASSWORD" \
  -e MYSQL_ROOT_HOST="%" \
  -p "127.0.0.1:${MYSQL_PORT}:3306" \
  -v "$SCHEMA_SQL:/docker-entrypoint-initdb.d/01-sakila-schema.sql:ro" \
  -v "$DATA_SQL:/docker-entrypoint-initdb.d/02-sakila-data.sql:ro" \
  "$MYSQL_IMAGE" >/dev/null

echo "Waiting for Sakila import to finish..."
for _attempt in $(seq 1 60); do
  actor_count="$(
    docker exec \
      -e MYSQL_PWD="$MYSQL_ROOT_PASSWORD" \
      "$CONTAINER_NAME" \
      mysql -uroot -Nse "SELECT COUNT(*) FROM sakila.actor;" 2>/dev/null || true
  )"

  if [[ "$actor_count" == "200" ]]; then
    echo
    echo "Sakila is ready."
    echo "Connection string: mysql://root:${MYSQL_ROOT_PASSWORD}@127.0.0.1:${MYSQL_PORT}/${MYSQL_DATABASE}"
    echo "Stop and delete it with: docker rm -f ${CONTAINER_NAME}"
    exit 0
  fi

  sleep 2
done

echo "Timed out waiting for MySQL to finish initialization." >&2
docker logs "$CONTAINER_NAME" >&2
exit 1
