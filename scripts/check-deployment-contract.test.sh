#!/usr/bin/env bash
# Exercises image-reference validation and the Compose checks without contacting a registry.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
CHECKER="${SCRIPT_DIR}/check-deployment-contract.sh"
DIGEST="0000000000000000000000000000000000000000000000000000000000000000"

fail() {
  printf 'Deployment contract test failed: %s\n' "$*" >&2
  exit 1
}

expect_valid() {
  local image output
  image="$1"
  if ! output="$("${CHECKER}" --image "${image}" 2>&1)"; then
    fail "expected valid image ${image}; output: ${output}"
  fi
}

expect_invalid() {
  local image
  image="$1"
  if "${CHECKER}" --image "${image}" >/dev/null 2>&1; then
    fail "expected invalid image to be rejected: ${image}"
  fi
}

expect_valid "registry.example/cs2@sha256:${DIGEST}"
expect_valid "ghcr.io/example/cs2-server:stable@sha256:${DIGEST}"
expect_invalid "!!!@sha256:${DIGEST}"
expect_invalid "registry.example//cs2@sha256:${DIGEST}"
expect_invalid $'cs2\njunk@sha256:'"${DIGEST}"
expect_invalid ""
expect_invalid "cm2network/cs2"
expect_invalid "cm2network/cs2:latest"
expect_invalid "cs2@sha256:abc"
expect_invalid "cs2@sha256:${DIGEST%0}"
expect_invalid "cs2@sha256:${DIGEST}0"
expect_invalid "cs2@sha512:${DIGEST}"
expect_invalid "cs2@sha256:${DIGEST//0/A}"

# expect_unsafe RULE FILE SED_EXPRESSION: the changed copy must fail with this rule.
WORK="$(mktemp -d "${TMPDIR:-/tmp}/3rr-contract.XXXXXX")"
trap 'rm -rf -- "${WORK}"' EXIT
copies=0
expect_unsafe() {
  local rule file expression copy output
  rule="$1"
  file="$2"
  expression="$3"
  copies=$((copies + 1))
  copy="${WORK}/${copies}"
  mkdir -p "${copy}/deploy/compose" "${copy}/docs/reference" "${copy}/server-bootstrap/env"
  cp "${ROOT}"/deploy/compose/*.compose.yaml "${copy}/deploy/compose/"
  cp "${ROOT}/docs/reference/env.md" "${copy}/docs/reference/"
  cp "${ROOT}/server-bootstrap/env/server.env.example" "${copy}/server-bootstrap/env/"
  sed "${expression}" "${ROOT}/${file}" >"${copy}/${file}"
  if cmp -s "${ROOT}/${file}" "${copy}/${file}"; then
    fail "the change for \"${rule}\" does nothing"
  fi
  if output="$(ruby "${SCRIPT_DIR}/check-compose-files.rb" "${copy}" 2>&1)"; then
    fail "accepted a file that breaks \"${rule}\""
  fi
  [[ "${output}" == *"${rule}"* ]] || fail "expected \"${rule}\", got: ${output}"
}

PANEL=deploy/compose/control-plane.compose.yaml
SERVER=deploy/compose/server-runtime.compose.yaml
ruby "${SCRIPT_DIR}/check-compose-files.rb" "${ROOT}" >/dev/null || fail "the shipped files must pass"
expect_unsafe "TRUST_PROXY is false" "${PANEL}" 's/^\( *\)TRUST_PROXY: .*/\1# &\
\1TRUST_PROXY: "true"/'
expect_unsafe "on loopback by default" "${PANEL}" 's/^\( *\)- .*:3000:3000"$/\1# &\
\1- "3000:3000"/'
expect_unsafe "Redis publishes no port" "${PANEL}" 's/^  redis:$/&\
    ports: ["6379:6379"]/'
expect_unsafe "writes its data to disk" "${PANEL}" 's/^ *"--appendonly",$/# &/'
expect_unsafe "Redis requires a password" "${PANEL}" 's/^ *"--requirepass",$/# &/'
expect_unsafe "SESSION_SECRET is required" "${PANEL}" 's/{SESSION_SECRET:?[^}]*}/{SESSION_SECRET:-}/'
expect_unsafe "setting DEFAULT_PASSWORD is passed" "${PANEL}" '/^ *DEFAULT_PASSWORD:$/d'
expect_unsafe "CS2 image has no default" "${SERVER}" 's/^\( *\)image: .*/\1# &\
\1image: cm2network\/cs2:latest/'
expect_unsafe "RCON only on a chosen address" "${SERVER}" 's/{CS2_RCON_BIND_ADDRESS:?[^}]*}/{CS2_RCON_BIND_ADDRESS:-0.0.0.0}/'
expect_unsafe "names the required CS2_IMAGE" server-bootstrap/env/server.env.example '/^CS2_IMAGE=/d'

printf 'Deployment contract tests passed.\n'
