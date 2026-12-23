# shellcheck shell=bash
# Sourced by the steps scripts after `vp install`. Sets $version from "$1", or resolves upstream's
# nightly format from the commit being built ("$2"). Run number 900000+HHMM UTC sorts above
# upstream's nightly of the same day.
version="${1:-}"
if [[ -z "$version" ]]; then
  run_number=$((900000 + 10#$(date -u +%H%M)))
  version="$(node scripts/resolve-nightly-release.ts --date "$(date -u +%Y%m%d)" \
    --run-number "$run_number" --sha "$2" | sed -n 's/^version=//p')"
fi
[[ -n "$version" ]] || { echo "could not resolve a version." >&2; exit 1; }
mkdir -p fork-out
echo "$version" > fork-out/VERSION

# Every build sources this file first, so the build checkout gets our client settings here: our
# hosts in the source (never committed; the branch keeps upstream's, which its tests name) and the
# public identifiers in .env. Sourced again, both are left alone. A variable set by the caller
# (build.sh --env-file) wins over .env.
domain="$(node -p 'JSON.parse(require("node:fs").readFileSync("fork/identity.json", "utf8")).domain')"
grep -qF "DEFAULT_HOSTED_APP_URL = \"https://app.$domain\"" packages/shared/src/connectAuth.ts ||
  node fork/apply.ts --client-hosts >&2 || { echo "version.sh: could not write our hosts." >&2; exit 1; }
# The settings' names start with the build's own prefix (names.sh, from this commit's block).
source fork/pipeline/names.sh
[[ -e .env ]] || sed -E "s/^([A-Z][A-Z0-9_]*=)/${name_setting_prefix}\1/" fork/pipeline/client.env > .env ||
  { echo "version.sh: could not write .env." >&2; exit 1; }
# The desktop app's update feed (scripts/build-desktop-artifact.ts); unset, it never finds updates.
export "${name_setting_prefix}DESKTOP_UPDATE_REPOSITORY=$(node -p 'JSON.parse(require("node:fs").readFileSync("fork/identity.json", "utf8")).releaseRepository')"
