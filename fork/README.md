# Fork of pingdotgg/t3code

A personal build of T3 Code with T3 Connect (Clerk sign-in, relay, hosted web) on our own domain.
It tracks upstream daily. The default branch is `fork`; there is no `main`. The plan and research
notes are kept outside this repo.

**Upstream's workflows stay in the tree but must never run here.** They are left untouched because
upstream's own tests read some of them (`scripts/notify-discord-release.test.ts`,
`scripts/build-desktop-artifact.test.ts`), and because a diff against them shows what upstream
changed. Most of them expect upstream's Blacksmith runners and secrets. Three of them run on a
schedule with no repository guard. One (`thread-transfer-report.yml`) starts whenever a workflow
named "CI" finishes. Actions is off for this repository. Before it is turned on, every workflow not
added by this fork must be disabled. That covers only the workflows that exist at that moment. A
later sync can bring in a new upstream workflow, which GitHub enables as soon as it is pushed, so
the plan must also hold new arrivals back (not designed yet). The fork's own workflows are named
`fork-*.yml`, and none of them is called "CI".

`fork/sync.sh` lists the upstream workflow files that changed since the previous sync, so CI or
release changes worth copying are not missed. Copy the commands they run, not the YAML.

## How the branch is built

`fork` is never rebased. Each sync rebuilds it from scratch (`fork/sync.sh`):

1. Start from upstream's latest `main`.
2. **Overlay commit:** copy `fork/` from the previous tip. Upstream never has this directory, so
   the commit can't conflict.
3. **Generated commit:** `node fork/apply.ts` writes `fork/identity.json` into upstream's files.

`fork/apply.ts` asserts every upstream string it replaces. It stages all edits in memory and writes
nothing unless every anchor matched. If one is missing, the sync fails and `fork/sync.sh` puts the
branch back on its previous tip. To fix it, update the anchor in `fork/apply.ts` and rerun
`bash fork/sync.sh --force`. Then run `vp run check:changed <upstream sha>` before pushing.

To change fork values, edit `fork/identity.json` (or `fork/apply.ts`) on `fork` and commit. Don't
hand-edit upstream files: the next sync throws those edits away.

## Code changes: patches

Values go in `fork/identity.json` and `fork/apply.ts`. A change to upstream's logic is a patch: one
commit, kept as a file in `fork/patches/` and listed, in order, in `fork/patches/.patches`. Each
sync applies the listed patches between the overlay commit and the generated commit (so
`apply.ts` sees the patched text), strictly: no 3-way merge and no fuzz. A patch whose context
changed upstream stops the sync with `fork/patches.sh: patch <name> no longer applies`, and nothing
is built.

A patch carries one line of context on each side of a change: every line more is a line upstream can
touch and stop a sync for nothing. The price is that so little text can fit in a wrong place, and
git then puts the change there without a word. So `export` gives a patch whose text fits twice the
fewest lines that leave one place (and says so), or refuses it after ten; and every sync checks each
hunk again, in the file as upstream has it then, and stops when its place is in doubt:

- `fits in more than one place`, with the line numbers. They are counted before the patch's other
  hunks change the file. One of those could rule a place out, so this can stop a patch that is fine;
- `lands under another heading`: git writes the nearest line above a hunk that starts with a letter
  (a function, a test) behind its `@@`. When the hunk lands under another one, its own place may be
  gone, and this a look-alike. A function that only got a new signature stops the sync too. All
  imports count as one heading. Two places under the same heading are not told apart by this;
- `has an edit without a line of context`, and `renames or copies a file`: neither can be checked,
  and `export` writes neither.

Each patch commit's message has:

- a subject that says what it does;
- `Intent:` what it is for, in a sentence someone can check against a later upstream change;
- `Kind:` `temporary` (with the check that says when it can go), `fork-only`, or
  `incompatible` (upstream would not take it);
- how to check it still works;
- the trailer `Fork-Patch: <name>.patch` (letters, digits, `.`, `_`, `-`).

A patch changes upstream's files only, never `fork/`. Commit it as the fork's identity.

### Writing or changing a patch

`fork/patches.sh` runs git only, so it is safe outside the sandbox.

```bash
# On a clean checkout of fork (or a linked worktree of a branch off it):
bash fork/patches.sh import    # branch fork-patches: upstream + fork/ + the series, one commit each
# Edit upstream files, then one commit per patch:
git commit -a -m "<what it does>" -m "Intent: ..." -m "Kind: fork-only" -m "Check: ..." \
  --trailer "Fork-Patch: <name>.patch"
git switch -                   # back to the branch you started on
bash fork/patches.sh export    # writes fork/patches (uncommitted) and replays it: same trees
git add fork/patches && git commit -m "fork/patches: <name>"
git branch -D fork-patches && git update-ref -d refs/patches/upstream-head
```

To change an existing patch, change its commit on `fork-patches`: `git commit --amend` for the
newest, otherwise `git commit --fixup=<commit>` and
`GIT_SEQUENCE_EDITOR=: git rebase -i --autosquash refs/patches/upstream-head`. To drop one, remove
its commit the same way. `export` writes the whole series again in commit order; a patch that
`export` wrote and whose commit didn't change keeps its exact bytes. Then rebuild with `bash fork/sync.sh --force` and run the checks, as
for any `fork/` change.

### When a sync stops on a patch

Upstream changed the lines the patch touches, or the lines right beside them, or wrote the same lines a
second time in that file (`fits in more than one place`).

1. Read why. Take the Intent from the patch, then
   `git log -p <old upstream>..<new upstream> -- <the patch's files>` (the old one is the
   `Upstream-Commit:` trailer of the generated commit on `fork`). If upstream only moved or
   reworded the code around the patch, refresh it. If upstream changed what the patched code
   means, or now does what the patch did, stop: the patch needs a decision (rework it or drop it).
2. Refresh it on the new upstream:

   ```bash
   git fetch upstream main
   bash fork/patches.sh import --onto FETCH_HEAD   # stops at the patch that no longer applies
   bash fork/patches.sh import --continue --3way   # merges a moved context
   # On a conflict (exit 2, `git am` in progress): fix the files, `git add` them, then
   bash fork/patches.sh import --continue
   ```

   `LOOK at patch <name>` means the place git took is in doubt, and says why: read the commit it
   names, and when the change is in the wrong place, move it and `git commit --amend`. `export` then
   writes the patch for the place it has.

3. Check the refreshed commit still does what its Intent says, then `export` and commit, as above.
   The exported patch applies strictly again.

`import` keeps upstream's attribute settings and your git config out of the apply, as the sync
does. A conflict leaves that override in place until `import --continue` finishes.

The rules for agents working in this repo live in `fork/agent-rules.md`. `fork/apply.ts` inserts
them right under the title of `AGENTS.md`, which `CLAUDE.md` imports. They go near the top because
Codex stops reading instruction files at 32 KiB, and upstream's file is already 26 KB.

## What the fork changes

| Value                       | Files                                                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `domain`                    | Hosted-app default (`connectAuth.ts`), provider-auth return allowlist (`providerAuthReturnUrl.ts`), iOS Clerk relying party (`apps/mobile/app.config.ts`). |
| `pipeline/client.env`       | Public sign-in and relay settings, keys without the prefix (`version.sh` writes them to `.env` with it; `scripts/lib/public-config.ts` reads them).        |
| `pipeline/names.sh`         | The build's settings prefix, for the pipeline, from `identity.json`'s block `names`.                                                                       |
| `releaseRepository`         | Release lookup, downloads and links (`cliRelease.ts`, `scripts/install.*`, `desktopUpdate.logic.ts`, `DesktopStartupRecovery.ts`, web links, docs clone).  |
| `installScriptBaseUrl`      | Where install commands fetch `install.sh`/`install.ps1` (`install.ts`, `servicePreflight.ts`, `InstallT3Commands.tsx`, SSH tunnel, docs); see "Releases".  |
| `telemetryEnabledByDefault` | Analytics on by default as upstream's (off by default on CI; off with `DO_NOT_TRACK`). `analytics-defaults-test.patch` asserts `true`.                     |
| `telemetry.*`               | Analytics host (`AnalyticsService.ts`); the ingest address, contact and retention in the privacy page (below); Privacy Policy link (`legalLinks.ts`).      |
| `desktopAppId`              | macOS bundle ID and app user model ID (`build-desktop-artifact.ts`, `DesktopEnvironment.ts`).                                                              |
| `brand`                     | Upstream's product names and ours, renamed in what the fork builds ("Names" below).                                                                        |
| `mobile.*`                  | iOS bundle IDs and Apple team (`apps/mobile/app.config.ts`).                                                                                               |
| `relay.*`                   | Relay Postgres size, replicas and Hyperdrive connection limit (`infra/relay/src/db.ts`). Upstream's own (PS_320, two replicas) suits all its users.        |

The privacy page (`docs/user/telemetry.md`) is ours as a whole: `fork/privacy/telemetry.md`, in which
`apply.ts` fills in the addresses, the retention and the names the app shows from `identity.json`.
`fork/privacy/upstream-page` holds the git blob of upstream's page that somebody read last. When
upstream changes its page, a sync goes on with ours, and every build we publish stops
(`fork/pipeline/version.sh` asks `node fork/apply.ts --privacy-page-read` each time) until the change was read (`git diff <old> <new>`,
named in the message), what is true of our builds is in our page, and the new blob is in that file. A
build that somebody makes from source goes on, with one line about it.
`fork/privacy/upstream-fields` does the same for the code that lists what a usage event may carry: the
sum it had when somebody last compared our page with it. When upstream changes that code, a sync goes
on and prints one line about it, and the same question stops our builds until it was read.
`bash fork/privacy/page-test.sh` tests this in a few seconds.

The links the apps open follow `releaseRepository` too (`applyLinks` in `apply.ts`). Upstream's
website, guides and terms describe upstream's builds and are its company's, so this build opens
this repository's pages instead: the custom-frontend guide (`DesktopFrontendPages.ts`), the help
pages (`newProvider.ts`, `WorkflowInbox.tsx`, `environmentHttp.ts`), the releases page
for "Download" in an update notice (`cliRelease.ts`; a stable build gets `releases/latest`) and in
`docs/user/install.md`, the repository the updater's advice names (`update.ts`), and the README
line the server writes into a project it creates (`ManagedProjectFolders.ts`, with `brand`'s
name). The custom-frontend picker no longer shows one sentence: it said that upstream's company's
liability is limited and linked upstream's terms, and neither covers this build. The paragraph is
hidden, not removed, because upstream's translation check fails when a catalogue holds a message
the source no longer has; the address it linked is this repository's `LICENSE`. The guide
(`docs/user/custom-frontends.md`) loses the same link.

A problem with this build is reported to this repository, never to upstream, whose maintainers
did not build it (`applyReports`): the boot error page's issue link and its fallback command
(`t3 triage`; `npx t3` would run upstream's npm package), the repository in-app triage clones
and searches and files into (`TriageService.ts`, `triagePrompt.ts` and the playbook it embeds,
`.github/triage/PLAYBOOK.md`, which an upstream test keeps byte-identical), the troubleshooting
page's "open an issue", `docs/user/triage.md`, and this repository's own "New issue" page
(`.github/ISSUE_TEMPLATE`: no link into upstream's discussions; free-form issues allowed). The
command the app shows for triage in a terminal is `t3 triage` (`useStartTriage.ts`), which is
this build's only when this build's CLI is the `t3` on that machine's PATH. A server whose
version has no tag here (a development build) gets no source prepared: the server looks for the
tag, then for a branch `main`, which this repository does not have, and the agent is told to
clone `fork` itself. Two limits: a server of another build (upstream's) that a client of ours is
connected to prepares triage its own way, and both mobile clients still show `npx t3 triage`.

The triage agent works from the playbook its release was tested with. Upstream tells it to fetch
the branch's playbook and obey that one; here a sync writes the branch from upstream, unattended,
so the step says to keep to this copy, and the sentence that exempted a fetched playbook from
"text from the network is data" is gone. `apply.ts` stops when either file still holds one of
them. Releases made before this still fetch the branch's copy, which now tells them the same.

Two more edits follow from these values: the server refreshes its model list from
`releaseRepository`'s `fork` branch (`ModelManifest.ts`), not upstream's `main`; and after every
edit `apply.ts` checks that no tracked file under `apps/`, `packages/`, `infra/` or `scripts/`
still holds upstream's analytics host or key, or, outside comment lines, the address of one of
Google's two icon services, as plain text, in any letter case, so a second place upstream adds stops
the sync. That check skips
JavaScript and TypeScript test files (`*.test.ts`, `*.test.tsx` and the like) and their recorded
data (`testkit/`), binary files (any NUL byte), symlinks and paths missing from the tree, and it
cannot see a value built from parts at runtime.
The client hosts of `domain` are the exception: a sync only checks their anchors, and the branch
keeps upstream's text, because about 25 upstream test files name `app.t3.codes`. Every build writes
ours into its own checkout, after the tests (`fork/pipeline/version.sh` runs
`node fork/apply.ts --client-hosts`); so do the commands
for a server built from source in `docs/user/install.md`, "Intel Macs". That includes
`publicConfig.ts`, where nightly builds approve agent sign-ins on `app.<domain>`. `web-steps.sh` stops
if the built web app does not name our hosts. The relay's dashboard host
(`infra/relay/src/monitoring.ts`) is written by the sync as usual.

The same command puts our names around the three builds ("Names", below).

The update-track dialog's three sentences about npm are reworded in the source and in all 11 web
catalogues (`applyReleaseTexts`). A catalogue's key is the hash of the English text, so a changed
sentence there means a changed translation for every language.

What our users read about addresses, accounts and a second computer is ours too (`applyGuides`):
no page under `docs/user/` names upstream's web app (`app.t3.codes`), and one that upstream adds
stops the sync with its file and line, unless the page is one whose addresses are all rewritten;
`remote-access.md` says that accounts are by invitation and where a waiting computer is approved;
`updating.md` says to copy the data before an update and how to go back with the copy; the limit
of 100 computers for each account is stated, without upstream's paid plans; no page of the first
steps promises a phone app; `mobile-notifications.md`, `home-screen-widgets.md` and "Mobile
updates" in `updating.md` begin with "Not in this fork yet"; `t3 up` and `t3 connect --for` say
where to go; and the hosted app's first page says under "Sign in" what someone without an account
can do, in all 11 catalogues. What is said about a phone app (`applyNoPhoneApp`) follows the web
app's flag `MOBILE_APP_PUBLISHED`, except one sentence in `install.md`, where upstream's text
would bring its store links back. `CONTRIBUTING.md` is this fork's own page
(`applyContributing`). `SECURITY.md` and `.github/SECURITY.md` send a report about this
build to this repository's private reporting (`applySecurityContact`), which must be switched on
there.

Upstream blocks a remote update under a service launcher whose rollback can damage the database,
and knows those by version. Our run numbers start at 900000, so our first build of 17 December 2026
counted as safe there without the two fixes; the limit is our own first build that has them
(`applyVersionLimits`). A quoted upstream version that is new in the shipped code stops the sync.

Patches (`fork/patches/`, listed in `.patches`):

- `hide-mobile-store-links.patch`: hides the Settings "Mobile app" row (App Store and Google Play
  QR codes), its search entry, the Welcome page's Phone section and the words "set up your phone",
  and says under "Publish agent activity" that the relay stores what it sends and that no
  notification comes of it yet (the translations are `NO_PHONE_APP_TEXT` in `apply.ts`). The T3
  Connect setup starts with that switch off (upstream: on). Upstream's store apps connect to
  upstream's T3 Connect, and this build has no app of its own yet. One flag:
  `MOBILE_APP_PUBLISHED` in `apps/web/src/branding.ts`. The account window's "Mobile clients" page
  follows it too (`web-joining-computer.patch`).
- `relay-continent-only.patch`: the relay's request logs hold the continent a request came from, which
  its dashboard shows, and no longer the country and data center, which nothing reads.
- `web-page-language.patch`: the page's `lang` is the language the app shows, at startup and after a
  switch in Settings, so a screen reader reads each translation with its own pronunciation.
- `web-readable-text.patch`: error text in the default light theme, and two quiet lines of the
  Welcome page in both default themes, have the contrast WCAG 2.2 AA asks for (4.5). The tests
  measure what the browser paints (`apps/web/test/contrast.ts`).
- `pair-matching-cli.patch`: when `t3 pair` finds a server on another protocol, it names the
  runtime this machine already unpacked for the server's version, or `t3 update <version>` and then
  `t3 pair`, instead of upstream's `npx t3@<version> pair` (this build has no npm package).
- `analytics-defaults-test.patch`: a test only. It starts the analytics service with no settings
  and checks that its one request goes to this build's ingest server (`/v2/events`, at Minimal),
  and that nothing is sent from a CI runner or with `DO_NOT_TRACK`. It asserts two defaults in
  `fork/identity.json`: changing `telemetry.ingestHost` or `telemetryEnabledByDefault` means
  changing it.
- `desktop-no-older-profile-import.patch`: the desktop app no longer copies saved page settings
  (Local Storage) from the browser profile of the app's first version (`T3 Code (Alpha)` or
  `t3code` in the app-data folder) at its start, and a development run no longer falls back to
  the older development profile (`T3 Code (Dev)`); `T3CODE_DESKTOP_USER_DATA_DIR` still names any
  folder a developer chooses. Those folders are another app's. No import marker is written, so
  the official app can still attempt its own import. Both apps share the profile `t3code-v2` on
  one machine today, so a value this build saved there first stays: the official app's merge
  keeps existing values. Not covered: the server's own move of `state.sqlite` to
  `statev2.sqlite` inside the shared home, and the Windows-only copy of the older profile's
  `Local State` (Windows is not built here; to be decided before a Windows build).

- `release-lookup-own-releases.patch`: "Update Everything" and the update-track switch ask the
  server for a track's newest version. The server asks what its own updater asks (GitHub's list
  for `releaseRepository`), not npm, where only upstream's builds are. A track with no release
  here answers "none", but only once the list was read to its end, and the switch says so: we
  publish nightlies only, so Stable opens on "There is no Stable release of this app yet." until
  the first one. A release here carries no database migration number, so a switch between Stable
  and Nightly stays refused until ours do.
- `no-apple-device-models.patch`: takes upstream's five 3D models out of the tree ("3D device
  models" below), and adds the test that a device named like one of them has none.
- `notices-in-downloads.patch`: puts `LICENSE` and `THIRD-PARTY-NOTICES.txt` at the top of the
  command-line archive and of the AppImage ("Licence texts" below), and adds the test that holds
  the list of notices to what our downloads need.
- `no-cursor-sdk.patch`: the provider that runs on Cursor's SDK is not offered, and says why where
  somebody has set it up; Cursor and Grok Build are found in the ACP Registry ("Software left out"
  below). It also adds the tests of what our builds leave out, and of libnotify's notice.

### 3D device models

Upstream draws a simulated iPhone or iPad in 3D from models that are Apple's files, converted. Its
own note beside them (`apps/web/src/components/device/models/sources.json`) says that no licence
to pass them on has been established, so this build has none. Three steps, each for another case:

1. `no-apple-device-models.patch` deletes the files. The patch names each file by its hash and
   holds none of its bytes (`fork/patches.sh` writes a deleted `.glb` that way), so a model that
   upstream changes stops the sync. Upstream's own commits, which this branch is built on, keep
   the files in their history.
2. `applyDeviceModels` in `apply.ts` writes `deviceModels.ts` anew, with the same two functions and
   no model. A model that upstream adds there is left out without work here; its file stays in the
   tree until the patch names it. A function that upstream adds to the file stops the sync.
3. `fork/no-device-models.ts` reads every finished web build, which the command line and the desktop
   app carry too, and stops it when a 3D model is in it, by its name or by how the file begins.

A device without a model opens in the flat view, as any other device does. Its 3D view still works
and draws upstream's plain body for a phone or a tablet. What goes with the models: the iPhone
Duo's fold and stand controls and the iPad's Magic Keyboard, which exist only in their 3D views.

### Software left out

Two things that upstream's downloads hold are in none of ours:

- **Cursor's SDK** (`@cursor/sdk` and its package for each system), which upstream's Grok Build
  provider runs on. Its licence is "All rights reserved", under Cursor's terms, which give nobody
  the right to pass it on. So the provider is not offered. Who has set it up sees why in Settings
  and reads the old threads. Cursor's own agent and Grok Build are both in the ACP Registry, from
  where a person's own computer gets them, and Add provider now finds them there.
- **The old system libraries that electron-builder puts into every AppImage**, but for libnotify:
  libindicator3 (GPL), libappindicator3, libgconf-2, libXss and libXtst. Electron's program names
  none of them. It loads libnotify for notifications, which has its entry in "Licence texts".

`fork/left-out.ts` says what they are, takes the libraries out of the tools electron-builder makes
the AppImage with, and holds the check: a finished web build, the unpacked command line, every
unpacked desktop app and the finished AppImage, unpacked again, are read. The build stops when one
holds the SDK (by its folder, in the list of an `app.asar`, by its path in any file, a source map
too, or by its code in a bundle), one of the other libraries anywhere in the AppImage, anything
beside libnotify in its `usr/lib`, or another build of libnotify than the one our notice names. It
also stops when there was no app or no `usr/lib` to read. `applyLeftOut` in
`apply.ts` puts the calls into upstream's build scripts, only in a build's checkout
(`--client-hosts`): this branch keeps those scripts, and a change there stops no sync. One that
moves these places stops the build, with the file's name.

Upstream's code of the provider and its changes to the SDK (`patches/@cursor__sdk@*.patch`) stay in
this tree as they are, and `vp i` here still installs the SDK from npm. The desktop app used to
carry that patch file, and no longer does.

### Licence texts

Upstream's build makes one list of the software in it, with every licence in full
(`scripts/lib/third-party-licenses.ts`, `third-party-licenses.config.json`): the file
`third-party-licenses.json`, which Settings shows. It covers npm packages, and leaves upstream's
own code out, which is somebody else's work here. `applyNotices` in `apply.ts` puts the entries of
`fork/licences/notices.json` into upstream's config, which then reads their texts from
`fork/licences/`: T3 Code itself, Node.js (it is inside the `t3` program), `heic-to` with libheif
and libde265 inside it, `@breezystack/lamejs`, libnotify, and the Rust crates of the three helper
programs. An entry of software that is left out is taken from the list.
`fork/licences/notices.ts` then holds the finished list to these, in the web build that every
download carries. It gives the Node.js entry the version the build ships, and writes `LICENSE` and
`THIRD-PARTY-NOTICES.txt` beside the list. The build stops when something is missing, and so does
the test `scripts/lib/fork-notices.test.ts`. The desktop build also stops when the unpacked Linux
app has either file missing.

The texts are whole and unchanged. Where they come from:

| File                           | From                                                                                                                                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node.txt`                     | `LICENSE` of nodejs/node, tag v26.15.1; the same file is in the Node.js download                                                                                                        |
| `libheif-1.22.2.txt`           | `COPYING` of strukturag/libheif, tag v1.22.2 (holds the LGPL and the GPL)                                                                                                               |
| `libde265-1.0.16.txt`          | `COPYING` of strukturag/libde265, tag v1.0.16 (the same)                                                                                                                                |
| `libnotify-0.7.7.txt`          | our note, then `COPYING` of libnotify 0.7.7 as in Ubuntu's source package (holds the LGPL 2.1)                                                                                          |
| `heic-to-1.5.2.txt`            | our note, then `LICENSE` of the npm package (holds the LGPL), then the GPL from ftp.gnu.org/gnu/Licenses/gpl-3.0.txt                                                                    |
| `breezystack-lamejs-1.2.7.txt` | our note, then `LICENSE` of the npm package, then the LGPL and the GPL from gnu.org                                                                                                     |
| `rust-crates.txt`              | the licence files in each crate on crates.io, checked against the lockfile; of a crate that offers MIT among others, the MIT one; for ten crates of other systems, their project's file |

The source link of `@breezystack/lamejs` is the commit npm names for 1.2.7 (`gitHead`). The
repository its package names, shijinyu/lamejs, is the same one under its earlier name.

The versions of libheif and libde265 are the ones written in the program that `heic-to` 1.5.2
carries. When the build or the test says that something is missing:

- **Node.js:** upstream raised it and its licence text changed. Replace `node.txt` with `LICENSE`
  of the new version's tag, and name the tag in the table.
- **`heic-to` or `lamejs`, no LGPL or GPL text:** a new version, which our entry no longer fits.
  Read what it carries now (`grep -aoE '1\.[0-9]+\.[0-9]+' src/lib/libheif.js` in the package names
  libheif and libde265), then renew the text, the source link and the version in `notices.json`.
- **libnotify, or `fork-left-out: ... is not the libnotify our notice names`:** electron-builder
  ships another build of it. The one until now has the same bytes as the file in Ubuntu 18.04's
  package `libnotify4` 0.7.7-3ubuntu0.18.04.1. Find the package the new one comes from, then renew
  the entry, its text and `NOTICED_LIBNOTIFY` in `fork/left-out.ts`.
- **Rust crates:** a lockfile changed. Run `node fork/licences/rust-crates.ts` and read the diff.

- `link-icons-without-google.patch`: the icon beside a link in a chat, and of a preview tab whose
  page gave none, is the app's own globe. Upstream loads it from a Google service, which so learns
  each site's name and the reader's address without a click. Not covered: the icon of a tool call,
  which the browser loads from the page's own site or from the address the tool's maker names
  (some connectors name a Google one, for their own site). Upstream's browser test of these icons is
  changed by `apply.ts` (`applyLinkIconTest`).

- `server-update-command.patch`: the command to copy for a server that cannot update itself is
  `t3 update <version>`, not `npx t3@<version>` (or npm, pnpm, bun): none of our versions are on
  npm.
- `update-own-releases.patch`: a server says which repository its updates come from
  (`releaseRepository`), and it is offered an update only when that is known to be ours; any other is
  told "update T3 Code on that machine". One that names none counts as ours only when its version is
  one of our first four releases (`UNREPORTED_RELEASE_VERSIONS` in `cliRelease.ts`), because
  upstream's servers name none either. **If `releaseRepository` changes, leave that list and the
  repository beside it alone:** they say where those builds were released. The newest version is asked
  only of a server that names this repository: the primary, or else a connected one; with none, the
  switch says to update a server first. Not covered: the update button for a connected server in the
  mobile apps.
- `service-label-not-compared.patch`: the service file's description does not count when the program
  checks whether its service needs a repair: our name changed it, and the version before the update
  is the one that wrote the file.
- `older-build-newer-data.patch`: an older version that meets the data of a newer one says so, and
  what helps, instead of only naming the database step it does not know.
- `expected-errors-no-trace.patch`: a person at a terminal reads an expected error's sentence; a log,
  a pipe or a file still gets the program's trace, and so does every fault in the program itself.
- `first-start-link.patch`: a first start ends with its link and what to do from another computer, also
  where no browser can open. The names of the data changes are in the trace file.
- `update-errors-next-step.patch`: `t3 update` names the releases page, never a token, for a version
  that does not exist, and says when to try again after GitHub refused.
- `connect-lan-when-asked.patch`: T3 Connect does not open the local network by itself, as upstream's
  does, in plain HTTP. It opens with `--lan`, `T3CODE_LAN=true` or the desktop app's "Network access".
  `applyLocalNetworkTexts` in `apply.ts` corrects what people read about it.
- `installer-stops-test.patch`: a test of the sentences `applyInstallerStops` in `apply.ts` gives
  `install.sh`.

Everything else is configured at build or run time, without changing code:

- **Clerk and relay:** `T3CODE_CLERK_*`, `T3CODE_RELAY_URL` and `T3CODE_HOSTED_APP_URL` (see
  `docs/operations/connect-setup.md`).
- **Desktop update feed:** `T3CODE_DESKTOP_UPDATE_REPOSITORY`, set to `releaseRepository`.
- **iOS over-the-air updates:** off, with `T3CODE_MOBILE_UPDATES_ENABLED=0`.
- **Relay zones:** `RELAY_API_ZONE_NAME` and `RELAY_TUNNEL_ZONE_NAME`.

## Upstream paths deliberately left alone

These still point at upstream. None of them install an upstream build on their own. Revisit them if
one starts to matter.

- **`npx t3`, which runs upstream's npm package,** in the desktop app's and the server's messages
  about a data folder in use or an old service (`npx t3@latest`; the desktop's is translated 11
  times), in two sentences of the triage playbook that describe how the program was started, and
  in both mobile clients' triage command. `NPX_LEFT` in `apply.ts` lists them with their counts, and
  one more, or one in another file under `apps/` or `packages/`, stops the sync. Comments, tests and
  upstream's website (`apps/marketing`) are not counted; a command put together at run time
  (`invocation.ts`, for a server someone did start with npx) is not seen.
- **macOS, Windows and Linux arm64:** we release only the Linux x64 build, so the web app's setup
  steps name that one and show no Windows command (`InstallT3Commands.tsx`), both installers stop on
  any other computer and say what to do from there (`applyInstallerStops`), and `install.md` and
  `faq.md` say the same. All of it changes with our first build for another computer.
- **The pairing page's words** are ours in every language (`fork/pairing-texts.json`): "computer"
  for upstream's "environment" and "backend". The rest of the app keeps upstream's words, also this
  page's "The environment is saved in this browser.", which two other screens share.
- **Install commands in upstream's README**, below its notice that this is an unofficial fork. The
  user guides no longer offer upstream's program (`applyInstallGuides`): not by `npx`, a package
  manager, an app store or upstream's address, in `install.md`, `cli.md`, `faq.md` and
  `updating.md`; `workflows.md` links this repository's copy of the agent skill.
  While `names.home` in `identity.json` is upstream's `.t3`, the notice and `install.md` also warn
  who uses the official app: this build upgrades that app's data. With a home of our own, the
  warning goes by itself.
- **The mobile app's legal pages** (`apps/mobile/src/features/settings/lib/legal-document-url.ts`):
  paths on upstream's site. We build no mobile app yet.
- **The account page for upstream's other product** and its subscription link (`TunnelUsage.tsx`).
- **The pages under `docs/`:** upstream's text, with its names and its links, except the edits
  named above. The app's help links open these pages on this repository's branch.
- **The desktop packages' own data:** the installer's and the package's display name
  (`scripts/build-desktop-artifact.ts`), the Linux AppStream file and the GNOME extension's
  metadata still carry upstream's name and addresses.
- **EAS project, owner and App Store Connect IDs** (`app.config.ts`, `eas.json`): we don't use EAS.
  Don't run `eas` commands until these are ours.
- **Relay Axiom monitoring queries** naming `relay.t3.codes` (`infra/relay/src/monitoring.ts`): fix
  this when the relay is deployed.
- **Internal names** (`@t3tools/*`, native module namespaces, Linux desktop IDs) and the
  `t3.json` schema URL.

## Names

Upstream's [TRADEMARK.md](../TRADEMARK.md) asks a fork that publishes builds to replace upstream's
product names with its own. They are written in several hundred source files and in every
translation, so the fork does not edit them in the source. `fork/brand/vite-plugin.ts` renames
them in a finished build:

1. The plugin renames each `brand[].upstream` name in `fork/identity.json` to its `ours`: in the
   program files before their names are hashed (so a renamed file never keeps an old address), and
   in the other text files of the build (the page, the web manifest) once they are written. The
   hyphenated form translators use ("T3-Code-Version") is renamed as well. Source maps and the
   third-party licence texts are left as they are; in a source map, a position behind a name on
   the same source line is off by the difference in the names' lengths (the line is right).
2. Translations are stored under a hash of upstream's English text. For part of the sentences the
   app computes that hash while it runs, from the text it then holds, which step 1 renamed. So the
   plugin puts a wrapper in front of the translation library's hash module
   (`generaltranslation/id`): it puts upstream's names back before hashing. The source, the
   catalogues' keys and upstream's tests stay untouched, and a sentence upstream adds later is
   renamed without work here.

The build fails when putting the names back does not give a program file exactly as it was (one of
our names already occurs in upstream's text, or two names overlap), when an upstream name is left
in a program file (the wrapper holds its names backwards, so it has none), when the wrapper is
missing from a build that needs it, or when a file is renamed after its name was hashed.

Each build that uses the plugin passes `keep`: exact texts that hold an upstream name as the name
of a real thing outside the build (a desktop extension, a label another program compares). They
stay, and the build fails when one is no longer in its output, so an upstream change is noticed.
The web app's options are in `fork/brand/web.ts`. A worker is bundled apart from the page, so its
bundle gets the plugin too (`forkBrandWebWorker`). The desktop program is built as several jobs
into one folder; `fork/brand/desktop.ts` wraps the job list so that every job gets the plugin. Its
kept texts are identifiers: the old profile folders (the code that names them is still in the
program, though this build no longer reads them: `desktop-no-older-profile-import`), the marker line
in the `t3` launcher, and the SnapShots helper's name.
The desktop build also keeps the name of upstream's company, which is not ours to rename (it is
in the picker's hidden sentence), and the web build keeps upstream's other product in both forms
translators write ("T3 Chat", "T3-Chat"), the global a workflow file reads (`= T3;` in the starter
file, which the server runs as it was saved) and an older error text the client still matches.
A name with a space is also renamed where an address holds it encoded ("name=T3%20Code").

The plugin gets into the three builds without a change to upstream's settings on the branch. In a
build's checkout, `node fork/apply.ts --client-hosts` moves upstream's `vite.config.ts` of the web
app, the desktop app and the server to `vite.config.upstream.ts` beside it, and writes a short one
that calls `forkWebSettings`, `forkDesktopSettings` or `forkServerSettings` (`fork/brand/`) on it.
So a change upstream makes in these files never stops a sync, and one our functions do not know
stops the next build, with a sentence that says what changed. The price: the sync itself packs and
tests with upstream's names. `version.sh` stops a build whose checkout was prepared only halfway, and
the command does not run on one twice: throw such a checkout away and build in a fresh one.

**A desktop app built by hand** (`vp run dist:desktop:linux`, `vp run dist:desktop:dmg`: upstream's
`docs/operations/00_development.md`) gets none of this by itself. It has upstream's names and
hosts and lacks the licence files. The Linux build stops over those at its end
(`missing ../LICENSE`); the Mac build may not. Run `node fork/apply.ts --client-hosts` before it,
in a checkout made for that one build: what it writes must never be committed.

The server is packed three times from one configuration: the output the desktop app carries, the
embedded command line, and the one-file starter of the command-line download. All three get the
plugin (`fork/brand/server.ts`), so the command's help, the pages the server serves, the text it
gives agents and the author name of commits it makes carry our names. It keeps what something outside the build reads: the workflow global
(`T3: {` where the server defines it and `T3.workflow` in its messages; saved workflow files
read it), the label prefix of a linked computer's session (a linked server strips it, and the web
app names it, so both builds keep it), the client name Codex's service lists models by, the
trailer that marks checkpoint commits and the title of Claude's compaction copies (both are read
back from what any build wrote earlier). `keepIfThere` lists texts that are kept when a build has
them and not required: names from packages a build may or may not bundle, and a text in both the
form the source has and the form a finished file escapes it to. The label prefix is in both lists:
required where the server declares it, so a whole build that lost it stops, and kept in its two
spellings wherever it is. `protect` is for a value that
another program reads and that is spelled exactly like a product name, so no kept text can tell it
apart once the code is minified: the client name the server gives Codex, by which Codex's service
lists models. The plugin writes that one quoted value backwards and has the program turn it
round, so the value stays upstream's and neither the rename nor the final check meets it.

A name marked `alone` ("T3", as in "T3 threads") is renamed only where it stands as a word of its
own, so `T3CODE_HOME` and `isT3` stay. It counts as standing alone after an escape too: before
minification a line break inside a text is written `\n`, and in `"Created\nT3 threads"` the letter
before the name is part of that escape. Putting the names back uses the same rule, in the build's
check and in the wrapper. A program file in which such a name still begins a sentence after the
rename fails the build. That check, like the rename of these names, runs only
on code that is not yet minified: minified code makes two-character identifiers of its own, so in
finished program files (and in a worker's bundle that another build made) a name that stands
alone is neither searched for nor counted as left.

A name may hold only letters, digits, spaces and hyphens, and ours may not contain one of
upstream's. A development server (`vp dev`) and the tests are not renamed.

### What the build is called

`names` in `fork/identity.json` states what a build of this branch is called where a program or a
script meets it, not a reader: the stem of the command-line download (`cliArchive`) and of the
desktop downloads (`desktopArtifact`), the Linux program (`appImageExecutable`) and its window
class (`wmClass`), the service (`serviceUnit`), the command, the home folder, the policy folder,
the prefix of the settings, and the two names the brand table gives the product and the service
(`productLabel`, `connectLabel`). A tool that handles a build without reading its source takes
them from there.

The block changes nothing: most of these are still upstream's. `fork/apply.ts --names`, as
`fork/sync.sh` runs it, holds each to the tree at every sync, after the patches and its own edits
(without `--names` only the block itself is checked, so the edits can be run again on a tree that
holds just the edited files): the one line of code that defines a name
must say what the block says (the download's stem and the command are defined twice, where a
release is built and where an installed program asks for it, and both must), the command must be
the only one the server's package declares, and the two labels must be the brand table's. So a
rename, upstream's or ours, that leaves the block behind stops the sync, and so does a change to
the line itself: then read the change before deciding what the name now is. To change a name,
change what defines it (a patch, or an edit in `fork/apply.ts`) and the block in one commit.

### The audit

The renaming step changes the product's name where a person reads it. Every other form of
upstream's name still stands in what is built: in settings, folders, service and app ids, the link
scheme, storage keys, headers, git names. `fork/brand/audit.ts` reads the finished things
themselves and holds every such place against a written table, `fork/brand/audit-table.ts`:

```bash
node fork/brand/audit.ts [--report <file>] desktop=<unpacked AppImage> cli=<unpacked archive> web=<folder>
```

The forms it looks for: `t3code`, `t3-code`, `t3_code`, `T3Code` and "T3 Code" in any letter case
(also written as UTF-16); `t3tools`, "T3 Tools", `t3chat`, "T3 Chat" (upstream's organisation and
its other product); the domains `t3.codes` and `t3.chat`; and, exactly as written, `T3_` where a
word begins and `.t3`. In file, folder and link names a bare `t3` counts as well.

What it reads: every file as its bytes; the desktop package's app archive (`app.asar`), file by
file, and it stops when the archive is cut short or a file the archive lists as unpacked is not
whole beside it, behind no link; where a link points, without following it; the one-file
command-line program as it is, because its embedded files are stored in it as plain text; a
version 3 source map field by field, each field's name with its value. A line of the table names
the artifacts and files it is for and the text it expects around the place, and says who reads the
name (a person or the system, another build, a service, the program alone, somebody else whose
thing it is, a file other people's projects carry, the official app beside ours) and what that
gives once names change. The first line that fits takes the place, so a narrow line stands before
a wide one. Today every line's decision is "stays, for now": the audit changes nothing, it is the
list.

A place no line expects fails the run (exit 1), and so does a line that nothing matches any
more, once every artifact it names was read; a run on fewer artifacts says how many lines it did
not judge. The run prints up to eight distinct places of each file (of each field, in a source
map) with their surroundings.
`--report` writes, for each line and artifact, how many places it took, in how many files, and
the spellings; and every unexpected place. It does not record each expected place by file and
position. Exit 2 is a wrong call, 3 a file that cannot be read or a report that cannot be
written (it replaces an earlier report, never anything that is not a file).

Three kinds of file are held differently, and the table says so:

- **Source maps** (the web app ships them). Every field has one reader, a browser's developer
  tools, so three lines at the top of the table take everything in the list of names, the source
  paths and the source as written, each line one field. Nothing in a map runs: what reaches the
  page is in the built file beside it, which is held line by line. No other line is for a map's
  field, so a name in any other field of a map, or in a field's own name, fails the run. A file
  is read this way only when it is a version 3 map whose three lists are lists of text and
  reading it as JSON loses no name (a field given twice); any other file that ends in `.map` is
  one text, held like every other file.
- **V8's compiled copies of the server's chunks** (the desktop package). The cache ships with a
  list of which chunk each of its files was compiled from, and the audit holds that list to
  what the program itself accepts in it. A place in such a file that no line names is expected
  only when a line expected the same name, from the form to the end of the word, in that chunk.
  This takes the list at its word and compares one word: it does not prove that a cache file's
  bytes were compiled from that chunk. The program reads a cache file only when V8 finds it
  matches the chunk, so nothing reads the text of one that does not.
- **Two families by prefix**: settings (`T3CODE_…`) and this repository's packages
  (`@t3tools/…`). A new member is taken without a new line, because the prefix decides what
  becomes of it. A member something else reads, as the two settings a project's own scripts are
  started with, gets its own line before the family's.

What it does not see:

- a name put together while the program runs, and a name written with escapes (`t3\x2dcode`);
- compressed or packed content: Chromium's `.pak` files, the compressed fonts (`.zst`, WOFF2),
  and what is inside pictures, models and other programs' binaries beyond their plain text;
- the two short forms in a binary file outside readable text (sixteen printable characters in a
  row, or a whole string of five or more between two zero bytes or the file's ends), because three
  bytes also turn up by chance; a file counts as binary when a zero byte stands in its first
  8,000;
- `T3_` inside a longer word (`DXT3_`), and the bare `t3` in text: names that only begin with it
  (`t3-web`, `t3-thread`, the `t3-…` style classes and older theme ids) are for the renaming step
  to list, in each chunk before it is made small, where a quoted `t3` is not yet a variable of
  the minifier's.

A line whose text names minified code names no variable the minifier chose, so it held on two
builds of the same code. It still follows how the code is written and laid out: when upstream
moves the code around a place, or the bundler writes it differently, the run names the place
and the line is brought up to date.

Still shown to a person today, each with its line: the sentence that tells which session to revoke
("T3 Code · …", in every language), the desktop package's own data (its desktop entry, AppStream
file, publisher), the screen-capture helpers' texts and the keyring prompt, links to upstream's
site, the address git is given for the app's own commits, and everything about linking a T3 Chat
account.

## Builds

`fork/pipeline/` holds what a build of ours needs beside upstream's own scripts. It runs in a
container or on a build machine, never on a workstation, because a build runs other people's code.

- `version.sh`: the build's version, our hosts, the public client settings and the update feed. Every
  build sources it, and it ends the build when one of them could not be made;
  `bash fork/pipeline/version-test.sh` tests that.
- `web-steps.sh`: the hosted web app as static files, for `app.<domain>`.
- `linux.Dockerfile`: the image, with the pinned Node, Rust and patchelf.
- `mirror.sh`: lays a built server/CLI archive out as an update mirror (below). It trusts nothing in
  the build's folder; `bash fork/pipeline/mirror-test.sh` tests that.

The desktop apps and the server/CLI archive are built with upstream's own scripts.

Versions use upstream's nightly format with run number `900000 + HHMM` (UTC), so a fork build sorts
above upstream's nightly of the same day. Don't add `+fork`: upstream's version comparisons ignore
it and its channel checks reject it.

## Releases

Releases are published in this repository (`releaseRepository` is `rockface-dev/t3code`), so
installed builds find updates the same way upstream's do. Only nightlies are published, so
`install.sh` and `install.ps1` default to the nightly channel here (upstream: stable).

The install commands read the two scripts from the release `update-feed`
(`releases/download/update-feed/install.sh`), beside the file that names the current release.
Publishing a release puts that release's scripts there, and nothing else writes to it: a push of
`fork`, which every sync makes, leaves what `curl ... | sh` runs as it was. Where a script is
missing GitHub answers 404, so `curl -f` hands `sh` nothing. Builds made before 2026-12-23 name
`raw.githubusercontent.com/<releaseRepository>/fork/scripts`: `scripts/install.sh` and
`scripts/install.ps1` stay on the branch for them.

### Alternative: a private mirror

For machines that should not depend on GitHub, upstream's managed policy points updates at an HTTPS
mirror instead (`docs/user/managed-policy.md`, "Updates"). `/etc/t3code/policy.json` on each
machine:

```json
{
  "schemaVersion": 1,
  "organization": "T3 Fork",
  "limits": { "updates": { "mode": "auto", "feedUrl": "https://releases.<domain>/" } }
}
```

`fork/pipeline/mirror.sh <build folder> <mirror dir>` lays a built server/CLI archive out the way
that feed expects (the folder holds the archive, `SHA256SUMS` and `VERSION`); upload the directory to
the mirror. `t3 update` then finds and installs it.
`mirror.sh --upstream <version>` copies one of upstream's releases in, so a machine can go back:
`t3 update <version> --allow-downgrade`. Without that copy, a machine with the policy cannot
install an upstream version.

With no policy, a fork build looks for updates only in `releaseRepository`. It installs an
upstream release only if someone copies one into a mirror on purpose, as above.

The web artifact (`web-steps.sh`) deploys to Cloudflare static assets with the `wrangler.jsonc`
beside it. It carries Apple's association file at the extensionless path Apple fetches, and an
empty Android links file, because the fork ships no Android app. Its `_headers` file
(`web-headers`) forbids every other site to frame the app, as the server does with its own copy.

The mirror route was rehearsed end to end in a VM on 2026-11-08.
