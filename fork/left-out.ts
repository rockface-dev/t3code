// oxlint-disable effecttsgo/node-builtin-import -- Runs in Vite's build plugin and in electron-builder's hooks, where no Effect runtime exists.
// What our downloads leave out because its licence does not let us pass it on, or asks for what we do
// not give (fork/README.md, "Software left out"): Cursor's SDK, and the old system libraries that
// electron-builder puts into an AppImage. The check at the end stops a build that holds one again.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { Plugin } from "vite-plus";

/** Cursor's SDK and its package for each system. */
export const isLeftOutPackage = (name: string): boolean => /^@cursor\/sdk(?:-|$)/.test(name);

// The one library of electron-builder's that Electron loads, for notifications.
const KEPT_LIBRARY = /^libnotify\.so\./;
// The others, by name, wherever they stand.
const UNUSED_LIBRARY = /^(?:libappindicator3|libgconf-2|libindicator3|libXss|libXtst)\.so(?:\.|$)/;
const APPIMAGE_LIBRARIES = "usr/lib";
// SHA-256 of the one build whose source our notice links to (fork/licences/libnotify-0.7.7.txt).
const NOTICED_LIBNOTIFY = "980f4f40c18f122a5e560fb41147ccc1bcd13992a2bbf26b11c4ecb8081c0fd3";

const LEFT_OUT_PATH = /(?:^|\/)(?:@cursor\/sdk(?:-[^/]+)?|@cursor__sdk@[^/]+)$/;
// In the SDK's own program files, and so in a bundle or an asar archive that took them in; in an
// asar archive's list of files; its path, as a source map or a bundle's comment names it; and
// nowhere in what we ship without the SDK.
const LEFT_OUT_TEXTS = [
  "@anysphere/",
  "agent.v1.AgentService",
  '"@cursor":{"files":',
  "node_modules/@cursor/sdk",
  ".pnpm/@cursor+sdk",
];

/** What of the software above is under `directory`, one line each. */
export function findLeftOut(directory: string): ReadonlyArray<string> {
  const found: Array<string> = [];
  const visit = (folder: string) => {
    for (const entry of NodeFS.readdirSync(folder, { withFileTypes: true })) {
      const path = NodePath.join(folder, entry.name);
      const shown = NodePath.relative(directory, path).split(NodePath.sep).join("/");
      if (LEFT_OUT_PATH.test(shown)) {
        found.push(shown);
      } else if (entry.isDirectory()) {
        visit(path);
      } else if (entry.isFile()) {
        const content = NodeFS.readFileSync(path);
        const text = LEFT_OUT_TEXTS.find((candidate) => content.includes(candidate));
        if (text !== undefined) found.push(`${shown} (holds ${text})`);
      }
    }
  };
  visit(directory);
  return found.sort();
}

/** Stops a build whose `directory` holds software we leave out. */
export function assertNothingLeftOut(directory: string): void {
  const found = findLeftOut(directory);
  if (found.length > 0) {
    throw new Error(
      `fork-left-out: ${directory} holds software this build must leave out; read fork/README.md, "Software left out":\n- ${found.join("\n- ")}`,
    );
  }
}

/** Reads what a web build wrote, so a file copied from public/ counts as well. */
export function forkNothingLeftOut(): Plugin {
  return {
    name: "fork:left-out",
    apply: "build",
    writeBundle(outputOptions) {
      if (outputOptions.dir === undefined) {
        return this.error("fork-left-out: the build has no output directory");
      }
      assertNothingLeftOut(outputOptions.dir);
    },
  };
}

interface AppImageTools {
  readonly mksquashfs: string;
  readonly runtimeLibraries: string;
}

/** A copy of electron-builder's AppImage tools whose libraries are only the one that is used. */
export function withoutUnusedLibraries(tools: AppImageTools, destination: string): void {
  const root = NodePath.dirname(tools.mksquashfs);
  const libraries = NodePath.relative(root, tools.runtimeLibraries);
  const [folder] = libraries.split(NodePath.sep);
  if (folder === undefined || folder === "" || folder === "..") {
    throw new Error(`fork-left-out: the AppImage libraries are not beside the tools: ${libraries}`);
  }
  NodeFS.mkdirSync(NodePath.join(destination, libraries), { recursive: true });
  for (const name of NodeFS.readdirSync(root)) {
    if (name === folder) continue;
    NodeFS.symlinkSync(NodePath.join(root, name), NodePath.join(destination, name));
  }
  const kept = NodeFS.readdirSync(tools.runtimeLibraries).filter((name) => KEPT_LIBRARY.test(name));
  if (kept.length === 0) {
    throw new Error("fork-left-out: electron-builder's AppImage tools have no libnotify any more");
  }
  for (const name of kept) {
    NodeFS.cpSync(
      NodePath.join(tools.runtimeLibraries, name),
      NodePath.join(destination, libraries, name),
      { verbatimSymlinks: true },
    );
  }
}

interface PackedApp {
  readonly arch?: number;
  readonly packager?: { readonly config: { readonly toolsets?: { readonly appimage?: string } } };
  readonly targets: ReadonlyArray<{ readonly name: string }>;
}

/** Called after the app is packed: the AppImage is made next, with the tools named here. */
export async function leaveOutUnusedLibraries({ arch, packager, targets }: PackedApp) {
  if (!targets.some(({ name }) => name.toLowerCase() === "appimage")) return;
  const fromDesktop = NodeModule.createRequire(
    NodePath.join(import.meta.dirname, "../apps/desktop/package.json"),
  );
  const fromBuilder = NodeModule.createRequire(fromDesktop.resolve("electron-builder"));
  const { getAppImageTools } = fromBuilder("app-builder-lib/out/toolsets/linux.js") as {
    getAppImageTools: (version?: string, arch?: number) => Promise<AppImageTools>;
  };
  const tools = await getAppImageTools(packager?.config.toolsets?.appimage, arch);
  assertNoticedLibnotify(tools.runtimeLibraries);
  const destination = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fork-appimage-tools-"));
  process.once("exit", () => NodeFS.rmSync(destination, { recursive: true, force: true }));
  withoutUnusedLibraries(tools, destination);
  process.env.APPIMAGE_TOOLS_PATH = destination;
}

// "Nothing looked at" is no pass: a folder without the app is not the one to read.
function assertHoldsApp(directory: string): void {
  const names = NodeFS.readdirSync(directory, { recursive: true, encoding: "utf8" });
  if (!names.some((name) => NodePath.basename(name) === "app.asar")) {
    throw new Error(`fork-left-out: no app.asar in ${directory}, so no app was checked`);
  }
}

/** The libraries that nothing uses, in the whole unpacked AppImage; in usr/lib, all but libnotify. */
function findUnusedLibraries(unpacked: string): ReadonlyArray<string> {
  if (!NodeFS.existsSync(NodePath.join(unpacked, APPIMAGE_LIBRARIES))) {
    throw new Error(`fork-left-out: the AppImage has no ${APPIMAGE_LIBRARIES} to check`);
  }
  return NodeFS.readdirSync(unpacked, { recursive: true, encoding: "utf8" }).filter((path) => {
    const name = NodePath.basename(path);
    const own = NodePath.dirname(path) === NodePath.normalize(APPIMAGE_LIBRARIES);
    return UNUSED_LIBRARY.test(name) || (own && !KEPT_LIBRARY.test(name));
  });
}

/** Stops the build when a libnotify in `folder` is another build than the one our notice names. */
export function assertNoticedLibnotify(folder: string): void {
  for (const entry of NodeFS.readdirSync(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !KEPT_LIBRARY.test(entry.name)) continue;
    const content = NodeFS.readFileSync(NodePath.join(folder, entry.name));
    if (NodeCrypto.hash("sha256", content) !== NOTICED_LIBNOTIFY) {
      throw new Error(
        `fork-left-out: ${entry.name} is not the libnotify our notice names; read fork/README.md, "Licence texts"`,
      );
    }
  }
}

function checkAppImage(file: string): void {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fork-appimage-check-"));
  try {
    NodeChildProcess.execFileSync(file, ["--appimage-extract"], {
      cwd: directory,
      stdio: "ignore",
    });
    const unpacked = NodePath.join(directory, "squashfs-root");
    assertHoldsApp(unpacked);
    assertNothingLeftOut(unpacked);
    const unused = findUnusedLibraries(unpacked);
    if (unused.length > 0) {
      throw new Error(
        `fork-left-out: ${NodePath.basename(file)} holds libraries nothing uses; read fork/README.md, "Software left out":\n- ${unused.join("\n- ")}`,
      );
    }
  } finally {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
}

/** electron-builder's hook, by this name, once every file is made: the unpacked apps, and the finished AppImages unpacked again. */
export function afterAllArtifactBuild(result: {
  readonly outDir: string;
  readonly artifactPaths: ReadonlyArray<string>;
}): ReadonlyArray<string> {
  assertHoldsApp(result.outDir);
  for (const entry of NodeFS.readdirSync(result.outDir, { withFileTypes: true })) {
    if (entry.isDirectory()) assertNothingLeftOut(NodePath.join(result.outDir, entry.name));
  }
  for (const file of result.artifactPaths) {
    if (file.endsWith(".AppImage")) checkAppImage(file);
  }
  return [];
}
