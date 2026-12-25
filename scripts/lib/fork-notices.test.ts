// oxlint-disable effecttsgo/node-builtin-import -- Reads this repository's own manifests.
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { createPackage } from "@electron/asar";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { missingNotices, nodeLicence, noticesText } from "../../fork/licences/notices.ts";
import { validateLinuxPackagedPayload } from "../build-desktop-artifact.ts";
import { generateThirdPartyLicenseManifest } from "./third-party-licenses.ts";

const root = NodePath.join(import.meta.dirname, "../..");
const { entries } = await generateThirdPartyLicenseManifest({
  configFile: NodePath.join(root, "third-party-licenses.config.json"),
  packageManifests: ["web", "server", "desktop"].map((bundle) => ({
    bundle,
    path: NodePath.join(root, `apps/${bundle}/package.json`),
  })),
});
const withText = (name: string, noticeText: string) =>
  entries.map((entry) => (entry.name === name ? { ...entry, noticeText } : entry));

it("has every licence text the downloads need", () => {
  expect(missingNotices(entries, root, nodeLicence())).toEqual([]);
});

it.each([
  "T3 Code",
  "Node.js",
  "heic-to",
  "@breezystack/lamejs",
  "libheif",
  "libde265",
  "libnotify",
  "Rust crates",
])("says so when %s has no entry", (name) => {
  const others = entries.filter((entry) => entry.name !== name);
  expect(missingNotices(others, root, null)).toEqual([`${name}: no entry`]);
});

it("says so when a text is not the one that is needed", () => {
  const cut = (name: string) => missingNotices(withText(name, "MIT"), root, null);
  expect(cut("T3 Code")).toEqual(["T3 Code: the text is not this repository's LICENSE"]);
  expect(cut("heic-to")).toEqual(["heic-to: no LGPL text", "heic-to: no GPL text"]);
  expect(cut("libnotify")).toEqual(["libnotify: no LGPL text"]);
  expect(cut("Rust crates")).toContainEqual(expect.stringMatching(/^Rust crates: serde_json /));
  expect(missingNotices(entries, root, "Node.js, a later licence")).toEqual([
    "Node.js: the text is not the one the Node.js that builds this carries",
  ]);
});

it("writes every entry and its text into the readable list", () => {
  const list = noticesText(entries);
  for (const { name, noticeText } of entries) {
    expect(list).toContain(`${name} `);
    expect(list).toContain(noticeText);
  }
});

it.effect("stops the desktop build when the unpacked app has neither file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dist = yield* fs.makeTempDirectoryScoped({ prefix: "fork-notices-test-" });
    const app = NodePath.join(dist, "app");
    yield* fs.makeDirectory(app);
    yield* fs.writeFileString(NodePath.join(app, "package.json"), "{}");
    const asar = NodePath.join(dist, "linux-unpacked/resources/app.asar");
    yield* Effect.promise(() => createPackage(app, asar));
    const error = yield* validateLinuxPackagedPayload({ stageDistDir: dist }).pipe(Effect.flip);
    expect(error.message).toContain("missing ../LICENSE\n  missing ../THIRD-PARTY-NOTICES.txt");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
