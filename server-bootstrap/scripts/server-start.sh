#!/usr/bin/env bash
# Starts a CS2 runtime while keeping RCON and GSLT values out of process arguments.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
: "${CS2_INSTALL_DIR:=${SCRIPT_DIR}}"
: "${CS2_MAP:=de_dust2}"
: "${CS2_PORT:=27015}"
: "${CS2_MAXPLAYERS:=16}"
: "${CS2_CFG_FILE:=server.cfg}"
: "${RCON_PASSWORD:?RCON_PASSWORD must be set}"

cfg_quote() {
  # Config values are written into a Source-engine file, not passed on argv.
  # Callers validate with require_cfg_value first: Source cfg strings have no escapes.
  printf '"%s"' "$1"
}

require_cfg_value() {
  local value name LC_ALL=C
  value="$1"
  name="$2"

  if [[ ! "$value" =~ ^[\ -~]+$ || "$value" == *[\"\\]* ]]; then
    printf '%s must contain only printable ASCII characters other than " and \\\n' "$name" >&2
    exit 1
  fi
}

require_integer_in_range() {
  local value name min max
  value="$1"
  name="$2"
  min="$3"
  max="$4"

  # Plain decimal, at most 5 digits: "08" is octal to bash, and huge values wrap around.
  if [[ ! "$value" =~ ^[1-9][0-9]{0,4}$ ]] || ((value < min || value > max)); then
    printf '%s must be an integer between %s and %s\n' "$name" "$min" "$max" >&2
    exit 1
  fi
}

require_cfg_text() {
  # Like require_cfg_value, but a host name may contain any UTF-8 character.
  local LC_ALL=C
  if [[ "$1" == *[\"\\]* || "$1" =~ [[:cntrl:]] ]]; then
    printf '%s must not contain ", \\ or control characters\n' "$2" >&2
    exit 1
  fi
}

require_game_path() {
  # The engine reads an argument that starts with - or + as an option of its own.
  if [[ ! "$1" =~ ^[A-Za-z0-9_][A-Za-z0-9_./-]*$ ]]; then
    printf '%s must start with a letter, digit or _ and contain only those and . / -\n' "$2" >&2
    exit 1
  fi
}

# link_file SOURCE TARGET: links TARGET to SOURCE. A file that is already there and
# differs, such as the administrators of a migrated server, is kept under another name.
link_file() {
  local source_path target_path backup_path
  source_path="$1"
  target_path="$2"

  if [[ ! -f "$source_path" ]]; then
    printf 'Expected file not found: %s\n' "$source_path" >&2
    exit 1
  fi
  if [[ ! -r "$source_path" ]]; then
    printf 'File is not readable by user ID %s: %s\n' "$(id -u)" "$(ls -ln -- "$source_path")" >&2
    exit 1
  fi
  mkdir -p "$(dirname -- "$target_path")"
  if [[ -d "$target_path" ]]; then
    printf 'Link destination must not be a directory: %s\n' "$target_path" >&2
    exit 1
  fi
  if [[ -f "$target_path" && ! -L "$target_path" ]] && ! cmp -s -- "$source_path" "$target_path"; then
    backup_path="${target_path}.pre-3rr.$(date -u +%Y%m%dT%H%M%SZ)"
    if [[ -e "$backup_path" || -L "$backup_path" ]]; then
      printf 'Not replacing %s: %s already exists\n' "$target_path" "$backup_path" >&2
      exit 1
    fi
    mv -- "$target_path" "$backup_path"
    printf 'Kept the existing %s as %s\n' "$target_path" "$backup_path" >&2
  fi
  ln -sfn -- "$source_path" "$target_path"
}

link_if_present() {
  local source_path
  source_path="$1"
  if [[ -z "$source_path" ]]; then
    return 0
  fi
  # Resolve relative paths, because the link is read from another directory.
  if [[ -f "$source_path" && "$source_path" != /* ]]; then
    source_path="$(cd -- "$(dirname -- "$source_path")" && pwd -P)/$(basename -- "$source_path")"
  fi
  link_file "$source_path" "$2"
}

install_shipped_cfg_bundle() {
  local bundle_dir cfg_path
  local -a shipped_cfg_paths=(
    1v1arenas.cfg bhop.cfg ctf.cfg deathmatch.cfg deathrun.cfg gungame.cfg
    knife.cfg live_wingman.cfg oitc.cfg random_rounds_off.cfg
    random_rounds_on.cfg rtd_off.cfg rtd_on.cfg scoutzknivez.cfg surf.cfg
    warmup.cfg wingman.cfg
  )

  bundle_dir="$1"
  if [[ -z "${bundle_dir}" ]]; then
    return 0
  fi
  if [[ ! -d "${bundle_dir}" ]]; then
    printf 'Shipped CFG bundle directory not found: %s\n' "${bundle_dir}" >&2
    exit 1
  fi
  # A relative link target would resolve against the cfg directory, not here.
  bundle_dir="$(cd -- "${bundle_dir}" && pwd -P)"

  for cfg_path in "${shipped_cfg_paths[@]}"; do
    link_file "${bundle_dir}/${cfg_path}" "${CS2_INSTALL_DIR}/game/csgo/cfg/${cfg_path}"
  done
}

SECRET_CFG_TMP=""
cleanup_secret_cfg_tmp() {
  if [[ -n "$SECRET_CFG_TMP" ]]; then
    rm -f -- "$SECRET_CFG_TMP"
  fi
}
trap cleanup_secret_cfg_tmp EXIT

require_integer_in_range "$CS2_PORT" CS2_PORT 1 65535
require_integer_in_range "$CS2_MAXPLAYERS" CS2_MAXPLAYERS 1 64
require_game_path "$CS2_MAP" CS2_MAP
require_game_path "$CS2_CFG_FILE" CS2_CFG_FILE
require_cfg_text "${CS2_HOSTNAME:-}" CS2_HOSTNAME
require_cfg_value "$RCON_PASSWORD" RCON_PASSWORD
if [[ -n "${CS2_GSLT:-}" ]]; then
  require_cfg_value "$CS2_GSLT" CS2_GSLT
fi

CS2_BIN="${CS2_INSTALL_DIR}/game/cs2.sh"
if [[ ! -x "$CS2_BIN" ]]; then
  printf 'CS2 binary not found or not executable: %s\n' "$CS2_BIN" >&2
  exit 1
fi

link_if_present "${CSS_ADMINS_FILE:-}" "${CS2_INSTALL_DIR}/game/csgo/addons/counterstrikesharp/configs/admins.json"
link_if_present "${CSS_GROUPS_FILE:-}" "${CS2_INSTALL_DIR}/game/csgo/addons/counterstrikesharp/configs/admin_groups.json"
install_shipped_cfg_bundle "${CS2_CFG_BUNDLE_DIR:-}"
if [[ ! -f "${CS2_INSTALL_DIR}/game/csgo/cfg/${CS2_CFG_FILE}" ]]; then
  printf 'Warning: %s not found in %s\n' "$CS2_CFG_FILE" "${CS2_INSTALL_DIR}/game/csgo/cfg" >&2
fi

SECRET_CFG_DIR="${CS2_INSTALL_DIR}/game/csgo/cfg"
SECRET_CFG_FILE="${SECRET_CFG_DIR}/3rr-secrets.cfg"
mkdir -p "$SECRET_CFG_DIR"
if [[ -d "$SECRET_CFG_FILE" ]]; then
  printf 'Secret config destination must not be a directory: %s\n' "$SECRET_CFG_FILE" >&2
  exit 1
fi
# Write and rename the secret config atomically; mktemp creates it owner-only.
SECRET_CFG_TMP="$(mktemp "${SECRET_CFG_DIR}/.3rr-secrets.cfg.XXXXXX")"
{
  printf 'rcon_password %s\n' "$(cfg_quote "$RCON_PASSWORD")"
  if [[ -n "${CS2_GSLT:-}" ]]; then
    printf 'sv_setsteamaccount %s\n' "$(cfg_quote "$CS2_GSLT")"
  fi
} >"$SECRET_CFG_TMP"
chmod 0600 "$SECRET_CFG_TMP"
mv -f -- "$SECRET_CFG_TMP" "$SECRET_CFG_FILE"
SECRET_CFG_TMP=""

# Options first, then settings, and the map last: loading it starts the server, which
# should know the game mode, the login token and the RCON password by then.
args=(
  -dedicated
  -usercon
  -port "${CS2_PORT}"
  -maxplayers "${CS2_MAXPLAYERS}"
  +game_type 0
  +game_mode 1
  +exec "${CS2_CFG_FILE}"
  +exec "$(basename -- "$SECRET_CFG_FILE")"
)

if [[ -n "${CS2_HOSTNAME:-}" ]]; then
  args+=(+hostname "${CS2_HOSTNAME}")
fi
args+=(+map "${CS2_MAP}")

# Do not leave credentials available to the long-lived game process.
unset RCON_PASSWORD CS2_GSLT
exec "$CS2_BIN" "${args[@]}"
