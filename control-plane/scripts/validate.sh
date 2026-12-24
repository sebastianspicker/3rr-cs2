#!/usr/bin/env bash
# Runs deterministic control-plane checks and keeps Docker validation opt-in.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
REPOSITORY_ROOT="$(cd -- "${ROOT}/.." && pwd)"

# shellcheck source=lib/common.sh
source "${SCRIPT_DIR}/lib/common.sh"

require_docker=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --require-docker)
      require_docker=1
      shift
      ;;
    -h | --help)
      cat <<EOF
Usage: ${0##*/} [--require-docker]

Validates shell formatting/lint and config files.

Flags:
  --require-docker   Also run docker build/compose validation (fails if Docker isn't available)
EOF
      exit 0
      ;;
    *)
      die "unknown argument: $1"
      ;;
  esac
done

log "validate: shell scripts"
require_cmd shellcheck
require_cmd shfmt

run shfmt -d -i 2 -bn -ci "${ROOT}/scripts"

sh_files=()
while IFS= read -r file; do
  sh_files+=("$file")
done < <(find "${ROOT}/scripts" -type f -name '*.sh' -print)

if [[ ${#sh_files[@]} -gt 0 ]]; then
  run shellcheck -x -P "${ROOT}/scripts" "${sh_files[@]}"
fi

log "validate: json"
require_cmd jq
run jq . "${ROOT}/src/features/game-catalog/maps.json" >/dev/null
run jq . "${ROOT}/package.json" >/dev/null
run jq . "${ROOT}/package-lock.json" >/dev/null

log "validate: yaml"
require_cmd ruby
run ruby -ryaml -e "YAML.safe_load(File.read('${REPOSITORY_ROOT}/deploy/compose/control-plane.compose.yaml'), aliases: false, filename: '${REPOSITORY_ROOT}/deploy/compose/control-plane.compose.yaml')" >/dev/null

if [[ $require_docker -eq 1 ]]; then
  log "validate: docker"
  docker_ok || die "$(docker_unavailable_message)"

  run docker build -t 3rr-control-plane:local "${ROOT}"

  # Syntax validation only: no services start and no operator credential is needed.
  compose=(docker compose)
  if ! docker compose version >/dev/null 2>&1; then
    have docker-compose || die "docker compose not available (need 'docker compose' plugin or 'docker-compose' binary)"
    compose=(docker-compose)
  fi
  REDIS_PASSWORD=3rr-validation SESSION_SECRET=3rr-validation RCON_SECRET_KEY=3rr-validation \
    run "${compose[@]}" -f "${REPOSITORY_ROOT}/deploy/compose/control-plane.compose.yaml" config -q
  CS2_IMAGE=3rr-validation RCON_PASSWORD=3rr-validation CS2_RCON_BIND_ADDRESS=10.0.0.2 \
    run "${compose[@]}" -f "${REPOSITORY_ROOT}/deploy/compose/server-runtime.compose.yaml" config -q

else
  if docker_ok; then
    log "validate: docker (skipped; pass --require-docker to enforce)"
  else
    log "validate: docker (skipped; $(docker_unavailable_message))"
  fi
fi

log "validate: ok"
