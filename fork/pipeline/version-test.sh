#!/usr/bin/env bash
# Tests for fork/pipeline/version.sh in a made-up checkout: it is sourced as the builds source it, and
# must end the build when something it leaves behind could not be made. No network, nothing from
# upstream runs. Usage: bash fork/pipeline/version-test.sh
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)" || exit 1; trap 'rm -rf "${tmp:?}"' EXIT
fail=0
ok() { echo "ok   $1"; }
no() { echo "FAIL $1"; shift; printf '  %s\n' "$@"; fail=1; }

V=1.2.3-nightly.20260102.900304
checkout() { # a fresh checkout $c, whose fork/apply.ts only notes what it was asked
  c="$tmp/checkout"; rm -rf "$c"; mkdir -p "$c/fork/pipeline" "$c/packages/shared/src"
  cp "$here/version.sh" "$here/names.sh" "$c/fork/pipeline/"
  echo 'RELAY_URL=https://relay.example.test' > "$c/fork/pipeline/client.env"
  echo 'require("node:fs").appendFileSync("asked", process.argv.slice(2).join(" ") + "\n");' > "$c/fork/apply.ts"
  echo 'DEFAULT_HOSTED_APP_URL = "https://upstream.example.test"' > "$c/packages/shared/src/connectAuth.ts"
  settings >> "$c/fork/apply.ts"
  identity '"releaseRepository": "someone/something"'
}
settings() { # what the real one leaves for each app: upstream's settings, and ours around them; and what it writes last
  cat << 'JS'
if (!process.argv.includes("--client-hosts")) process.exit(0);
for (const app of ["web", "desktop", "server"]) {
  require("node:fs").mkdirSync(`apps/${app}`, { recursive: true });
  require("node:fs").writeFileSync(`apps/${app}/vite.config.upstream.ts`, "export default {};\n");
  require("node:fs").writeFileSync(`apps/${app}/vite.config.ts`, 'import upstream from "./vite.config.upstream.ts";\nexport default forkSettings(upstream);\n');
}
require("node:fs").mkdirSync("scripts", { recursive: true });
require("node:fs").writeFileSync("scripts/linux-after-pack.ts", "  await leaveOutUnusedLibraries(context);\n");
JS
}
identity() { echo "{ \"domain\": \"example.test\", \"names\": { \"settingPrefix\": \"ZQ7_\" }, $1 }" > "$c/fork/identity.json"; }
# As a build does it: sourced without `set -e`, then the build goes on.
run() {
  code=0
  out="$(cd "$c" && env -u ZQ7_DESKTOP_UPDATE_REPOSITORY bash -c \
    'source fork/pipeline/version.sh "$1" 0123; echo "went on: $version $(printenv ZQ7_DESKTOP_UPDATE_REPOSITORY)"' - "$V" 2>&1)" || code=$?
}
stops() { # stops <case> <message>
  run
  [[ $code == 1 && "$out" == *"version.sh: $2"* && "$out" != *"went on"* ]] && ok "stops: $1" || no "stops: $1" "code=$code" "$out"
}

checkout; run
[[ $code == 0 && "$out" == "went on: $V someone/something" && "$(cat "$c/fork-out/VERSION")" == "$V" &&
  "$(cat "$c/.env")" == ZQ7_RELAY_URL=https://relay.example.test && "$(cat "$c/asked")" == $'--privacy-page-read\n--client-hosts' ]] &&
  ok "leaves the version, our hosts, the settings and the update feed" || no "leaves the version, our hosts, the settings and the update feed" "code=$code" "$out"
# Sourced again, as the web build does in the desktop build's checkout.
hosts() { echo 'DEFAULT_HOSTED_APP_URL = "https://app.example.test"' > "$c/packages/shared/src/connectAuth.ts"; }
hosts; rm "$c/asked"; run
[[ $code == 0 && "$(cat "$c/asked")" == --privacy-page-read ]] && ok "a second time, a prepared checkout is left alone, and the page is asked about" ||
  no "a second time, a prepared checkout is left alone, and the page is asked about" "code=$code" "$out" "$(cat "$c/asked")"
refuses() { echo "process.exit(process.argv.includes(\"$1\") ? 1 : 0);" > "$c/fork/apply.ts"; }
checkout; refuses --privacy-page-read
stops "nobody read upstream's privacy page" "our privacy page is not ready to be published."
checkout; hosts; refuses --privacy-page-read
stops "nobody read it, and our hosts are there already" "our privacy page is not ready to be published."
checkout; refuses --client-hosts
stops "our hosts cannot be written" "could not write our hosts."
checkout; mkdir -p "$c/fork-out/VERSION"
stops "VERSION cannot be written" "could not write fork-out/VERSION."
checkout; echo "a file" > "$c/fork-out"
stops "no folder for VERSION" "could not write fork-out/VERSION."
checkout; rm "$c/fork/pipeline/client.env"
stops "the settings cannot be written" "could not write .env."
checkout; identity '"other": 1'
stops "no update feed" "fork/identity.json has no releaseRepository"
checkout; identity '"releaseRepository": "https://example.test/a/b"'
stops "an update feed of another form" "fork/identity.json has no releaseRepository"
# The feed's own read fails, and everything before it went well.
checkout; mkdir "$tmp/bin"; printf '#!/bin/sh\ncase "$*" in *releaseRepository*) exit 1 ;; esac\nexec %q "$@"\n' "$(command -v node)" > "$tmp/bin/node"; chmod +x "$tmp/bin/node"
PATH="$tmp/bin:$PATH" stops "the update feed cannot be read" "fork/identity.json has no releaseRepository"

# A checkout that was prepared halfway: our host is there, or apply.ts went through, and a file is not.
checkout; hosts
stops "our host is there and the build settings are not" "apps/web does not have our build settings"
checkout; echo 'require("node:fs").rmSync("apps/server/vite.config.upstream.ts");' >> "$c/fork/apply.ts"
stops "upstream's settings of one app are gone" "apps/server does not have our build settings"
checkout; echo 'require("node:fs").writeFileSync("apps/desktop/vite.config.ts", "export default {};");' >> "$c/fork/apply.ts"
stops "one app's settings are not ours" "apps/desktop does not have our build settings"
checkout; echo 'require("node:fs").writeFileSync("apps/server/vite.config.ts", `import upstream from "./vite.config.upstream.ts";`);' >> "$c/fork/apply.ts"
stops "one app's settings are cut off" "apps/server does not have our build settings"
checkout; echo 'require("node:fs").writeFileSync("scripts/linux-after-pack.ts", "upstream\x27s");' >> "$c/fork/apply.ts"
stops "nothing says what a build leaves out" "this checkout would build with software we leave out"
# The real apply.ts, with nothing in the checkout but the settings: it names other files too, which are not here.
c="$tmp/real"; mkdir "$c"; git init -q "$c"; cp -R "$here/.." "$c/fork"
for app in web desktop server; do mkdir -p "$c/apps/$app"; echo "export default {};" > "$c/apps/$app/vite.config.ts"; done
echo "export default {};" > "$c/apps/desktop/vite.config.upstream.ts"
mkdir -p "$c/docs/user"; echo "a page" > "$c/docs/user/telemetry.md"
code=0; out="$(cd "$c" && node fork/apply.ts --client-hosts 2>&1)" || code=$?
[[ $code == 1 && "$out" == *"nothing was written"* && "$out" == *"apps/desktop/vite.config.upstream.ts: is already here"* &&
  "$out" != *"apps/web/vite.config.upstream.ts"* && ! -e "$c/apps/web/vite.config.upstream.ts" ]] &&
  ok "apply.ts puts nothing around settings that were moved before" || no "apply.ts puts nothing around settings that were moved before" "code=$code" "$out"

((fail == 0)) && echo "all passed" || echo "FAILED"
exit "$fail"
