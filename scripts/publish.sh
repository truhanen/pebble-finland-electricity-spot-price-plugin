#!/usr/bin/env bash
# Publish the plugin to the Pebble appstore with `pebble publish` (pebble-tool 5.3+).
#
# Usage: scripts/publish.sh [--dry-run] [pebble publish options...]
#   e.g. scripts/publish.sh --is-published
#
# Runs the offline tests, then `pebble publish --non-interactive`, which builds the
# .pbw and uploads it. The version is package.json's "version", and the release notes
# are appstore/release_notes/v<version>.txt, which must exist and not be empty.
# The listing fields come from appstore/:
#   title.txt -> --name, description.txt -> --description, source_url.txt -> --source,
#   icon-80.png / icon-144.png -> --icon-small / --icon-large.
# They're used only when the appstore has no app with this UUID yet (the first publish);
# after that, pebble publish uploads a new release, and the listing is edited on the
# appstore dashboard.
#
# Useful pass-through options: --is-published (make the release visible straight away;
# default: hidden), --category SLUG (needed on the first publish).
# Log in first with `pebble login`.
# --dry-run prints the command instead of running it.
set -euo pipefail

cd "$(dirname "$0")/.."

dry_run=
category=()
args=()
for arg in "$@"; do
  case $arg in
    --dry-run) dry_run=1 ;;
    --category|--category=*) category=(); args+=("$arg") ;;
    --release-notes|--release-notes=*|--version|--version=*)
      echo "$arg: the version comes from package.json, and the release notes from" \
        "appstore/release_notes/v<version>.txt" >&2
      exit 1 ;;
    *) args+=("$arg") ;;
  esac
done

read_field() {
  local value
  [[ -f $1 ]] || { echo "$1 is missing" >&2; exit 1; }
  value=$(<"$1")
  [[ -n ${value//[[:space:]]/} ]] || { echo "$1 is empty" >&2; exit 1; }
  printf '%s' "$value"
}

version=$(node -p 'require("./package.json").version')
notes_file=appstore/release_notes/v$version.txt
notes=$(read_field "$notes_file")

cmd=(pebble publish --non-interactive
  --release-notes "$notes"
  --name "$(read_field appstore/title.txt)"
  --description "$(read_field appstore/description.txt)"
  --source "$(read_field appstore/source_url.txt)"
  --icon-small appstore/icon-80.png
  --icon-large appstore/icon-144.png
  ${category[@]+"${category[@]}"}
  ${args[@]+"${args[@]}"})

if [[ -n $dry_run ]]; then
  printf '%q ' "${cmd[@]}"; echo
  exit 0
fi

npm test
"${cmd[@]}"
