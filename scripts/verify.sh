#!/usr/bin/env bash
# Runs the cross-module release verification gate from a reproducible repository root.
set -euo pipefail

if ((BASH_VERSINFO[0] < 4)); then
  printf 'verify.sh requires Bash 4 or newer (found %s); on macOS install it with Homebrew.\n' "${BASH_VERSION}" >&2
  exit 1
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"

log() {
  printf '\n==> %s\n' "$*"
}

run() {
  printf '+'
  for arg in "$@"; do
    printf ' %q' "$arg"
  done
  printf '\n'
  "$@"
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    printf 'Missing required command: %s\n' "$1" >&2
    exit 1
  fi
}

have() {
  command -v "$1" >/dev/null 2>&1
}

# The test suites are kept out of the public repository; run them whenever a checkout has
# them. What was left out is listed again at the end, so a run without them is no surprise.
private_tests_present() {
  [[ -d "${ROOT}/$1" ]] && return 0
  skip "private tests not present in $1"
  return 1
}

skip() {
  printf 'Skipped: %s\n' "$*" | tee -a "${tmpdir}/skipped"
}

ALL_SECTIONS=(shared control-plane docker host-updater bootstrap)

usage() {
  cat <<EOF
Usage: ${0##*/} [--only <section>[,<section>...]] [--quick] [--fresh] [-h|--help]

Runs the cross-module release verification gate. With no arguments, runs
every section below and reinstalls the npm packages; that is the release gate.
Several sections run side by side, and docker follows them.

Sections: ${ALL_SECTIONS[*]}

Flags:
  --only <section>[,<section>...]  Run only the given sections
  --quick                          Run every section except 'docker'
                                    (not a substitute for a full release gate run)
  --fresh                          Reinstall the npm packages even if they match
                                    the lockfile
  -h, --help                       Show this help and exit
EOF
}

only_arg=""
quick=0
fresh=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --only)
      if [[ $# -lt 2 ]]; then
        printf 'Missing value for --only\n' >&2
        exit 2
      fi
      only_arg="$2"
      shift 2
      ;;
    --only=*)
      only_arg="${1#--only=}"
      shift
      ;;
    --quick)
      quick=1
      shift
      ;;
    --fresh)
      fresh=1
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      printf 'Unknown argument: %s\n' "$1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ -n "${only_arg}" && "${quick}" -eq 1 ]]; then
  printf -- '--only and --quick cannot be combined\n' >&2
  exit 2
fi

SELECTED_SECTIONS=()

if [[ -n "${only_arg}" ]]; then
  IFS=',' read -r -a requested_sections <<<"${only_arg}"
  declare -A requested=()
  for requested_section in "${requested_sections[@]}"; do
    known=0
    for candidate_section in "${ALL_SECTIONS[@]}"; do
      if [[ "${requested_section}" == "${candidate_section}" ]]; then
        known=1
        break
      fi
    done
    if [[ "${known}" -eq 0 ]]; then
      printf 'Unknown section: %s\n' "${requested_section}" >&2
      printf 'Valid sections: %s\n' "${ALL_SECTIONS[*]}" >&2
      exit 2
    fi
    requested["${requested_section}"]=1
  done
  for candidate_section in "${ALL_SECTIONS[@]}"; do
    if [[ -n "${requested[${candidate_section}]:-}" ]]; then
      SELECTED_SECTIONS+=("${candidate_section}")
    fi
  done
elif [[ "${quick}" -eq 1 ]]; then
  for candidate_section in "${ALL_SECTIONS[@]}"; do
    if [[ "${candidate_section}" != "docker" ]]; then
      SELECTED_SECTIONS+=("${candidate_section}")
    fi
  done
else
  SELECTED_SECTIONS=("${ALL_SECTIONS[@]}")
  fresh=1
fi

section_selected() {
  local target="$1" candidate
  for candidate in "${SELECTED_SECTIONS[@]}"; do
    if [[ "${candidate}" == "${target}" ]]; then
      return 0
    fi
  done
  return 1
}

PANEL_PROBE_CID=""
PANEL_PROBE_REDIS_CID=""
PANEL_PROBE_NETWORK=""
declare -A SECTION_PIDS=()

cleanup() {
  local section
  for section in "${!SECTION_PIDS[@]}"; do
    # Each section has a process group of its own, see run_side_by_side.
    kill -TERM -- "-${SECTION_PIDS[${section}]}" 2>/dev/null || true
  done
  SECTION_PIDS=()
  # Ensure temporary probes and containers do not survive an interrupted verification run.
  if [[ -n "${PANEL_PROBE_CID}" ]]; then
    docker rm -f -v "${PANEL_PROBE_CID}" >/dev/null 2>&1 || true
    PANEL_PROBE_CID=""
  fi
  if [[ -n "${PANEL_PROBE_REDIS_CID}" ]]; then
    docker rm -f -v "${PANEL_PROBE_REDIS_CID}" >/dev/null 2>&1 || true
    PANEL_PROBE_REDIS_CID=""
  fi
  if [[ -n "${PANEL_PROBE_NETWORK}" ]]; then
    docker network rm "${PANEL_PROBE_NETWORK}" >/dev/null 2>&1 || true
    PANEL_PROBE_NETWORK=""
  fi
  if [[ -n "${tmpdir:-}" ]]; then
    rm -rf "${tmpdir}"
  fi
}

random_hex() {
  od -An -N32 -tx1 /dev/urandom | tr -d ' \n'
}

panel_surface_probe() {
  local port_line port ok _attempt session_secret rcon_secret redis_password redis_image page asset
  session_secret="verify-$(random_hex)"
  rcon_secret="$(random_hex)"
  redis_password="$(random_hex)"
  redis_image="$(awk '$1 == "image:" {print $2; exit}' "${ROOT}/deploy/compose/control-plane.compose.yaml")"

  # This probe verifies the built container starts in production mode (the image's
  # NODE_ENV) the way Compose runs it: Redis sessions, a read-only root, no
  # capabilities and the DB in a data volume. The host port is allocated dynamically to avoid conflicts
  # with a local control-plane instance or another verification run.
  PANEL_PROBE_NETWORK="3rr-verify-$(random_hex | cut -c1-12)"
  docker network create "${PANEL_PROBE_NETWORK}" >/dev/null
  PANEL_PROBE_REDIS_CID="$(docker run -d --network "${PANEL_PROBE_NETWORK}" \
    --network-alias redis \
    -e REDISCLI_AUTH="${redis_password}" \
    "${redis_image}" redis-server --requirepass "${redis_password}")"
  ok=0
  for _attempt in 1 2 3 4 5 6 7 8 9 10; do
    if docker exec "${PANEL_PROBE_REDIS_CID}" redis-cli ping 2>/dev/null | grep -q PONG; then
      ok=1
      break
    fi
    sleep 1
  done
  if [[ "${ok}" != "1" ]]; then
    docker logs "${PANEL_PROBE_REDIS_CID}" >&2 || true
    exit 1
  fi

  PANEL_PROBE_CID="$(docker run -d --network "${PANEL_PROBE_NETWORK}" \
    -p 127.0.0.1::3000 \
    --read-only \
    --cap-drop ALL \
    --security-opt no-new-privileges:true \
    --init \
    --tmpfs /tmp:noexec,nosuid,size=64m \
    -v /home/container/data \
    -e DB_PATH=/home/container/data/3rr.db \
    -e SESSION_SECRET="${session_secret}" \
    -e RCON_SECRET_KEY="${rcon_secret}" \
    -e REDIS_URL="redis://:${redis_password}@redis:6379" \
    -e TRUST_PROXY=false \
    3rr-control-plane:local)"

  if ! port_line="$(docker port "${PANEL_PROBE_CID}" 3000/tcp)"; then
    exit 1
  fi
  port="${port_line##*:}"
  ok=0

  for _attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    if curl --fail --silent --show-error "http://127.0.0.1:${port}/api/health" >/dev/null; then
      ok=1
      break
    fi
    sleep 1
  done

  if [[ "${ok}" != "1" ]]; then
    docker logs "${PANEL_PROBE_CID}" >&2 || true
    exit 1
  fi

  # The health answer does not need the views, styles and scripts; the sign-in page does.
  page="$(curl --fail --silent --show-error "http://127.0.0.1:${port}/")"
  for asset in css js; do
    asset="$(grep -oE "/${asset}/[A-Za-z0-9._-]+\\.${asset}" <<<"${page}" | head -n 1 || true)"
    if [[ -z "${asset}" ]] || ! curl --fail --silent --show-error "http://127.0.0.1:${port}${asset}" >/dev/null; then
      printf 'The sign-in page or one of its files is missing in the image\n' >&2
      exit 1
    fi
  done

  docker rm -f -v "${PANEL_PROBE_CID}" "${PANEL_PROBE_REDIS_CID}" >/dev/null
  PANEL_PROBE_CID=""
  PANEL_PROBE_REDIS_CID=""
  docker network rm "${PANEL_PROBE_NETWORK}" >/dev/null
  PANEL_PROBE_NETWORK=""
}

# Checks that every tracked file's index mode and working-tree executable bit
# match scripts/executable-files.txt, in both directions. This catches both a
# stray chmod (executable bit set but unlisted) and a missing chmod (listed
# but not executable). Editor and system leftovers are refused as well.
check_tracked_files() {
  local list_file="${ROOT}/scripts/executable-files.txt"

  if ! have git || ! git -C "${ROOT}" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    skip "file checks (git is unavailable or this is not a git work tree)"
    return 0
  fi

  local junk
  junk="$(git -C "${ROOT}" ls-files | grep -E '(^|/)\.DS_Store$|\.(tmp|swp|swo)$' || true)"
  if [[ -n "${junk}" ]]; then
    printf 'Tracked files that do not belong in the repository:\n%s\n' "${junk}" >&2
    exit 1
  fi

  local -A listed=()
  local listed_entry
  while IFS= read -r listed_entry; do
    [[ -z "${listed_entry}" ]] && continue
    listed["${listed_entry}"]=1
  done <"${list_file}"

  local -A index_executable=()
  local index_prefix index_mode index_path
  while IFS=$'\t' read -r index_prefix index_path; do
    index_mode="${index_prefix%% *}"
    if [[ "${index_mode}" == "100755" ]]; then
      index_executable["${index_path}"]=1
    fi
  done < <(git -C "${ROOT}" ls-files -s)

  local violations=()
  local mode_check_file
  for mode_check_file in "${!listed[@]}"; do
    if [[ -z "${index_executable[${mode_check_file}]:-}" ]]; then
      violations+=("${mode_check_file}: listed in scripts/executable-files.txt but tracked mode is not 100755")
    fi
  done
  for mode_check_file in "${!index_executable[@]}"; do
    if [[ -z "${listed[${mode_check_file}]:-}" ]]; then
      violations+=("${mode_check_file}: tracked mode is 100755 but not listed in scripts/executable-files.txt")
    fi
  done

  local diff_line diff_rest diff_old_mode diff_new_mode diff_path
  while IFS= read -r diff_line; do
    [[ "${diff_line}" == *" mode change "* ]] || continue
    diff_rest="${diff_line#* mode change }"
    diff_old_mode="${diff_rest%% =>*}"
    diff_rest="${diff_rest#*=> }"
    diff_new_mode="${diff_rest%% *}"
    diff_path="${diff_rest#* }"
    violations+=("${diff_path}: working-tree executable bit (${diff_old_mode} => ${diff_new_mode}) does not match the index")
  done < <(git -C "${ROOT}" diff --summary)

  if [[ ${#violations[@]} -gt 0 ]]; then
    printf 'Executable file-mode guard failed:\n' >&2
    printf ' - %s\n' "${violations[@]}" >&2
    exit 1
  fi
}

# The Dockerfile names the Node version that ships. CI and the fallback below read it from
# there; the major version is written down twice more.
node_image() {
  awk '$1 == "FROM" {print $2}' "${ROOT}/control-plane/Dockerfile" | sort -u
}

check_node_pins() {
  local image major
  image="$(node_image)"
  if [[ ! "${image}" =~ ^node:([0-9]+)\.[0-9.]+-[a-z-]+@sha256:[0-9a-f]{64}$ ]]; then
    printf 'The Dockerfile stages must use one Node image with version and digest, found:\n%s\n' "${image}" >&2
    return 1
  fi
  major="${BASH_REMATCH[1]}"
  if [[ "$(<"${ROOT}/control-plane/.nvmrc")" != "${major}" ]] \
    || [[ "$(jq -r '.engines.node' "${ROOT}/control-plane/package.json")" != ">=${major} <$((major + 1))" ]]; then
    printf 'Node %s in the Dockerfile does not match .nvmrc or "engines" in package.json\n' "${major}" >&2
    return 1
  fi
}

run_shared() {
  log "shared shell and config checks"
  local -a scripts=("${ROOT}"/scripts/*.sh "${ROOT}"/server-bootstrap/scripts/*.sh)
  run shellcheck "${scripts[@]}"
  # validate.sh lints these too, but only in the Docker section; --quick must cover them.
  run shellcheck -x -P "${ROOT}/control-plane/scripts" \
    "${ROOT}"/control-plane/scripts/*.sh "${ROOT}"/control-plane/scripts/lib/*.sh
  run shfmt -d -i 2 -bn -ci "${scripts[@]}" "${ROOT}/control-plane/scripts"
  run ruby -ryaml -e 'ARGV.each { |file| YAML.safe_load(File.read(file), aliases: false, filename: file) }' \
    "${ROOT}"/.github/*.yml "${ROOT}"/.github/ISSUE_TEMPLATE/*.yml "${ROOT}"/.github/workflows/*.yml \
    "${ROOT}/.codacy.yml" "${ROOT}/.codacy/codacy.yaml"
  run jq empty \
    "${ROOT}/control-plane/package.json" \
    "${ROOT}/control-plane/package-lock.json" \
    "${ROOT}/control-plane/src/features/game-catalog/maps.json" \
    "${ROOT}/server-bootstrap/capabilities.json"
  run check_node_pins
  run ruby "${ROOT}/scripts/check-compose-files.rb"
  run bash "${ROOT}/scripts/check-deployment-contract.sh"
  run bash "${ROOT}/scripts/check-deployment-contract.test.sh"
  run bash "${ROOT}/scripts/recovery-layout-rehearsal.test.sh"
  run ruby "${ROOT}/scripts/check-doc-links.rb"

  log "shared tracked-file guard"
  check_tracked_files
}

# A failed test can leave a server open, so the run must not wait for it. Other sections
# run at the same time, hence no test file per core.
NODE_TEST_FLAGS=(--test-timeout=60000 --test-force-exit --test-concurrency=4)

run_control_plane() {
  log "control plane"
  local node_major="" tests=0
  if private_tests_present control-plane/test; then
    tests=1
  fi
  if have node; then
    node_major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || printf '')"
  fi
  if [[ "${node_major}" == "$(<"${ROOT}/control-plane/.nvmrc")" ]]; then
    require_cmd npm
    cd "${ROOT}/control-plane"
    if ((fresh)) || [[ ! -f node_modules/.package-lock.json || package-lock.json -nt node_modules/.package-lock.json ]]; then
      run npm ci
    fi
    run npm run check
    if ((tests)); then
      run env NODE_ENV=test node --import tsx --test "${NODE_TEST_FLAGS[@]}" test/*.test.ts
    fi
    run node --check "${ROOT}/design-preview/preview.js"
    run node "${ROOT}/design-preview/verify.mjs"
  else
    require_cmd docker
    # better-sqlite3 has native code and the project pins its Node version, so another
    # host version is no substitute. The container runs as root; its output goes back to
    # the owner of the checkout.
    # shellcheck disable=SC2016 # Expanded inside the container.
    run docker run --rm \
      -v "${ROOT}:/workspace" \
      -v /workspace/control-plane/node_modules \
      -w /workspace/control-plane \
      -e RUN_TESTS="${tests}" \
      "$(node_image)" \
      bash -c 'set -euo pipefail
trap "chown -R --reference=package.json dist web/generated" EXIT
npm ci
npm run check
if ((RUN_TESTS)); then NODE_ENV=test node --import tsx --test "$@" test/*.test.ts; fi
node --check ../design-preview/preview.js
node ../design-preview/verify.mjs' bash "${NODE_TEST_FLAGS[@]}"
  fi
}

run_docker() {
  log "control-plane docker validation"
  require_cmd docker
  cd "${ROOT}/control-plane"
  run scripts/validate.sh --require-docker

  log "control-plane surface probe"
  panel_surface_probe
}

# Runs test scripts side by side, because each works in a temporary directory of its own,
# and shows their output one after the other.
run_test_scripts() {
  local file status
  local -a failed=()
  local -A pids=()
  for file in "$@"; do
    bash "${file}" >"${tmpdir}/${file##*/}.log" 2>&1 &
    pids["${file}"]=$!
  done
  for file in "$@"; do
    status=0
    wait "${pids[${file}]}" || status=$?
    printf '+ bash %s\n' "${file}"
    cat "${tmpdir}/${file##*/}.log"
    if grep -q '^SKIP' "${tmpdir}/${file##*/}.log"; then
      skip "${file}: $(sed -n 's/^SKIP:* *//p' "${tmpdir}/${file##*/}.log" | head -n 1)"
    fi
    if ((status != 0)); then
      failed+=("${file} (exit ${status})")
    fi
  done
  if ((${#failed[@]} > 0)); then
    printf 'Failed: %s\n' "${failed[@]}" >&2
    return 1
  fi
}

run_host_updater() {
  log "host updater"
  cd "${ROOT}/host-updater"
  run make ci
  if private_tests_present host-updater/tests; then
    run_test_scripts tests/test_*.sh
  fi
}

# The wrapper keeps a hand-written copy of the shipped CFG list; fail when it,
# capabilities.json and the files in assets/cfg disagree, or when the panel runs a CFG
# that is not among them.
check_bootstrap_manifest() {
  local bootstrap="${ROOT}/server-bootstrap"
  local wrapper manifest disk path

  wrapper="$(awk '/shipped_cfg_paths=\(/ {in_list = 1; next} in_list && /^ *\)/ {in_list = 0} in_list {for (i = 1; i <= NF; i++) print "assets/cfg/" $i}' \
    "${bootstrap}/scripts/server-start.sh" | LC_ALL=C sort)"
  manifest="$(jq -r '.shippedCfg[].path' "${bootstrap}/capabilities.json" | LC_ALL=C sort)"
  disk="$(cd "${bootstrap}/assets/cfg" && printf 'assets/cfg/%s\n' *.cfg | LC_ALL=C sort)"

  if [[ -z "${wrapper}" || "${wrapper}" != "${manifest}" || "${manifest}" != "${disk}" ]]; then
    printf 'Shipped CFG lists differ (server-start.sh, capabilities.json, assets/cfg):\n' >&2
    diff <(printf '%s\n' "${wrapper}") <(printf '%s\n' "${manifest}") >&2 || true
    diff <(printf '%s\n' "${manifest}") <(printf '%s\n' "${disk}") >&2 || true
    return 1
  fi
  jq -e '[.shippedCfg[] | (.requiresPlugins // []) | type == "array" and all(type == "string")] | all' \
    "${bootstrap}/capabilities.json" >/dev/null

  local known external used unknown
  external="$(jq -r '.externalServerProvidedCfg[] | "\(.path) \(.runtimePath)"' "${bootstrap}/capabilities.json")"
  while read -r path _; do
    if [[ ! -f "${bootstrap}/${path}" ]]; then
      printf 'capabilities.json names a missing file: %s\n' "${path}" >&2
      return 1
    fi
  done <<<"${external}"
  known="$(printf '%s\n%s\n' "${manifest//assets\/cfg\//}" "$(cut -d' ' -f2 <<<"${external}")" | LC_ALL=C sort)"
  used="$(grep -rhoE "[\"'][A-Za-z0-9_]+\.cfg[\"']" "${ROOT}/control-plane/src/features" | tr -d "\"'" | LC_ALL=C sort -u)"
  unknown="$(LC_ALL=C comm -13 <(printf '%s\n' "${known}") <(printf '%s\n' "${used}"))"
  if [[ -z "${used}" || -n "${unknown}" ]]; then
    printf 'The panel runs CFG files that are not shipped: %s\n' "${unknown:-none found}" >&2
    return 1
  fi
}

run_bootstrap() {
  log "server bootstrap"
  cd "${ROOT}"
  run check_bootstrap_manifest
  run server-bootstrap/scripts/bootstrap-admins.sh "${tmpdir}/provision"
  # A re-run must refuse to overwrite operator-edited files unless --force is given.
  if server-bootstrap/scripts/bootstrap-admins.sh "${tmpdir}/provision" 2>/dev/null; then
    printf 'bootstrap-admins.sh overwrote existing files without --force\n' >&2
    exit 1
  fi
  run server-bootstrap/scripts/bootstrap-admins.sh --force "${tmpdir}/provision"
  cd "${ROOT}/server-bootstrap"
  if private_tests_present server-bootstrap/tests; then
    run_test_scripts tests/*.test.sh
  fi
}

if section_selected shared; then
  require_cmd shellcheck
  require_cmd shfmt
  require_cmd jq
  require_cmd ruby
fi
if section_selected docker; then
  require_cmd docker
  require_cmd curl
fi
if section_selected host-updater; then
  require_cmd make
fi

tmpdir="$(mktemp -d "${TMPDIR:-/tmp}/3rr-verify.XXXXXX")"
trap cleanup EXIT
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

run_section() {
  "run_${1//-/_}"
}

# run_side_by_side SECTION...: a single section shows its output at once; several write a
# log each, which is shown when the section ends. They share no files that one changes.
run_side_by_side() {
  local section status
  local -a failed=()
  # A process group per section, so that an interrupt also stops what a section started.
  set -m
  for section in "$@"; do
    if (($# == 1)); then
      (run_section "${section}") </dev/null &
    else
      (run_section "${section}") >"${tmpdir}/${section}.log" 2>&1 </dev/null &
    fi
    SECTION_PIDS["${section}"]=$!
  done
  set +m
  for section in "$@"; do
    status=0
    wait "${SECTION_PIDS[${section}]}" || status=$?
    unset "SECTION_PIDS[${section}]"
    if (($# > 1)); then
      cat "${tmpdir}/${section}.log"
    fi
    if ((status != 0)); then
      printf '\n==> section %s failed (exit %s)\n' "${section}" "${status}" >&2
      failed+=("${section}")
    fi
  done
  if ((${#failed[@]} > 0)); then
    printf '\n==> verification failed: %s\n' "${failed[*]}" >&2
    exit 1
  fi
}

side_by_side=()
for section in "${SELECTED_SECTIONS[@]}"; do
  if [[ "${section}" != docker ]]; then
    side_by_side+=("${section}")
  fi
done
if ((${#side_by_side[@]} > 0)); then
  run_side_by_side "${side_by_side[@]}"
fi
# Builds from control-plane/, so it waits for the section that writes there.
if section_selected docker; then
  run_section docker
fi

if [[ -s "${tmpdir}/skipped" ]]; then
  log "left out"
  cat "${tmpdir}/skipped"
fi
log "verification complete"
