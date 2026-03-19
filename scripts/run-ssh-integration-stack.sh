#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${ROOT_DIR}/scripts/ssh-integration.compose.yml"
PROJECT_NAME="${PROJECT_NAME:-basedeck-ssh-integration}"

compose() {
  docker compose -p "${PROJECT_NAME}" -f "${COMPOSE_FILE}" "$@"
}

case "${1:-}" in
  up)
    compose down -v --remove-orphans >/dev/null 2>&1 || true
    compose up -d --build --wait
    ;;
  down)
    compose down -v --remove-orphans
    ;;
  logs)
    compose logs --tail 200
    ;;
  ps)
    compose ps
    ;;
  *)
    echo "usage: $0 {up|down|logs|ps}" >&2
    exit 1
    ;;
esac
