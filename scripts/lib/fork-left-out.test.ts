// oxlint-disable effecttsgo/node-builtin-import -- fork/left-out.ts runs in build hooks and reads plain folders.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { createPackage } from "@electron/asar";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  afterAllArtifactBuild,
  assertNothingLeftOut,
  assertNoticedLibnotify,
  findLeftOut,
  isLeftOutPackage,
  withoutUnusedLibraries,
} from "../../fork/left-out.ts";

let folder = "";
beforeEach(() => {
  folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fork-left-out-test-"));
});
afterEach(() => NodeFSP.rm(folder, { recursive: true, force: true }));

const write = (path: string, content = "content") => {
  const file = NodePath.join(folder, path);
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, content);
  return file;
};

describe("Cursor's SDK", () => {
  it("is known by its own name and each system's, and nothing else is", () => {
    expect(["@cursor/sdk", "@cursor/sdk-linux-x64"].every(isLeftOutPackage)).toBe(true);
    expect(["@cursor/other", "@t3tools/provider-cursor", "node-pty"].some(isLeftOutPackage)).toBe(
      false,
    );
  });

  it.each([
    ["node_modules/@cursor/sdk/package.json", "", "node_modules/@cursor/sdk"],
    ["node_modules/@cursor/sdk-linux-x64/bin/rg", "", "node_modules/@cursor/sdk-linux-x64"],
    ["patches/@cursor__sdk@1.7.0.patch", "", "patches/@cursor__sdk@1.7.0.patch"],
    ["bin.mjs", 'from "@anysphere/x"', "bin.mjs (holds @anysphere/)"],
    ["t3", "agent.v1.AgentService", "t3 (holds agent.v1.AgentService)"],
    ["a.js.map", "../node_modules/@cursor/sdk/a.js", "a.js.map (holds node_modules/@cursor/sdk)"],
    ["chunk.js", "// .pnpm/@cursor+sdk@1.7.0/a.js", "chunk.js (holds .pnpm/@cursor+sdk)"],
  ])("is found as %s", (path, content, found) => {
    write(path, content);
    write("app/index.js", 'loadCursorSdk("@cursor/sdk")');
    expect(findLeftOut(folder)).toEqual([found]);
    expect(() => assertNothingLeftOut(folder)).toThrow(found);
  });

  it("is found inside an app.asar by its list of files", async () => {
    write("app/package.json", "{}");
    const without = NodePath.join(folder, "without/app.asar");
    await createPackage(NodePath.join(folder, "app"), without);
    expect(findLeftOut(NodePath.dirname(without))).toEqual([]);
    write("app/node_modules/@cursor/sdk/package.json", "{}");
    const withSdk = NodePath.join(folder, "with/app.asar");
    await createPackage(NodePath.join(folder, "app"), withSdk);
    expect(findLeftOut(NodePath.dirname(withSdk))).toEqual([
      'app.asar (holds "@cursor":{"files":)',
    ]);
  });

  it("stops the desktop build when an unpacked app holds it, or when there is no app", () => {
    write("linux-unpacked/resources/app.js");
    const result = { outDir: folder, artifactPaths: [] };
    expect(() => afterAllArtifactBuild(result)).toThrow("no app was checked");
    write("linux-unpacked/resources/app.asar");
    expect(afterAllArtifactBuild(result)).toEqual([]);
    write("linux-unpacked/resources/node_modules/@cursor/sdk/package.json");
    expect(() => afterAllArtifactBuild(result)).toThrow("node_modules/@cursor/sdk");
  });
});

describe("the libraries of the AppImage", () => {
  const libraries = ["libnotify.so.4.0.0", "libindicator3.so.7.0.0", "libXss.so.1.0.0"];

  it("are only libnotify, beside every tool of electron-builder's", () => {
    write("tools/select-runtime.env");
    const mksquashfs = write("tools/mksquashfs", "the tool");
    for (const name of libraries) write(`tools/lib/x64/${name}`);
    const runtimeLibraries = NodePath.join(folder, "tools/lib/x64");
    NodeFS.symlinkSync("libnotify.so.4.0.0", NodePath.join(runtimeLibraries, "libnotify.so.4"));
    const copy = NodePath.join(folder, "copy");
    withoutUnusedLibraries({ mksquashfs, runtimeLibraries }, copy);
    expect(NodeFS.readdirSync(copy).sort()).toEqual(["lib", "mksquashfs", "select-runtime.env"]);
    expect(NodeFS.readFileSync(NodePath.join(copy, "mksquashfs"), "utf8")).toBe("the tool");
    const kept = NodePath.join(copy, "lib/x64");
    expect(NodeFS.readdirSync(kept).sort()).toEqual(["libnotify.so.4", "libnotify.so.4.0.0"]);
    expect(NodeFS.readlinkSync(NodePath.join(kept, "libnotify.so.4"))).toBe("libnotify.so.4.0.0");
  });

  it("stop the build when electron-builder has no libnotify any more", () => {
    const mksquashfs = write("tools/mksquashfs");
    write("tools/lib/x64/libXss.so.1.0.0");
    const runtimeLibraries = NodePath.join(folder, "tools/lib/x64");
    expect(() =>
      withoutUnusedLibraries({ mksquashfs, runtimeLibraries }, NodePath.join(folder, "copy")),
    ).toThrow("no libnotify any more");
  });

  it("stop the build when libnotify is another one than the notice names", () => {
    NodeFS.symlinkSync("libnotify.so.4.0.0", NodePath.join(folder, "libnotify.so.4"));
    expect(() => assertNoticedLibnotify(folder)).not.toThrow();
    write("libnotify.so.4.0.0", "another build");
    expect(() => assertNoticedLibnotify(folder)).toThrow("libnotify.so.4.0.0 is not the libnotify");
  });

  const finished = ["resources/app.asar", "usr/lib/libnotify.so.4"];
  it.each([
    ["holds only libnotify", finished, undefined],
    ["holds an unwanted one elsewhere", [...finished, "resources/libXss.so.1"], "libXss.so.1"],
    ["holds an unknown one in usr/lib", [...finished, "usr/lib/libother.so"], "libother.so"],
    ["has no usr/lib", ["resources/app.asar"], "no usr/lib to check"],
    ["has no app", ["usr/lib/libnotify.so.4"], "no app was checked"],
  ])("are looked at in a finished AppImage that %s", (_name, paths, refusal) => {
    write("linux-unpacked/resources/app.asar");
    const file = write(
      "T3.AppImage",
      '#!/bin/sh\nwhile read -r f; do mkdir -p "$(dirname "squashfs-root/$f")"; : > "squashfs-root/$f"; done < "$0.files"\n',
    );
    NodeFS.chmodSync(file, 0o755);
    write("T3.AppImage.files", paths.map((path) => `${path}\n`).join(""));
    const build = () => afterAllArtifactBuild({ outDir: folder, artifactPaths: [file] });
    if (refusal === undefined) expect(build()).toEqual([]);
    else expect(build).toThrow(refusal);
  });
});
