#!/usr/bin/env bash
# Tests for fork/pipeline/mirror.sh on made-up build folders (no network, nothing from upstream runs).
# Usage: bash fork/pipeline/mirror-test.sh
# A step that prepares a case and fails ends the test there: a pipe that could not be made would
# otherwise look like the missing file, and pass.
set -Eeuo pipefail
trap 'echo "FAIL a step that prepares a case (line $LINENO): $BASH_COMMAND"' ERR
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
tmp="$(mktemp -d)" || exit 1; trap 'rm -rf "${tmp:?}"' EXIT
fail=0
ok() { echo "ok   $1"; }
no() { echo "FAIL $1"; shift; printf '  %s\n' "$@"; fail=1; }

V=0.1.2-nightly.20260102.900304 A="t3-0.1.2-nightly.20260102.900304-linux-x64.tar.gz"
n=0
build() { # a good build folder $b, an empty place $m for the mirror, and $o elsewhere on the machine
  n=$((n + 1)); b="$tmp/$n/build" m="$tmp/$n/mirror" o="$tmp/$n/outside"
  mkdir -p "$b" "$o"
  echo "an archive" > "$b/$A"; echo "$V" > "$b/VERSION"
  (cd "$b" && sha256sum "$A" > SHA256SUMS)
}
# A case that would read for ever ends after 10 seconds, with 124.
run() { code=0; out="$(timeout 10 bash "$here/mirror.sh" "$b" "$m" "$@" 2>&1)" || code=$?; }
taken() { # taken <case> <channel> <version> <archive>
  [[ $code == 0 && "$(sed -n 1p "$m/$2-linux.yml")" == "version: $3" ]] &&
    cmp -s "$b/$4" "$m/v$3/$4" && cmp -s "$b/SHA256SUMS" "$m/v$3/SHA256SUMS" && ok "$1" || no "$1" "code=$code" "$out"
}
refused() { # refused <case> <message>: refused for that reason, and nothing was written
  run
  [[ $code == 1 && "$out" == "mirror.sh: $2" && ! -e "$m" ]] && ok "refused: $1" || no "refused: $1" "code=$code" "$out"
}

build; run
taken "a good build is laid out, with the nightly feed" nightly "$V" "$A"
other="other-$V-linux-x64.tar.gz"
build; mv "$b/$A" "$b/$other"; (cd "$b" && sha256sum "$other" > SHA256SUMS); run "$other"
taken "the archive may have a name of its own" nightly "$V" "$other"
stable=t3-1.2.3-linux-x64.tar.gz
build; mv "$b/$A" "$b/$stable"; echo 1.2.3 > "$b/VERSION"; (cd "$b" && sha256sum "$stable" > SHA256SUMS); run
taken "a stable version goes to the other feed" latest 1.2.3 "$stable"

# Each of the three as something other than a file of its own. The link's target holds exactly what
# the file should, so only the check for links can refuse it.
for f in VERSION SHA256SUMS "$A"; do
  what="${f/$A/the archive}"
  planted() { refused "$what is $1" "refusing $b/$f: not a regular file."; }
  build; mv "$b/$f" "$o/"; planted missing
  build; mv "$b/$f" "$o/"; ln -s "$o/$f" "$b/$f"; planted "a link to a good file"
  build; mv "$b/$f" "$o/"; mkfifo "$b/$f"; planted "a pipe"
  build; mv "$b/$f" "$o/"; mkdir "$b/$f"; planted "a folder"
done

version() { build; printf "$2" > "$b/VERSION"; refused "VERSION $1" "refusing version '$3'."; }
version "is empty" '' ''
version "leaves the mirror" '../../outside\n' '../../outside'
version "has a second line" "$V\nx\n" "$V"$'\nx'
version "has empty lines after it" "$V\n\n" "$V"
version "has no line end" "$V" "$V"
version "hides a NUL byte" '0.1.\0002\n' 0.1.2

sums() { build; $2; refused "SHA256SUMS $1" "$A is not verified by $b/SHA256SUMS."; }
wrong() { printf '%064d  %s\n' 0 "$A" > "$b/SHA256SUMS"; }
sums "is of another archive" wrong
renamed() { sed -i "s/$A/other.tar.gz/" "$b/SHA256SUMS"; }
sums "gives the right digest to another file's name" renamed
nothing() { : > "$b/SHA256SUMS"; }
sums "is empty" nothing
# The second line is true, so a check that follows the list would open that file and be content.
more() { echo elsewhere > "$o/file"; sha256sum "$o/file" >> "$b/SHA256SUMS"; }
sums "names a file outside the folder" more

((fail == 0)) && echo "all passed" || echo "SOME FAILED"
exit $fail
