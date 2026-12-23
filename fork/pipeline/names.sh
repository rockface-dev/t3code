# shellcheck shell=bash
# Sourced by fork/pipeline/version.sh: what this commit's build is called, from its own
# fork/identity.json (the block "names"; fork/apply.ts --names holds it to the source at every
# sync). Sets name_setting_prefix (the prefix of the settings the code here reads: capitals and
# digits, ending in `_`) and name_cli_archive (the CLI archive's first word), each checked for its
# form, or stops.
names_read="$(node -e '
  const n = JSON.parse(require("node:fs").readFileSync("fork/identity.json", "utf8")).names ?? {};
  const prefix = n.settingPrefix, archive = n.cliArchive;
  if (typeof prefix !== "string" || !/^[A-Z][A-Z0-9]*_$/.test(prefix)) process.exit(1);
  if (typeof archive !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(archive)) process.exit(1);
  console.log(`${prefix}\n${archive}`);
')" || { echo "names.sh: fork/identity.json has no settingPrefix or cliArchive of its form." >&2; exit 1; }
{ read -r name_setting_prefix && read -r name_cli_archive; } <<< "$names_read"
unset names_read
