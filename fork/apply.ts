// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Plain Node tooling run by fork/sync.sh before install: no Effect runtime, only built-ins.
// Writes fork/identity.json into a fresh upstream checkout: `node fork/apply.ts [--check]`.
// Every edit asserts the upstream text it replaces, so an upstream rename fails the sync instead
// of shipping upstream's value. Edits are staged in memory and written only when every anchor
// matched, so a failed run leaves the tree untouched. `--check` stages everything, writes nothing.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const UPSTREAM = {
  domain: "t3.codes",
  repository: "pingdotgg/t3code",
  productName: "T3 Code",
  connectName: "T3 Connect",
  desktopAppId: "com.t3tools.t3code",
  bundleIdentifier: "com.t3tools.t3code",
  appleTeamId: "ARK85ZXQ4Z",
  telemetryHost: "ingest.t3.codes",
  telemetryKey: "phc_XOWci4oZP4VvLiEyrFqkFjP4CZn55mjYYBMREK5Wd6m",
} as const;

const NAME_KEYS = [
  "cliArchive",
  "desktopArtifact",
  "appImageExecutable",
  "wmClass",
  "serviceUnit",
  "command",
  "home",
  "policyDir",
  "settingPrefix",
  "productLabel",
  "connectLabel",
] as const;

interface Identity {
  readonly domain: string;
  readonly releaseRepository: string;
  readonly installScriptBaseUrl: string;
  readonly telemetryEnabledByDefault: boolean;
  /**
   * Where this build's analytics go: our own ingest server, and the page the app's "Privacy
   * Policy" link opens, which must say who receives them.
   */
  readonly telemetry: {
    readonly ingestHost: string;
    readonly privacyUrl: string;
    /** The address the privacy page gives for a copy or deletion of someone's data. */
    readonly privacyContact: string;
    /** How long our PostHog project keeps events, in whole years (its retention setting). */
    readonly eventsRetentionYears: number;
  };
  readonly desktopAppId: string;
  /** Upstream's product names and ours; fork/brand/vite-plugin.ts renames them in what we build. */
  readonly brand: ReadonlyArray<{
    readonly upstream: string;
    readonly ours: string;
    readonly alone?: boolean;
  }>;
  /**
   * What this build's files, commands and folders are called, for tools that handle a build
   * without reading its source. A statement, not a setting: checkNames holds each to the tree.
   */
  readonly names: Readonly<Record<(typeof NAME_KEYS)[number], string>>;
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
// Also hold fork/identity.json "names" to the source (checkNames). fork/sync.sh passes it. It reads
// files this script does not edit, so it needs the whole checkout: a re-run of the edits alone, on
// a tree that holds only the edited files, leaves it out.
const namesInTree = process.argv.includes("--names");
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

// `<left> = "<value>";` as upstream's formatter prints it (the value on its own line past 100
// columns): the sync's host compares each generated file, byte for byte, with what this script
// writes there, where nothing is formatted.
function formattedConstant(left: string, value: string): string {
  const flat = `${left} = "${value}";`;
  return flat.length <= 100 ? flat : `${left} =\n  "${value}";`;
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

// Only the hosts the product needs at runtime (the links its apps open: applyLinks). Upstream's
// docs, tests and marketing keep naming t3.codes: rewriting them made every sync churn files.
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

// What the update-track dialog says when a track has no release, the check failed, or no server can
// check: English, then every other catalogue. Upstream's sentences are about npm, where this build
// is not.
const NO_RELEASE_TEXT = {
  en: "There is no {label} release of this app yet.",
  de: "Für {label} gibt es noch kein Release dieser App.",
  es: "Esta app aún no tiene ninguna versión de {label}.",
  fr: "Cette app n’a pas encore de version {label}.",
  ja: "このアプリの {label} リリースはまだありません。",
  ko: "이 앱에는 아직 {label} 릴리스가 없습니다.",
  pl: "Ta aplikacja nie ma jeszcze wydania {label}.",
  "pt-BR": "Este app ainda não tem uma versão {label}.",
  ru: "Выпусков «{label}» у этого приложения ещё нет.",
  sv: "Den här appen har ännu ingen {label}-version.",
  zh: "此应用尚未发布 {label}。",
};
const CHECK_FAILED_TEXT = {
  en: "Could not check for releases. Check the connection.",
  de: "Releases konnten nicht geprüft werden. Prüfe die Verbindung.",
  es: "No se pudieron comprobar las versiones. Revisa la conexión.",
  fr: "Impossible de vérifier les versions. Vérifiez la connexion.",
  ja: "リリースを確認できませんでした。接続を確認してください。",
  ko: "릴리스를 확인할 수 없습니다. 연결을 확인하세요.",
  pl: "Nie udało się sprawdzić wydań. Sprawdź połączenie.",
  "pt-BR": "Não foi possível verificar as versões. Verifique a conexão.",
  ru: "Не удалось проверить выпуски. Проверьте подключение.",
  sv: "Kunde inte söka efter versioner. Kontrollera anslutningen.",
  zh: "无法检查版本。请检查连接。",
};
const NO_SERVER_TEXT = {
  en: "No connected server supports this check. Update one first.",
  de: "Kein verbundener Server unterstützt diese Prüfung. Aktualisiere zuerst einen.",
  es: "Ningún servidor conectado admite esta comprobación. Actualiza uno primero.",
  fr: "Aucun serveur connecté ne prend en charge cette vérification. Mettez-en un à jour.",
  ja: "この確認に対応した接続中のサーバーがありません。先にサーバーを更新してください。",
  ko: "이 확인을 지원하는 연결된 서버가 없습니다. 먼저 서버를 업데이트하세요.",
  pl: "Żaden połączony serwer nie obsługuje tego sprawdzania. Zaktualizuj najpierw jeden z nich.",
  "pt-BR": "Nenhum servidor conectado oferece suporte a esta verificação. Atualize um primeiro.",
  ru: "Ни один подключённый сервер не поддерживает эту проверку. Сначала обновите один из них.",
  sv: "Ingen ansluten server stöder den här kontrollen. Uppdatera en först.",
  zh: "已连接的服务器都不支持此检查。请先更新其中一个。",
};

// A message as gt-react's catalogues hold it: text, or an array with each `{name}` as ["name"].
function messageTree(text: string): string | ReadonlyArray<string | readonly [string]> {
  if (!text.includes("{")) return text;
  return text
    .split(/(\{\w+\})/)
    .filter((part) => part !== "")
    .map((part) => (part.startsWith("{") ? ([part.slice(1, -1)] as const) : part));
}

// A catalogue's key is the hash of the English message (gt-react 12, hashSource). If upstream's
// library hashes another way one day, upstream's own key is not found either and the sync stops.
function messageKey(text: string): string {
  const source = JSON.stringify({ dataFormat: "MESSAGE_TREE", source: messageTree(text) });
  return NodeCrypto.createHash("sha256").update(source).digest("hex").slice(0, 16);
}

/** Reword a translated message in every web catalogue; its source is edited beside the call. */
function rewordMessage(upstream: string, texts: Record<string, string> & { en: string }) {
  const key = messageKey(texts.en);
  for (const [locale, text] of Object.entries(texts)) {
    const tree = messageTree(text);
    const value =
      typeof tree === "string"
        ? JSON.stringify(tree)
        : `[${tree.map((part) => JSON.stringify(part)).join(", ")}]`;
    edit(
      `apps/web/src/i18n/translations/${locale}.json`,
      new RegExp(`^  "${messageKey(upstream)}": .*?(,?)$`, "gm"),
      (_match, comma = "") => `  "${key}": ${value}${comma}`,
    );
  }
}

function applyReleaseTexts() {
  const noRelease = "Could not find the latest {label} release in this environment's npm registry.";
  const inSource = (text: string) => `gt\`${text.replace("{label}", "${{ label }}")}\``;
  edit(
    "apps/web/src/components/settings/UpdateTrackSwitchDialog.tsx",
    inSource(noRelease),
    inSource(NO_RELEASE_TEXT.en),
  );
  rewordMessage(noRelease, NO_RELEASE_TEXT);

  const checkFailed =
    "Could not check this environment's npm registry. Check the connection and registry settings.";
  edit(
    "apps/web/src/state/npmRelease.ts",
    `resolve(\n        msg(\n          "${checkFailed}",\n        ),\n      );`,
    `resolve(msg("${CHECK_FAILED_TEXT.en}"));`,
  );
  rewordMessage(checkFailed, CHECK_FAILED_TEXT);

  const noServer =
    "This server does not support registry lookups. Update it before switching tracks.";
  edit(
    "apps/web/src/state/npmRelease.ts",
    `msg(\n          "${noServer}",\n        ),`,
    `msg("${NO_SERVER_TEXT.en}"),`,
  );
  rewordMessage(noServer, NO_SERVER_TEXT);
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

// Links the apps open. Upstream's website, guides and terms are about upstream's builds and
// company; this build opens this repository's pages (docs, licence, releases). Not here: where a
// problem is reported (applyReports), the mobile app's legal pages, the project file's schema.
function applyLinks() {
  const repository = `https://github.com/${identity.releaseRepository}`;
  const docs = `${repository}/blob/fork/docs/user`;
  const upstreamDocs = `https://github.com/${UPSTREAM.repository}/blob/main/docs/user`;
  const site = `https://${UPSTREAM.domain}`;

  // The custom-frontend picker: its guide is this repository's page. Its liability sentence names
  // upstream's company and links upstream's terms; the licence takes that address. The sentence is
  // hidden as the page renders its template, not removed: its two messages stay in the source, or
  // upstream's i18n check fails on catalogues that still hold them.
  const pages = "apps/desktop/src/window/DesktopFrontendPages.ts";
  const pickerTemplate = "apps/desktop/src/window/frontendPicker.html";
  edit(
    pages,
    `export const GUIDE = "${site}/docs/custom-frontends";`,
    formattedConstant("export const GUIDE", `${docs}/custom-frontends.md`),
  );
  edit(
    pages,
    `export const TERMS = "${site}/terms-of-service#liability";`,
    formattedConstant("export const TERMS", `${repository}/blob/fork/LICENSE`),
  );
  const liability = '<p>__liability__ <a href="__terms__">';
  edit(
    pages,
    "  return renderHtml(pickerTemplate, {\n",
    '  return renderHtml(pickerTemplate.replace("<p>__liability__", "<p hidden>__liability__"), {\n',
  );
  // The replace above finds nothing, silently, if upstream reworded the template's paragraph.
  if (namesInTree && read(pickerTemplate).split(liability).length !== 2) {
    failures.push(`${pickerTemplate}: expected 1 match for ${liability}`);
  }
  // The guide repeats the sentence, as text of the page the picker now opens.
  edit(
    "docs/user/custom-frontends.md",
    ` Use custom frontends at your own risk. See the [limits on T3 Tools’ liability](${site}/terms-of-service#liability).`,
    " Use custom frontends at your own risk.",
  );

  // The README the server writes into a project it creates. The server's build renames the name.
  edit(
    "apps/server/src/project/ManagedProjectFolders.ts",
    `"Created in [${UPSTREAM.productName}](${site}).",`,
    `"Created in [${UPSTREAM.productName}](${repository}).",`,
  );

  // "Download" in the update notices. A stable build is offered the latest full release, a
  // nightly the whole list (ours are all pre-releases so far).
  const release = "packages/shared/src/cliRelease.ts";
  edit(release, `? "${site}/download?channel=nightly"`, `? "${repository}/releases"`);
  edit(release, `: "${site}/download";`, `: "${repository}/releases/latest";`);
  edit(
    "docs/user/install.md",
    `[download page](${site}/download)`,
    `[download page](${repository}/releases)`,
  );
  // Shown only when MOBILE_APP_PUBLISHED; until then it must not be upstream's store page either.
  edit(
    "apps/web/src/branding.ts",
    `export const MOBILE_APP_URL = "${site}/mobile";`,
    formattedConstant("export const MOBILE_APP_URL", `${repository}/releases`),
  );

  // Help pages: the same documents, as this repository's branch holds them.
  swapIn(
    "apps/web/src/components/settings/MultipleAccountsNote.tsx",
    `  "${upstreamDocs}/faq.md#can-i-add-a-bunch-of-accounts-for-one-provider";`,
    upstreamDocs,
    docs,
  );
  edit(
    "apps/web/src/components/workflows/WorkflowInbox.tsx",
    `const WORKFLOWS_GUIDE_URL = "${upstreamDocs}/workflows.md";`,
    formattedConstant("const WORKFLOWS_GUIDE_URL", `${docs}/workflows.md`),
  );
  swapIn(
    "packages/contracts/src/environmentHttp.ts",
    `return \`${upstreamDocs}/t3-connect-troubleshooting.md#\${section}\`;`,
    upstreamDocs,
    docs,
  );
  // The updater reads this repository's releases (applyReleaseRepository); its advice names it.
  swapIn(
    "apps/server/src/cli/update.ts",
    `your GitHub token has access to ${UPSTREAM.repository}.`,
    UPSTREAM.repository,
    identity.releaseRepository,
    2,
  );
}

// Where a problem with this build is reported: this repository's issues, never upstream's, whose
// maintainers did not build it. Each count is exact, so a place upstream adds stops the sync.
function applyReports() {
  const ours = identity.releaseRepository;
  const swap = (file: string, anchor: string, count?: number | "some") =>
    swapIn(file, anchor, UPSTREAM.repository, ours, count);
  swap(
    "apps/web/src/lib/bootError.ts",
    `const ISSUE_URL = "https://github.com/${UPSTREAM.repository}/issues/new";`,
  );
  // `npx t3` would run upstream's npm package, whose triage reports to upstream.
  edit(
    "apps/web/src/lib/bootError.ts",
    'const FALLBACK_TRIAGE_COMMAND = "npx t3 triage";',
    'const FALLBACK_TRIAGE_COMMAND = "t3 triage";',
  );
  edit("docs/user/triage.md", "\nnpx t3 triage", "\nt3 triage", 3);
  // The same command as the app shows it: after a failed start of triage, and on its draft.
  edit(
    "apps/web/src/hooks/useStartTriage.ts",
    'export const TRIAGE_CLI_COMMAND = "npx t3 triage";',
    'export const TRIAGE_CLI_COMMAND = "t3 triage";',
  );
  edit(
    ".github/ISSUE_TEMPLATE/via-triage.yml",
    "description: Filed with `npx t3 triage`,",
    "description: Filed with `t3 triage`,",
  );
  // The source triage reads is this repository's, at the release's tag.
  swap(
    "apps/server/src/triage/TriageService.ts",
    `const T3CODE_REPOSITORY_URL = "https://github.com/${UPSTREAM.repository}";`,
  );
  // The agent's instructions and the playbook they embed; an upstream test keeps the two
  // byte-identical, so both get the same edits. This repository's branch is `fork` (the newer
  // playbook, the source of an untagged build, a fix's base), and its hosted app is ours.
  const playbook = `raw.githubusercontent.com/${UPSTREAM.repository}/main/.github/triage/PLAYBOOK.md`;
  for (const [file, others, tick] of [
    ["apps/server/src/triage/triagePrompt.ts", 6, "\\`"],
    [".github/triage/PLAYBOOK.md", 5, "`"],
  ] as const) {
    edit(file, playbook, `raw.githubusercontent.com/${ours}/fork/.github/triage/PLAYBOOK.md`);
    swap(file, UPSTREAM.repository, others);
    edit(file, `${tick}main${tick}`, `${tick}fork${tick}`, 4);
    swapIn(file, `the website (app.${UPSTREAM.domain})`, UPSTREAM.domain, identity.domain);
  }
  swap(
    "docs/user/t3-connect-troubleshooting.md",
    `Open an issue on [GitHub](https://github.com/${UPSTREAM.repository}/issues)`,
  );
  // This repository's "New issue" page: no link into upstream's discussions, and an issue that
  // fits no form (a suggestion) can be written freely.
  edit(
    ".github/ISSUE_TEMPLATE/config.yml",
    `blank_issues_enabled: false\ncontact_links:\n  - name: Feature request\n    url: https://github.com/${UPSTREAM.repository}/discussions/categories/ideas\n    about: Suggest an improvement or new capability in Discussions.\n`,
    "blank_issues_enabled: true\n",
  );
  edit(
    ".github/ISSUE_TEMPLATE/bug_report.yml",
    `        Feature requests belong in [Discussions](https://github.com/${UPSTREAM.repository}/discussions/categories/ideas).\n`,
    "",
  );
}

/**
 * docs/user/telemetry.md is this build's privacy notice (the app's "Privacy Policy" link). Every
 * line upstream wrote about its own ingest, retention and contact is replaced with what is true
 * here; anchors are whole lines, so a reworded line stops the sync instead of surviving.
 */
function applyPrivacyNotice(host: string) {
  const file = "docs/user/telemetry.md";
  const { privacyContact, eventsRetentionYears } = identity.telemetry;
  // A plain lowercase address: dot-separated local parts, then DNS labels (1-63, no edge hyphen).
  const label = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";
  const address = new RegExp(`^[a-z0-9_+-]+(\\.[a-z0-9_+-]+)*@(${label}\\.)+[a-z]{2,63}$`);
  const contactOk =
    typeof privacyContact === "string" &&
    privacyContact.length <= 254 &&
    address.test(privacyContact);
  // PostHog Cloud's longest events retention is 7 years (its docs, data/events-retention).
  const yearsOk =
    Number.isInteger(eventsRetentionYears) &&
    eventsRetentionYears >= 1 &&
    eventsRetentionYears <= 7;
  if (!contactOk) {
    failures.push(
      "fork/identity.json: telemetry.privacyContact must be a plain lowercase e-mail address",
    );
  }
  if (!yearsOk) {
    failures.push(
      "fork/identity.json: telemetry.eventsRetentionYears must be a whole number from 1 to 7",
    );
  }
  if (!contactOk || !yearsOk) return;
  const repo = `github.com/${identity.releaseRepository}`;
  const years = `${eventsRetentionYears} year${eventsRetentionYears === 1 ? "" : "s"}`;
  // [upstream's whole line, ours]; an empty `ours` removes the line.
  const lines: ReadonlyArray<readonly [string, string]> = [
    [
      "- **Device and account IDs.** As a client connects, it can give the host hashes of a random device ID and the signed-in T3 Connect account ID. The web and desktop apps do this only when their telemetry is on. The mobile app always does, and the host sends them on only at Minimal or Full. A host can also read its own linked account. The host sends these hashes to ingest only in a link event. Ingest replaces each with a keyed hash before storing or forwarding the event.",
      "- **Device and account IDs.** As a client connects, it can give the host hashes of a random device ID and the signed-in T3 Connect account ID. The web and desktop apps do this only when their telemetry is on. The mobile app always does, and the host sends them on only at Minimal or Full. A host can also read its own linked account. The host sends these hashes to ingest only in a link event. This build's ingest server drops them: they are neither stored nor passed on.",
    ],
    [
      "These IDs let us estimate how many people use T3 Code across devices. They link usage events from one install over time. T3 Code does not use your Claude, OpenAI, or other provider account to identify you.",
      "The install ID links usage events from one install over time. Because the device and account hashes are dropped, this build's maintainers cannot link one install to another or count people across devices. T3 Code does not use your Claude, OpenAI, or other provider account to identify you.",
    ],
    [
      "- **Current builds** send usage events to `ingest.t3.codes/v2/events`. The ingest service keeps only the fields it allows for each event and level. It does not store your IP address, location, network, or user agent with these events. Our network provider and the ingest service see your IP address to deliver requests and limit abuse.",
      `- **Current builds** send usage events to \`${host}/v2/events\` by default, a server run by this build's maintainers (${repo}), not by T3 Tools. (\`T3CODE_TELEMETRY_HOST\` sends them to another server instead; what follows does not apply there.) The app keeps only the fields allowed for each event and level before it sends them. The ingest server keeps no copy of an event. It passes each one to PostHog (US cloud) without your IP address or your request's headers, such as the user agent, turns off PostHog's location lookup, and asks PostHog not to create or update person profiles. An agent feedback report's text is passed on as you approved it. Our network provider (Cloudflare) and the ingest server see your IP address to deliver requests; it is not passed on.`,
    ],
    [
      "- **Older builds** use an earlier endpoint. For those events, the ingest service also stores IP address, city, region, country, timezone, network owner, and user agent. IP address, city, and user agent are set to expire after about 30 days, but this can take longer. The other fields stay with the event.",
      "- **Older builds** of this fork send to an earlier endpoint of the same server, which handles their events the same way.",
    ],
    [
      "- **Usage events** are set to expire five years after we receive them. Removal runs in the background, so it can take longer. Archive copies are cleaned in a separate pass after the same five years. The links between an install and its devices or account have no fixed expiry, because we need them to find your events when you ask for a copy or a deletion.",
      `- **Usage events** are kept in PostHog for ${years} after the time of the event, the retention period of this build's PostHog project. PostHog deletes expired events in periodic batches, so removal can take longer. PostHog's own backups of event data are kept for about two weeks, and an expired or deleted event stays in them until they expire. No link between an install and its devices or account is kept.`,
    ],
    [
      "- **PostHog.** Very old builds sent events directly to PostHog, and earlier events may still be there. The ingest service can also forward events to PostHog.",
      "- **PostHog** stores the usage events for this build's maintainers. No build of this fork sends events to PostHog directly.",
    ],
    [
      "Email [privacy@t3.tools](mailto:privacy@t3.tools) to ask for a copy of your data or to delete it. Include:",
      `Email [${privacyContact}](mailto:${privacyContact}) to ask this build's maintainers for a copy of your data or to delete it. Include:`,
    ],
    ["- your T3 Connect account email, if you signed in.", ""],
    [
      "We use these IDs to find your usage events. Mobile crash reports, connection traces and agent feedback reports do not carry these IDs, so we may not be able to find those reports.",
      "We use this ID to find your usage events. Mobile crash reports, connection traces and agent feedback reports do not carry it, so we may not be able to find those reports.",
    ],
    [
      "Ask your agent to report a T3 Code bug or missing capability to the T3 team. Choose how reports are sent in **Settings → Maintenance → Agent feedback**.",
      "Ask your agent to report a T3 Code bug or missing capability to this build's maintainers. Choose how reports are sent in **Settings → Maintenance → Agent feedback**.",
    ],
  ];
  // Whole lines only (`m`: ^ and $ at line ends), so text upstream adds to a line stops the sync
  // instead of surviving beside ours. A removed line takes its newline with it.
  for (const [upstreamLine, ours] of lines) {
    const whole = `^${escapeRegExp(upstreamLine)}$${ours === "" ? "\\n" : ""}`;
    edit(file, new RegExp(whole, "m"), () => ours);
  }
}

// The desktop app bundles its server, so an environment variable can't be relied on there.
function applyTelemetryDefault() {
  const file = "apps/server/src/telemetry/AnalyticsService.ts";
  // Upstream (tiered telemetry): Minimal unless the person chose otherwise, Off
  // on a CI runner or with DO_NOT_TRACK; `analytics-defaults-test.patch` asserts it. Off by
  // default would edit DEFAULT_TELEMETRY_TIER in packages/contracts, a file this build does not
  // edit yet (config/outbound allows each edited path on purpose), so it stops the sync instead.
  if (!identity.telemetryEnabledByDefault) {
    failures.push(
      "fork/identity.json: telemetryEnabledByDefault false needs an edit of DEFAULT_TELEMETRY_TIER",
    );
  }
  // This build's own destination, never upstream's: our ingest server (fork/identity.json
  // "telemetry"). The anchor is exact, so a moved host stops the sync instead of shipping
  // upstream's value. Upstream's tiered batches carry no app key.
  const { ingestHost, privacyUrl } = identity.telemetry;
  // A lowercase DNS name (labels of 1 to 63, 253 in all) whose last label is letters only, so no
  // IP address; no port, no path.
  const dnsLabel = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";
  const dnsName = new RegExp(`^(?=.{4,253}$)(${dnsLabel}\\.)+[a-z]{2,63}$`);
  const hostOk =
    typeof ingestHost === "string" &&
    ingestHost.startsWith("https://") &&
    dnsName.test(ingestHost.slice("https://".length));
  const privacyOk =
    typeof privacyUrl === "string" &&
    /^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9./_-]*$/.test(privacyUrl) &&
    URL.canParse(privacyUrl);
  if (!hostOk) {
    failures.push("fork/identity.json: telemetry.ingestHost must be https://<dns name>, no path");
  }
  if (!privacyOk) {
    failures.push("fork/identity.json: telemetry.privacyUrl must be a plain https:// address");
  }
  // The edits below write these values into source text, so none is made with a bad one.
  if (!hostOk || !privacyOk) return;
  edit(
    file,
    '\n  ingestHost: Config.String("T3CODE_TELEMETRY_HOST").pipe(\n    Config.withDefault("https://ingest.t3.codes"),\n  ),\n',
    `\n${formattedDefault("ingestHost", "T3CODE_TELEMETRY_HOST", ingestHost)}\n`,
  );
  applyPrivacyNotice(ingestHost.slice("https://".length));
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

// Upstream's 3D models of iPhones and iPads are Apple's files, without a licence to pass them on.
// The file that names them is written anew without any, so one that upstream adds is left out too
// (fork/patches/no-apple-device-models.patch takes the files themselves out of the tree). The two
// functions, and nothing else, must be what the file offers: a third may need an answer of its own.
function applyDeviceModels() {
  const file = "apps/web/src/components/device/deviceModels.ts";
  const known = failures.length;
  edit(file, /^[ \t]*export\b/gm, "$&", 2);
  const args = String.raw`\(\s*platform: DevicePlatform,\s*name: string,?\s*\)`;
  for (const [name, type] of [
    ["deviceModel", "DeviceModelSource"],
    ["deviceKeyboard", "DeviceAccessorySource"],
  ]) {
    edit(file, new RegExp(`^export function ${name}${args}: ${type} \\| null \\{$`, "m"), "$&");
  }
  if (failures.length > known) return;
  staged.set(
    file,
    `import type {
  DeviceAccessorySource,
  DeviceModelSource,
} from "@t3tools/client-runtime/device/model";
import type { DevicePlatform } from "@t3tools/contracts";

// Written by fork/apply.ts: upstream's models have no licence to pass them on. A device without a
// model opens flat, and its 3D view draws a plain body.
export function deviceModel(_platform: DevicePlatform, _name: string): DeviceModelSource | null {
  return null;
}

export function deviceKeyboard(
  _platform: DevicePlatform,
  _name: string,
): DeviceAccessorySource | null {
  return null;
}
`,
  );
}

// Licence texts our downloads need and upstream's list does not have (fork/README.md, "Licence
// texts"). notices.json is laid out like upstream's file, so its entries go in as they are written.
function applyNotices() {
  const ours = NodeFS.readFileSync(NodePath.join(root, "fork/licences/notices.json"), "utf8");
  for (const list of ["customNotices", "packageOverrides"]) {
    const entries = new RegExp(`^  "${list}": \\[\\n([\\s\\S]*?)\\n  \\]`, "m").exec(ours)?.[1];
    if (entries === undefined) {
      failures.push(`fork/licences/notices.json: no list "${list}"`);
      continue;
    }
    const start = `  "${list}": [\n`;
    edit("third-party-licenses.config.json", start, () => `${start}${entries},\n`);
  }
}

// Codex stops reading instruction files at 32 KiB, so the rules go right under the title. No `m`
// flag: only the file's first line may match, never a `# T3 Code` line in an example further down.
function applyAgentRules() {
  const rules = NodeFS.readFileSync(NodePath.join(root, "fork/agent-rules.md"), "utf8").trim();
  edit("AGENTS.md", /^# T3 Code\n/, (title) => `${title}\n${rules}\n`);
}

/**
 * fork/identity.json "names" says what this build is called; it does not make it so. Always: every
 * name is there, none else, each of its form, the labels the brand table's. With --names, after the
 * patches and the edits above, each must also be what the source defines, so a rename that leaves
 * the block behind stops the sync.
 */
function checkNames() {
  const declared: Record<string, unknown> = { ...identity.names };
  const known: ReadonlyArray<string> = NAME_KEYS;
  for (const key of Object.keys(declared)) {
    if (!known.includes(key)) failures.push(`fork/identity.json: names.${key} is not a known name`);
  }
  let complete = true;
  for (const key of NAME_KEYS) {
    const value = declared[key];
    const isLabel = key.endsWith("Label");
    const shape = isLabel ? /^[A-Za-z0-9-]+(?: [A-Za-z0-9-]+)*$/ : /^[A-Za-z0-9._/-]+$/;
    if (typeof value === "string" && shape.test(value)) continue;
    complete = false;
    const rule = isLabel
      ? "words of letters, digits or -, one blank between"
      : "one word of letters, digits, . _ / or -";
    failures.push(`fork/identity.json: names.${key} must be ${rule}`);
  }
  if (!complete) return;
  const { names, brand } = identity;
  for (const [key, upstream] of [
    ["productLabel", UPSTREAM.productName],
    ["connectLabel", UPSTREAM.connectName],
  ] as const) {
    const shown = brand.find((entry) => entry.upstream === upstream)?.ours ?? "";
    if (names[key] !== shown) {
      failures.push(
        `fork/identity.json: names.${key} is "${names[key]}", but brand shows ${upstream} as "${shown}"`,
      );
    }
  }
  if (!namesInTree) return;
  // The line that defines each name, as a whole line of code: a comment that quotes an old
  // definition is no match, and neither indentation nor a wrapped line decides the result. Every
  // group must be the name. The download's stem and the command are each defined twice, where a
  // release is built and where an installed program asks for it; both must agree with the block.
  const desktop = "scripts/build-desktop-artifact.ts";
  const cli = "scripts/build-cli-archive.ts";
  const defined: ReadonlyArray<readonly [(typeof NAME_KEYS)[number], string, RegExp]> = [
    [
      "cliArchive",
      "packages/shared/src/cliRelease.ts",
      /^\s*return `([^`$]*)-\$\{version\}-\$\{platformKey\}\./gm,
    ],
    [
      "cliArchive",
      cli,
      /^\s*return `([^`$]*)-\$\{version\}-\$\{cliArchivePlatformKey\(platform, arch\)\}`;$/gm,
    ],
    [
      "command",
      cli,
      /^\s*const executableName =\s+input\.platform === "win" \? "([^"]*)\.exe" : "([^"]*)";$/gm,
    ],
    [
      "desktopArtifact",
      desktop,
      /^\s*artifactName: "([^"$]*)-\$\{version\}-\$\{arch\}\.\$\{ext\}",$/gm,
    ],
    [
      "desktopArtifact",
      desktop,
      /^\s*artifactName:\s+updateChannel === "nightly"\s+\?\s+"([^"$]*)-Nightly-\$\{arch\}\.\$\{ext\}"\s+:\s+"([^"$]*)-\$\{arch\}\.\$\{ext\}",$/gm,
    ],
    ["appImageExecutable", desktop, /^\s*executableName: "([^"]*)",$/gm],
    ["wmClass", desktop, /^\s*StartupWMClass: "([^"]*)",$/gm],
    [
      "serviceUnit",
      "apps/server/src/cloud/bootService.ts",
      /^const BOOT_SERVICE_NAME = "([^"]*)";$/gm,
    ],
    [
      "home",
      "apps/server/src/os-jank.ts",
      /^\s*return join\(yield\* HostProcess\.HomeDirectory, "([^"]*)"\);$/gm,
    ],
    [
      "policyDir",
      "packages/shared/src/managedPolicyFile.ts",
      /^\s*default:\n\s*return "([^"]*)\/policy\.json";$/gm,
    ],
    [
      "settingPrefix",
      "apps/server/src/cli/config.ts",
      /^\s*t3Home: Config\.String\("([^"]*)HOME"\)/gm,
    ],
  ];
  const exists = (file: string) => staged.has(file) || NodeFS.existsSync(NodePath.join(root, file));
  // A block comment that opens its own line is blanked first, so a definition that was commented
  // out counts for nothing. One that opens after code on its line is not seen.
  const code = (file: string) =>
    read(file).replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, (comment) => comment.replace(/[^\n]/g, " "));
  for (const [key, file, pattern] of defined) {
    if (!exists(file)) {
      failures.push(`${file}: file is gone (names.${key})`);
      continue;
    }
    const lines = [...code(file).matchAll(pattern)];
    const [only] = lines;
    if (lines.length !== 1 || only === undefined) {
      failures.push(
        `${file}: names.${key}: expected one definition matching ${pattern}, found ${lines.length}`,
      );
      continue;
    }
    const says = only.slice(1);
    if (says.some((value) => value !== names[key])) {
      failures.push(
        `${file}: names.${key} is "${names[key]}", but the source says "${says.join('", "')}"`,
      );
    }
  }
  // The npm package's command is the one entry of "bin" that starts a file, read as JSON so its
  // layout cannot matter.
  const serverPackage = "apps/server/package.json";
  let commands: ReadonlyArray<string> | undefined;
  try {
    const { bin } = JSON.parse(read(serverPackage)) as { readonly bin?: Record<string, unknown> };
    commands = Object.entries(bin ?? {}).map(([command, target]) =>
      typeof target === "string" && target.length > 0 ? command : `${command} (starts nothing)`,
    );
  } catch {
    failures.push(`${serverPackage}: cannot be read as JSON (names.command)`);
  }
  if (commands !== undefined && (commands.length !== 1 || commands[0] !== names.command)) {
    failures.push(
      `${serverPackage}: names.command is "${names.command}", but "bin" has "${commands.join('", "')}"`,
    );
  }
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
  applyReleaseTexts();
  applyInstallScriptBaseUrl();
  applyLinks();
  applyReports();
  applyRelaySizing();
  applyDeviceModels();
  applyNotices();
  applyTelemetryDefault();
  applyAppIdentity();
  checkNames();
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
