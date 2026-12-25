# shellcheck shell=bash
# Sourced by fork/pipeline/version.sh: what this commit's build is called, from its own
# fork/identity.json (the block "names"; fork/apply.ts --names holds it to the source at every
# sync). Sets name_setting_prefix (the prefix of the settings the code here reads: capitals and
# digits, ending in `_`), checked for its form, or stops.
name_setting_prefix="$(node -e '
  const prefix = JSON.parse(require("node:fs").readFileSync("fork/identity.json", "utf8")).names?.settingPrefix;
  if (typeof prefix !== "string" || !/^[A-Z][A-Z0-9]*_$/.test(prefix)) process.exit(1);
  console.log(prefix);
')" || { echo "names.sh: fork/identity.json has no settingPrefix of its form." >&2; exit 1; }
