// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Plain Node tooling run by fork/sync.sh before install: no Effect runtime, only built-ins.
// Writes fork/identity.json into a fresh upstream checkout: `node fork/apply.ts [--check]`.
// Every edit asserts the upstream text it replaces, so an upstream rename fails the sync instead
// of shipping upstream's value. Edits are staged in memory and written only when every anchor
// matched, so a failed run leaves the tree untouched. `--check` stages everything, writes nothing.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const UPSTREAM = {
  domain: "t3.codes",
  repository: "pingdotgg/t3code",
  desktopAppId: "com.t3tools.t3code",
  bundleIdentifier: "com.t3tools.t3code",
  appleTeamId: "ARK85ZXQ4Z",
  telemetryHost: "ingest.t3.codes",
  telemetryKey: "phc_XOWci4oZP4VvLiEyrFqkFjP4CZn55mjYYBMREK5Wd6m",
} as const;

interface Identity {
  readonly domain: string;
  readonly releaseRepository: string;
  readonly installScriptBaseUrl: string;
  readonly telemetryEnabledByDefault: boolean;
  /**
   * Where this build's analytics go: our own ingest server and the public key it accepts, and the
   * page the app's "Privacy Policy" link opens, which must say who receives them.
   */
  readonly telemetry: {
    readonly ingestHost: string;
    readonly ingestKey: string;
    readonly privacyUrl: string;
  };
  readonly desktopAppId: string;
  readonly mobile: {
    readonly bundleIdentifier: string;
    readonly appleTeamId: string;
  };
  readonly relay: {
    readonly postgresClusterSize: string;
    readonly postgresReplicas: number;
    readonly hyperdriveOriginConnectionLimit: number;
  };
}

const checkOnly = process.argv.includes("--check");
// Only the client hosts, in a build checkout (fork/pipeline/version.sh); see applyClientHosts.
const clientHostsOnly = process.argv.includes("--client-hosts");
const root = NodeChildProcess.execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
const identity = JSON.parse(
  NodeFS.readFileSync(
    process.env.FORK_IDENTITY_FILE ?? NodePath.join(root, "fork/identity.json"),
    "utf8",
  ),
) as Identity;
const failures: string[] = [];
const staged = new Map<string, string>();

function read(file: string): string {
  return staged.get(file) ?? NodeFS.readFileSync(NodePath.join(root, file), "utf8");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Replace `find` in `file`, failing unless it matches exactly `count` times (or at least once for "some"). */
function edit(
  file: string,
  find: string | RegExp,
  replace: string | ((match: string, ...groups: string[]) => string),
  count: number | "some" = 1,
) {
  if (!staged.has(file) && !NodeFS.existsSync(NodePath.join(root, file))) {
    failures.push(`${file}: file is gone`);
    return;
  }
  const pattern =
    typeof find === "string"
      ? new RegExp(escapeRegExp(find), "g")
      : new RegExp(find.source, find.flags.includes("g") ? find.flags : `${find.flags}g`);
  const content = read(file);
  const matches = content.match(pattern)?.length ?? 0;
  if (count === "some" ? matches === 0 : matches !== count) {
    failures.push(
      `${file}: expected ${count === "some" ? "at least one match" : `${count} match(es)`} for ${pattern}, found ${matches}`,
    );
    return;
  }
  const next = content.replace(
    pattern,
    replace as (substring: string, ...args: unknown[]) => string,
  );
  if (next !== content) staged.set(file, next);
}

/** Swap `from` for `to` inside each anchor, so a value equal to upstream's still checks the anchor. */
function swapIn(
  file: string,
  anchor: string,
  from: string,
  to: string,
  count: number | "some" = 1,
) {
  edit(file, anchor, anchor.split(from).join(to), count);
}

/**
 * `  <name>: Config.String("<env>").pipe(Config.withDefault("<value>")),` as upstream's formatter
 * prints it (100 columns): one line when it fits, otherwise the default on a line of its own.
 */
function formattedDefault(name: string, env: string, value: string): string {
  const flat = `  ${name}: Config.String("${env}").pipe(Config.withDefault("${value}")),`;
  return flat.length <= 100
    ? flat
    : `  ${name}: Config.String("${env}").pipe(\n    Config.withDefault("${value}"),\n  ),`;
}

// Only the hosts the product needs at runtime. Upstream's docs, tests, marketing and help links
// keep naming t3.codes: rewriting them all made every sync churn files upstream edits daily.
// The client hosts are written only into a build's checkout, after the tests: about 25 upstream test
// files name app.t3.codes, so a sync checks these anchors and leaves upstream's text in the branch.
function applyClientHosts() {
  const domain = clientHostsOnly ? identity.domain : UPSTREAM.domain;
  const swap = (file: string, anchor: string, count?: number | "some") =>
    swapIn(file, anchor, UPSTREAM.domain, domain, count);
  swap("packages/shared/src/connectAuth.ts", 'DEFAULT_HOSTED_APP_URL = "https://app.t3.codes"');
  swap("packages/shared/src/providerAuthReturnUrl.ts", 'url.origin === "https://app.t3.codes"');
  // The iOS associated domains (passkeys, Sign in with Apple) derive from these.
  swap("apps/mobile/app.config.ts", 'relyingParty: "clerk.t3.codes"', 3);
  // Universal links for copied thread links; the hosted app's .well-known files must list the app.
  swap("apps/mobile/app.config.ts", 'const HOSTED_APP_HOST = "app.t3.codes";');
  // Nightly builds approve agent sign-ins on upstream's nightly app; ours serves one hosted app.
  const nightly = 'const NIGHTLY_HOSTED_APP_URL = "https://nightly.app.t3.codes";';
  const ours = `const NIGHTLY_HOSTED_APP_URL = "https://app.${domain}";`;
  const formatted = ours.length <= 100 ? ours : ours.replace(" = ", " =\n  ");
  edit(
    "apps/server/src/cloud/publicConfig.ts",
    nightly,
    domain === UPSTREAM.domain ? nightly : formatted,
  );
}

// The relay dashboard's "Connecting: where the time goes" chart matches the relay's own URL. The
// relay deploys from the branch itself, so this one is written there.
function applyRelayHost() {
  swapIn(
    "infra/relay/src/monitoring.ts",
    'url startswith "https://relay.t3.codes/v1/environments/"',
    UPSTREAM.domain,
    identity.domain,
  );
}

// Where installed clients look for server archives and desktop release pages.
function applyReleaseRepository() {
  const swap = (file: string, anchor: string, count?: number | "some") =>
    swapIn(file, anchor, UPSTREAM.repository, identity.releaseRepository, count);
  swap(
    "packages/shared/src/cliRelease.ts",
    `const CLI_RELEASE_REPOSITORY = "${UPSTREAM.repository}";`,
  );
  swap(
    "apps/web/src/components/desktopUpdate.logic.ts",
    `const DEFAULT_DESKTOP_RELEASE_REPOSITORY = "${UPSTREAM.repository}";`,
  );
  swap(
    "apps/desktop/src/app/DesktopStartupRecovery.ts",
    `const RELEASES_URL = "https://github.com/${UPSTREAM.repository}/releases";`,
  );
  // Tests that pin the release lookup to the repository above. check:changed runs a test only when
  // it or the file beside it changes, so these failed unseen until the files beside them changed.
  swap("apps/server/src/cli/update.test.ts", `"/repos/${UPSTREAM.repository}/releases"`);
  // The server refreshes its model list from this file at run time. Read from our pushed branch,
  // so an upstream edit reaches our users only after a sync passed its checks.
  swapIn(
    "apps/server/src/provider/ModelManifest.ts",
    `"https://raw.githubusercontent.com/${UPSTREAM.repository}/main/apps/server/src/provider/model-manifest.json"`,
    `${UPSTREAM.repository}/main/`,
    `${identity.releaseRepository}/fork/`,
  );
  swap("scripts/install.test.ts", `"/${UPSTREAM.repository}/releases/latest"`);
  swap("scripts/install.test.ts", `"/repos/${UPSTREAM.repository}/releases"`);
  // The mobile app's release checks read CLI_RELEASE_REPOSITORY too (found by a full test run).
  const mobileTest = "apps/mobile/src/features/settings/environment-maintenance.test.ts";
  swap(mobileTest, `tag:github.com,2008:https://github.com/${UPSTREAM.repository}/releases</id>`);
  swap(mobileTest, `        url === "https://github.com/${UPSTREAM.repository}/releases.atom"\n`);
  // The CLI installers look up releases in this repository (T3CODE_RELEASE_BASE_URL moves only
  // the downloads), so without this our tree's installer installs upstream's builds.
  swap("scripts/install.sh", `repo="${UPSTREAM.repository}"`);
  swap("scripts/install.ps1", `$repo = "${UPSTREAM.repository}"`);
  // Upstream's download page offers upstream's builds; ours are this repository's releases.
  const releases = `https://github.com/${identity.releaseRepository}/releases`;
  const download = `https://${UPSTREAM.domain}/download`;
  edit(
    "apps/web/src/branding.ts",
    `export const DESKTOP_DOWNLOAD_URL = "${download}";`,
    `export const DESKTOP_DOWNLOAD_URL = "${releases}";`,
  );
  edit(
    "apps/web/src/lib/bootError.ts",
    `const DOWNLOAD_URL = "${download}";`,
    `const DOWNLOAD_URL = "${releases}";`,
  );
  // The Intel-Mac section builds a server from source. A clone checks out our default branch.
  swap("docs/user/install.md", `git clone https://github.com/${UPSTREAM.repository}\n`);
  // ${repo} is the line above's value, and this repository has no main branch.
  edit(
    "scripts/install.sh",
    `Install the desktop app from ${download}, or run a server from source: https://github.com/\${repo}/blob/main/docs/user/install.md#intel-macs`,
    `Install the desktop app from https://github.com/\${repo}/releases, or run a server from source: https://github.com/\${repo}/blob/fork/docs/user/install.md#intel-macs`,
  );
  // Upstream's npm package `t3` installs upstream's builds, and none of ours are on npm: every
  // release of this repository is a self-contained archive, so a missing one points at our releases.
  edit(
    "scripts/install.sh",
    '; releases before the self-contained CLI can only be installed with \\`npm install -g t3@${version}\\`"',
    '; see https://github.com/${repo}/releases"',
  );
  edit(
    "scripts/install.ps1",
    "; releases before the self-contained CLI can only be installed with 'npm install -g t3@$version'\"",
    '; see https://github.com/$repo/releases"',
  );
  edit(
    "scripts/install.sh",
    'fail "unsupported operating system $(uname -s); use the desktop app or npm" ;;',
    'fail "unsupported operating system $(uname -s); use the desktop app" ;;',
  );
  // We publish nightlies only, and the app's install command names no channel, so upstream's default
  // (stable) finds nothing. Drop these edits with our first stable release.
  for (const script of ["scripts/install.sh", "scripts/install.ps1"]) {
    edit(
      script,
      "(default: stable; preview is a maintainers' test train)",
      "(default: nightly; preview is a maintainers' test train)",
    );
    edit(
      script,
      "T3CODE_CHANNEL=stable (the default) for",
      "T3CODE_CHANNEL=nightly (the default) for",
    );
  }
  edit(
    "scripts/install.sh",
    'channel="${T3CODE_CHANNEL:-stable}"',
    'channel="${T3CODE_CHANNEL:-nightly}"',
  );
  edit(
    "scripts/install.ps1",
    '{ $env:T3CODE_CHANNEL } else { "stable" }',
    '{ $env:T3CODE_CHANNEL } else { "nightly" }',
  );
  // `npx t3` runs upstream's npm package; the executable this check names is already standalone.
  edit(
    "apps/server/src/cli/install.ts",
    "because the path has % or non-ASCII characters. Keep using npx t3.`,",
    "because the path has % or non-ASCII characters. Run it by its full path instead.`,",
  );
}

// The copyable install commands, `<base>/install.sh` and `<base>/install.ps1`. Upstream's host
// serves upstream's installers. Until our domain serves ours, the base is the raw scripts on this
// repository's branch.
function applyInstallScriptBaseUrl() {
  const base = `https://${UPSTREAM.domain}`;
  const swap = (file: string, anchor: string, count?: number | "some") =>
    swapIn(file, anchor, base, identity.installScriptBaseUrl, count);
  const sh = `curl -fsSL ${base}/install.sh | sh`;
  const ps1 = `irm ${base}/install.ps1 | iex`;
  swap("apps/server/src/cli/install.ts", `? "${ps1}"`);
  swap("apps/server/src/cli/install.ts", `: "${sh}";`);
  swap(
    "apps/server/src/cloud/servicePreflight.ts",
    `curl -fsSL ${base}/install.sh | T3CODE_VERSION=\${version} sh`,
  );
  // The formatter wraps a call whose line passes 100 columns, and the sync checks formatting.
  const expectInstall = (host: string) => {
    const argument = `"curl -fsSL ${host}/install.sh | T3CODE_VERSION=9.8.7 sh"`;
    const line = `  expect(reason).toContain(${argument});`;
    return line.length <= 100
      ? `${line}\n`
      : `  expect(reason).toContain(\n    ${argument},\n  );\n`;
  };
  edit(
    "apps/server/src/cloud/servicePreflight.test.ts",
    expectInstall(base),
    expectInstall(identity.installScriptBaseUrl),
  );
  swap("apps/web/src/components/InstallT3Commands.tsx", `<CommandBlock command="${sh}" />`);
  // Our releases hold only the Linux x64 build, so the page names that and offers no Windows command.
  // Drop these two edits (and swap ps1 here again) with our first macOS and Windows releases.
  edit(
    "apps/web/src/components/InstallT3Commands.tsx",
    '<p className="text-xs text-muted-foreground">macOS, Linux</p>',
    '<p className="text-xs text-muted-foreground">Linux (x64)</p>',
  );
  edit(
    "apps/web/src/components/InstallT3Commands.tsx",
    `      <p className="text-xs text-muted-foreground">Windows (PowerShell)</p>
      <CommandBlock command="${ps1}" />
`,
    "",
  );
  // The SSH tunnel's remote script, when the remote host can't download the archive.
  swap("packages/ssh/src/tunnel.ts", `install t3 %s on it with ${base}/install.sh (`);
  swap("scripts/install.sh", `#   ${sh}\n`);
  swap("scripts/install.ps1", `#   ${ps1}\n`);
  // The page the installer's Intel-Mac message links to.
  swap("docs/user/install.md", `\n${sh}\n`);
  swap("docs/user/install.md", `\n${ps1}\n`);
}

// The desktop app bundles its server, so an environment variable can't be relied on there.
function applyTelemetryDefault() {
  const file = "apps/server/src/telemetry/AnalyticsService.ts";
  // Upstream: on unless the host is a CI runner. With telemetryEnabledByDefault false it is off
  // unless T3CODE_TELEMETRY_ENABLED says otherwise, and the CI helper's import goes with its only
  // use (an unused import fails upstream's lint).
  const ciDefault = "const enabledByDefault = !isCiEnvironment(hostEnvironment);";
  const ciImport =
    'import { isCiEnvironment, isDoNotTrackSet } from "@t3tools/shared/otelEnvironment";';
  edit(
    file,
    ciDefault,
    identity.telemetryEnabledByDefault ? ciDefault : "const enabledByDefault = false;",
  );
  edit(
    file,
    ciImport,
    identity.telemetryEnabledByDefault
      ? ciImport
      : 'import { isDoNotTrackSet } from "@t3tools/shared/otelEnvironment";',
  );
  // This build's own destination, never upstream's: our ingest server and the public key it
  // accepts (fork/identity.json "telemetry"). Both anchors are exact, so a rotated upstream key or
  // a moved host stops the sync instead of shipping upstream's value.
  const { ingestHost, ingestKey, privacyUrl } = identity.telemetry;
  // A lowercase DNS name (labels of 1 to 63, 253 in all) whose last label is letters only, so no
  // IP address; no port, no path.
  const dnsLabel = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";
  const dnsName = new RegExp(`^(?=.{4,253}$)(${dnsLabel}\\.)+[a-z]{2,63}$`);
  const hostOk =
    typeof ingestHost === "string" &&
    ingestHost.startsWith("https://") &&
    dnsName.test(ingestHost.slice("https://".length));
  const keyOk = typeof ingestKey === "string" && /^[A-Za-z0-9_-]+$/.test(ingestKey);
  const privacyOk =
    typeof privacyUrl === "string" &&
    /^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9./_-]*$/.test(privacyUrl) &&
    URL.canParse(privacyUrl);
  if (!hostOk) {
    failures.push("fork/identity.json: telemetry.ingestHost must be https://<dns name>, no path");
  }
  if (!keyOk) {
    failures.push("fork/identity.json: telemetry.ingestKey must be letters, digits, - or _");
  }
  if (!privacyOk) {
    failures.push("fork/identity.json: telemetry.privacyUrl must be a plain https:// address");
  }
  // The edits below write these values into source text, so none is made with a bad one.
  if (!hostOk || !keyOk || !privacyOk) return;
  edit(
    file,
    '\n  ingestKey: Config.String("T3CODE_TELEMETRY_KEY").pipe(\n    Config.withDefault("phc_XOWci4oZP4VvLiEyrFqkFjP4CZn55mjYYBMREK5Wd6m"),\n  ),\n',
    `\n${formattedDefault("ingestKey", "T3CODE_TELEMETRY_KEY", ingestKey)}\n`,
  );
  edit(
    file,
    '\n  ingestHost: Config.String("T3CODE_TELEMETRY_HOST").pipe(\n    Config.withDefault("https://ingest.t3.codes"),\n  ),\n',
    `\n${formattedDefault("ingestHost", "T3CODE_TELEMETRY_HOST", ingestHost)}\n`,
  );
  // The user-facing page says where usage events go, so it must name this build's server and who
  // runs it. The app's "Privacy Policy" link opens that page instead of upstream's policy, which
  // names upstream's company as the collector.
  edit(
    "docs/user/telemetry.md",
    "The server sends usage events to `ingest.t3.codes` under",
    `The server sends usage events to \`${ingestHost.slice("https://".length)}\`, a server run by this build's maintainers (github.com/${identity.releaseRepository}), not by T3 Tools, under`,
  );
  edit(
    "apps/web/src/legalLinks.ts",
    `export const PRIVACY_POLICY_URL = "https://${UPSTREAM.domain}/privacy-policy";`,
    // As upstream's formatter prints it: one line when it fits in 100 columns.
    `export const PRIVACY_POLICY_URL = "${privacyUrl}";`.length <= 100
      ? `export const PRIVACY_POLICY_URL = "${privacyUrl}";`
      : `export const PRIVACY_POLICY_URL =\n  "${privacyUrl}";`,
  );
}

function applyAppIdentity() {
  const { mobile } = identity;
  swapIn(
    "scripts/build-desktop-artifact.ts",
    `const DESKTOP_APP_ID = "${UPSTREAM.desktopAppId}";`,
    UPSTREAM.desktopAppId,
    identity.desktopAppId,
  );
  edit(
    "scripts/build-desktop-artifact.test.ts",
    new RegExp(`(?<=[".])${escapeRegExp(UPSTREAM.desktopAppId)}(?=["<.])`),
    identity.desktopAppId,
    "some",
  );
  // The same IDs written as regular expressions, with escaped dots.
  edit(
    "scripts/build-desktop-artifact.test.ts",
    escapeRegExp(UPSTREAM.desktopAppId),
    escapeRegExp(identity.desktopAppId),
    "some",
  );
  swapIn(
    "apps/desktop/src/app/DesktopEnvironment.ts",
    `isDevelopment ? "${UPSTREAM.desktopAppId}.dev" : "${UPSTREAM.desktopAppId}"`,
    UPSTREAM.desktopAppId,
    identity.desktopAppId,
  );
  const config = "apps/mobile/app.config.ts";
  edit(
    config,
    new RegExp(`(iosBundleIdentifier|androidPackage): "${escapeRegExp(UPSTREAM.bundleIdentifier)}`),
    (_, key: string) => `${key}: "${mobile.bundleIdentifier}`,
    6,
  );
  swapIn(
    config,
    `appleTeamId: "${UPSTREAM.appleTeamId}"`,
    UPSTREAM.appleTeamId,
    mobile.appleTeamId,
  );
  // The hosted web app serves these; iOS and Android open thread links in the app only when the
  // files name it. An upstream test (app.config.test.ts) checks them against app.config.ts.
  edit(
    "apps/web/public/.well-known/apple-app-site-association.json",
    `"${UPSTREAM.appleTeamId}.${UPSTREAM.bundleIdentifier}`,
    `"${mobile.appleTeamId}.${mobile.bundleIdentifier}`,
    3,
  );
  edit(
    "apps/web/public/.well-known/assetlinks.json",
    `"package_name": "${UPSTREAM.bundleIdentifier}`,
    `"package_name": "${mobile.bundleIdentifier}`,
    3,
  );
  edit(
    "apps/mobile/app.config.test.ts",
    new RegExp(`(?<=")${escapeRegExp(UPSTREAM.bundleIdentifier)}(?=[".])`),
    mobile.bundleIdentifier,
    "some",
  );
}

// Upstream sizes the relay for its own traffic (PS_320, two replicas, and since 429cc0b468a
// Hyperdrive straight to Postgres with up to 80 connections in prod). The patterns accept any
// upstream value, because upstream resizes it (PS_80 to PS_160 in November 2026); each must still
// match exactly once. Our connection limit must fit under PS_5's max_connections (25).
function applyRelaySizing() {
  const { relay } = identity;
  const db = "infra/relay/src/db.ts";
  edit(db, /clusterSize: "PS_\d+",/, `clusterSize: "${relay.postgresClusterSize}",`);
  edit(db, /replicas: \d+,/, `replicas: ${relay.postgresReplicas},`);
  // A whole code line followed by the next property or the end of the options, so a commented-out
  // example or a call with its own comma, on one line or several, never matches.
  edit(
    db,
    /^ {4}originConnectionLimit: [^,\n/]+,$(?=\n(?: {4}[A-Za-z_$][\w$]*:| {2}\}\);))/m,
    `    originConnectionLimit: ${relay.hyperdriveOriginConnectionLimit},`,
  );
  // Upstream's limit was RelayHyperdrive's only use of `stage`; drop it there, or lint fails.
  edit(
    db,
    /^ {2}const \{ stage \} = yield\* Alchemy\.Stack;\n(?= {2}const \{ runtimeRole \} = yield\* PlanetscaleDatabase;\n {2}return yield\* Cloudflare\.Hyperdrive\.Connection\()/m,
    "",
  );
}

// Codex stops reading instruction files at 32 KiB, so the rules go right under the title. No `m`
// flag: only the file's first line may match, never a `# T3 Code` line in an example further down.
function applyAgentRules() {
  const rules = NodeFS.readFileSync(NodePath.join(root, "fork/agent-rules.md"), "utf8").trim();
  edit("AGENTS.md", /^# T3 Code\n/, (title) => `${title}\n${rules}\n`);
}

/**
 * Checks the result, not only the anchors: after every edit, no tracked file under apps/,
 * packages/, infra/ or scripts/ may hold upstream's analytics host or key as plain text, in any
 * letter case. What it skips and cannot see is listed in fork/README.md.
 */
function checkNoUpstreamTelemetry() {
  const tracked = NodeChildProcess.execFileSync(
    "git",
    ["ls-files", "-z", "--", "apps", "packages", "infra", "scripts"],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  ).split("\0");
  const values = [UPSTREAM.telemetryHost, UPSTREAM.telemetryKey].map((value) => ({
    value,
    lower: value.toLowerCase(),
  }));
  for (const file of tracked) {
    if (file === "" || /\.test\.[cm]?[jt]sx?$/.test(file)) continue;
    let content = staged.get(file);
    if (content === undefined) {
      const stat = NodeFS.lstatSync(NodePath.join(root, file), { throwIfNoEntry: false });
      if (stat === undefined || !stat.isFile()) continue;
      const bytes = NodeFS.readFileSync(NodePath.join(root, file));
      if (bytes.includes(0)) continue;
      content = bytes.toString("utf8");
    }
    const lower = content.toLowerCase();
    for (const { value, lower: needle } of values) {
      if (lower.includes(needle)) {
        failures.push(`${file}: still names upstream's analytics ${value} after the edits`);
      }
    }
  }
}

applyClientHosts();
if (!clientHostsOnly) {
  applyAgentRules();
  applyRelayHost();
  applyReleaseRepository();
  applyInstallScriptBaseUrl();
  applyRelaySizing();
  applyTelemetryDefault();
  applyAppIdentity();
  checkNoUpstreamTelemetry();
}

if (failures.length > 0) {
  console.error(
    `fork/apply.ts: ${failures.length} upstream anchor(s) changed; nothing was written:\n- ${failures.join("\n- ")}`,
  );
  process.exit(1);
}
if (checkOnly) {
  console.log("fork/apply.ts: every upstream anchor is present.");
} else {
  for (const [file, content] of staged) NodeFS.writeFileSync(NodePath.join(root, file), content);
  console.log(`fork/apply.ts: updated ${staged.size} file(s).`);
}
