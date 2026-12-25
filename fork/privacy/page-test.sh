#!/usr/bin/env bash
# Tests for the privacy page (fork/privacy/telemetry.md, written by applyPrivacyNotice in fork/apply.ts).
# The files apply.ts names and those the last sync edited, as they were before it, and this folder's fork/:
# apply.ts runs there as in a sync, then as in a build. No network, nothing from upstream runs.
# Usage: bash fork/privacy/page-test.sh
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
tmp="$(mktemp -d)" || exit 1; trap 'rm -rf "${tmp:?}"' EXIT
fail=0
ok() { echo "ok   $1"; }
no() { echo "FAIL $1"; shift; printf '  %s\n' "$@"; fail=1; }

page=docs/user/telemetry.md
built="$(git -C "$here" log -n 1 --grep='^Overlay-Tree: ' --format=%H)"
[[ -n "$built" ]] || { echo "FAIL no built commit in the history"; exit 1; }
start="$tmp/start"; mkdir "$start"
git -C "$here" ls-tree -r --name-only "$built^" | sort > "$tmp/there"
{ git -C "$here" diff --name-only "$built^" "$built"; grep -oE '"[A-Za-z0-9_.@+/-]+"' "$here/fork/apply.ts" | tr -d '"'
  awk '{ print $2 }' "$here/fork/privacy/upstream-fields"
  printf 'apps/%s/vite.config.ts\n' web desktop server; } |
  grep -v '^fork/' | sort -u | comm -12 - "$tmp/there" > "$tmp/files"
sed "s|^|$built^:|" "$tmp/files" | git -C "$here" cat-file --batch | node -e '
  // What `git cat-file --batch` prints for each file: one line that ends in its size, the file, a newline.
  const fs = require("node:fs"), path = require("node:path"), all = fs.readFileSync(0);
  let at = 0;
  for (const file of fs.readFileSync(process.argv[1], "utf8").trim().split("\n")) {
    const end = all.indexOf(10, at), size = Number(all.toString("utf8", at, end).split(" ")[2]);
    if (!Number.isInteger(size)) throw new Error(file);
    fs.mkdirSync(path.dirname(path.join(process.argv[2], file)), { recursive: true });
    fs.writeFileSync(path.join(process.argv[2], file), all.subarray(end + 1, end + 1 + size));
    at = end + 1 + size + 1;
  }' "$tmp/files" "$start" && cp -R "$here/fork" "$start/fork" && git -C "$start" init -q || exit 1
theirs="$(git hash-object --no-filters "$start/$page")"

# Each case has a tree of its own, so they run side by side.
fresh() { r="$tmp/$1"; cp -R "$start" "$r"; }
run() { code=0; out="$(cd "$r" && node fork/apply.ts "$@" 2>&1)" || code=$?; }
applied() { # applied <case>: apply.ts ran as in a sync, and the page is written
  run
  [[ $code == 0 ]] && ! cmp -s "$start/$page" "$r/$page" || { no "$1" "code=$code" "$out"; return 1; }
}
refused() { # refused <case> <message>: apply.ts stops, says so, and writes nothing
  run
  [[ $code == 1 && "$out" == *"$2"* ]] && cmp -s "$start/$page" "$r/$page" && ok "stops: $1" || no "stops: $1" "code=$code" "$out"
}

ours() {
  fresh ours; echo "$theirs" > "$r/fork/privacy/upstream-page"
  if applied "the page is ours, with this build's values"; then
    host="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).telemetry.ingestHost.slice(8)' "$r/fork/identity.json")"
      # Our file, line by line; a line with a value in it is ours but for the value.
    differ="$(diff <(sed '/{{/d' "$r/fork/privacy/telemetry.md") <(head -n -2 "$r/$page") | grep '^<')"
    if [[ -z "$differ" ]] && grep -qF "\`$host/v2/events\`" "$r/$page" && ! grep -q '[{][{]\|[}][}]' "$r/$page"; then
      ok "the page is ours, with this build's values"
    else no "the page is ours, with this build's values" "$differ" "$(grep -n '[{][{]' "$r/$page")"; fi
    connect="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).brand.find((name) => name.upstream === "T3 Connect").ours' "$r/fork/identity.json")"
    grep -qF "T3 Connect is **$connect**" "$r/$page" && ok "it says the name the app shows for T3 Connect" || no "it says the name the app shows for T3 Connect" "$connect"
    [[ "$(tail -n 1 "$r/$page")" == "<!-- Written by fork/apply.ts in place of upstream's page $theirs. -->" ]] &&
      ok "it names the page of upstream's it stands in for, as git names it" || no "it names the page of upstream's it stands in for, as git names it" "$(tail -n 1 "$r/$page")" "$theirs"
    # Every link to a place on the page has its heading there.
    missing="$(node -e '
      const fs = require("node:fs"), [page, faq] = process.argv.slice(1).map((f) => fs.readFileSync(f, "utf8"));
      const slug = (h) => h.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replace(/ /g, "-");
      const heads = (t) => new Set([...t.matchAll(/^#+ (.*)$/gm)].map((m) => slug(m[1])));
      const on = heads(page), inFaq = heads(faq);
      for (const [, a] of page.matchAll(/\]\(#([^)]*)\)/g)) if (!on.has(a)) console.log("#" + a);
      for (const [, a] of page.matchAll(/\]\(\.\/faq\.md#([^)]*)\)/g)) if (!inFaq.has(a)) console.log("faq.md#" + a);
      for (const [, a] of faq.matchAll(/\]\(\.\/telemetry\.md#([^)]*)\)/g)) if (!on.has(a)) console.log("telemetry.md#" + a);
      // docs/user/diagnostics.md, which this tree need not have.
      if (!on.has("export-diagnostics-to-your-own-opentelemetry-receiver")) console.log("the place diagnostics.md links to");
    ' "$r/$page" "$r/docs/user/faq.md")"
    [[ -z "$missing" ]] && ok "every link to a place on the page finds it" || no "every link to a place on the page finds it" "$missing"
    grep -qF "**Cloudflare can read that traffic:**" "$r/docs/user/faq.md" && ! grep -q "Connection diagnostics" "$r/docs/user/faq.md" &&
      ok "the FAQ says who can read the traffic" || no "the FAQ says who can read the traffic"
    grep -q "Cloudflare can read it: see \[[^]]*\](\./faq\.md#does-my-code-go-to-t3-servers)" "$r/docs/user/README.md" &&
      grep -qx "## Does my code go to T3 servers?" "$r/docs/user/faq.md" && ! grep -q "never through" "$r/docs/user/README.md" &&
      ok "the guide's first page agrees with the FAQ" || no "the guide's first page agrees with the FAQ" "$(grep -n "Code stays" "$r/docs/user/README.md")"
    # The same checkout, then a build's first step (fork/pipeline/version.sh).
    cp -R "$r" "$r-before"; run --privacy-page-read; asked=$code
    diff -r "$r-before" "$r" > "$tmp/wrote" && ok "our build's question writes nothing" || no "our build's question writes nothing" "$(cat "$tmp/wrote")"
    run --client-hosts
    [[ $asked == 0 && $code == 0 && "$out" != *"note:"* ]] && ok "a build goes on when upstream's page was read" || no "a build goes on when upstream's page was read" "code=$code" "$out"
  fi
}
# Upstream changes its page: a sync goes on and says which page it is; our builds stop until it is read,
# and a build that somebody makes for themselves (docs/user/install.md) goes on.
changed() {
  fresh changed; echo "$theirs" > "$r/fork/privacy/upstream-page"; echo "One more thing the app sends." >> "$r/$page"
  new="$(git hash-object --no-filters "$r/$page")"
  if applied "a sync goes on when upstream changed its page"; then
    [[ "$(head -n 1 "$r/$page")" == "$(head -n 1 "$r/fork/privacy/telemetry.md")" && "$(tail -n 1 "$r/$page")" == *" $new. -->" ]] &&
      ok "a sync goes on when upstream changed its page" || no "a sync goes on when upstream changed its page" "$(tail -n 1 "$r/$page")" "$new"
    cp -R "$r" "$r-own"; own="$(cd "$r-own" && node fork/apply.ts --client-hosts 2>&1 > "$tmp/own.out")"; code=$?
    [[ $code == 0 && "$own" == "fork/apply.ts: note: "* && "$(wc -l <<< "$own")" == 1 ]] && grep -q "^fork/apply.ts: updated [1-9]" "$tmp/own.out" &&
      ok "somebody's own build goes on, with one line about it" || no "somebody's own build goes on, with one line about it" "code=$code" "$own" "$(cat "$tmp/own.out")"
    run --privacy-page-read
    [[ $code == 1 && "$out" == *"nobody has read it yet; read \`git diff $theirs $new\`"* && "$out" == *"write $new into fork/privacy/upstream-page"* ]] &&
      ok "our build stops until somebody read it" || no "our build stops until somebody read it" "code=$code" "$out"
    echo "$new" > "$r/fork/privacy/upstream-page"; run --privacy-page-read
    [[ $code == 0 ]] && ok "read and written down: our build goes on" || no "read and written down: our build goes on" "code=$code" "$out"
  fi
}
foreign() {
  fresh foreign; run --privacy-page-read
  [[ $code == 1 && "$out" == *"is not the page fork/apply.ts writes"* ]] && ok "our build stops on a page that is not ours" || no "our build stops on a page that is not ours" "code=$code" "$out"
}
# Upstream takes its page away: a sync stops, since there is nothing left that ours stands in for.
gone() {
  fresh gone; rm "$r/$page"; run
  [[ $code == 1 && "$out" == *"$page: file is gone"* && ! -e "$r/$page" ]] && ok "a sync stops when upstream's page is gone" || no "a sync stops when upstream's page is gone" "code=$code" "$out"
}
noblob() {
  fresh noblob; echo "main" > "$r/fork/privacy/upstream-page"
  refused "no blob id written down" "must hold one git blob id"
}
novalue() {
  fresh novalue; echo "Ask {{nobody}}." >> "$r/fork/privacy/telemetry.md"
  refused "a value this build does not have" "{{nobody}} is no value of this build"
}
noaddress() {
  fresh noaddress; sed -i 's/{{contact}}/us/g' "$r/fork/privacy/telemetry.md"
  refused "the page gives no address to write to" "does not say {{contact}}"
}
theirs() {
  fresh theirs; echo "Email privacy@T3.tools." >> "$r/fork/privacy/telemetry.md"
  refused "the page sends people to upstream's company" "names t3.tools"
}
faq() {
  fresh faq; sed -i 's/, traffic travels over a Cloudflare tunnel/, all traffic travels over a Cloudflare tunnel/' "$r/docs/user/faq.md"
  refused "upstream reworded the FAQ's sentence" "docs/user/faq.md: expected 1 match"
}

# Upstream sends something new, in the lists for each event or in what every event carries: as with its page,
# a sync (`--names`) goes on and says so in its last line, and our builds stop until somebody read it.
sends() { # sends <case> <file> <sed script that adds a field>
  local file="apps/server/src/telemetry/$2" what="$2: a new field" new
  fresh "$1"; echo "$theirs" > "$r/fork/privacy/upstream-page"; sed -i "$3" "$r/$file"
  run --names
  [[ $code == 0 && "$(head -n 1 <<< "$out")" == "fork/apply.ts: updated "* && "$(tail -n 1 <<< "$out")" == "fork/apply.ts: note: our next build stops: $file: "* && "$(wc -l <<< "$out")" == 2 ]] &&
    ! cmp -s "$start/$page" "$r/$page" && ok "$what: a sync goes on, with one line about it" || no "$what: a sync goes on, with one line about it" "code=$code" "$out"
  cp -R "$r" "$r-own"; (cd "$r-own" && node fork/apply.ts --client-hosts) > "$tmp/$1.own" 2>&1; code=$?
  [[ $code == 0 && "$(grep -c "note:" "$tmp/$1.own")" == 1 ]] && ok "$what: somebody's own build goes on" || no "$what: somebody's own build goes on" "code=$code" "$(cat "$tmp/$1.own")"
  run --privacy-page-read
  [[ $code == 1 && "$out" == "fork/apply.ts: $file: upstream changed what the app may send and nobody has read it yet; "* ]] &&
    ok "$what: our build stops" || no "$what: our build stops" "code=$code" "$out"
  new="$(grep -oE 'write [0-9a-f]{64} into' <<< "$out" | cut -d' ' -f2)"
  sed -i -E "s|^[0-9a-f]{64}(  $file)|$new\1|" "$r/fork/privacy/upstream-fields"; run --privacy-page-read
  [[ -n "$new" && $code == 0 ]] && ok "$what, read and written down: our build goes on" || no "$what, read and written down: our build goes on" "code=$code" "$out"
}
events() { sends events eventProjection.ts 's/^  connectionMethod: token,$/&\n  screenSize: token,/'; }
host() { sends host AnalyticsService.ts 's/^    arch: hostArchitecture,$/&\n    hostName: hostName,/'; }
samefields() {
  fresh samefields; echo "$theirs" > "$r/fork/privacy/upstream-page"
  for file in eventProjection AnalyticsService; do sed -i -e '1i // A comment.' -e '1i import { other } from "./other.ts";' "$r/apps/server/src/telemetry/$file.ts"; done
  run --names; said="$out"; synced=$code; run --privacy-page-read
  [[ $synced == 0 && "$said" != *"note:"* && $code == 0 ]] && ok "a comment or an import is no new field" || no "a comment or an import is no new field" "code=$code" "$said" "$out"
}
nofields() {
  fresh nofields; echo "$theirs" > "$r/fork/privacy/upstream-page"; run; rm "$r/apps/server/src/telemetry/eventProjection.ts"; run --privacy-page-read
  [[ $code == 1 && "$out" == *"eventProjection.ts: file is gone"* ]] && ok "our build stops when the file with the lists is gone" || no "our build stops when the file with the lists is gone" "code=$code" "$out"
}

cases=(ours changed foreign gone noblob novalue noaddress theirs faq events host samefields nofields)
for c in "${cases[@]}"; do (fail=0; "$c"; exit "$fail") > "$tmp/$c.out" 2>&1 & pids+=($!); done
for i in "${!cases[@]}"; do
  wait "${pids[i]}" || fail=1
  cat "$tmp/${cases[i]}.out"
  grep -q '^ok \|^FAIL' "$tmp/${cases[i]}.out" || { echo "FAIL ${cases[i]}: said nothing"; fail=1; }
done
((fail == 0)) && echo "all passed" || echo "SOME FAILED"
exit "$fail"
