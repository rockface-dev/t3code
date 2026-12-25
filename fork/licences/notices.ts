// oxlint-disable effecttsgo/node-builtin-import -- Vite's build plugin runs before an Effect runtime exists.
// What upstream's list of third-party licences lacks for our downloads (fork/README.md, "Licence
// texts"). fork/apply.ts puts the entries of notices.json into upstream's
// third-party-licenses.config.json; this file holds the finished list to them and writes it as text.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Plugin } from "vite-plus";

import { isLeftOutPackage } from "../left-out.ts";

export const LICENCE_FILE = "LICENSE";
export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";
const MANIFEST_FILE = "third-party-licenses.json";

interface Notice {
  readonly license: string;
  readonly name: string;
  readonly noticeText: string;
  readonly sourceUrl: string | null;
  readonly version: string | null;
}

interface Manifest {
  readonly entries: ReadonlyArray<Notice>;
}

interface LockedCrate {
  readonly name: string;
  readonly version: string;
  readonly checksum: string;
}

const LOCKFILES = ["resource-monitor", "kde-snap-shot", "hyprland-snap-shot"].map(
  (helper) => `native/${helper}/Cargo.lock`,
);
const LESSER = /^\s*GNU LESSER GENERAL PUBLIC LICENSE$/m;
const GENERAL = /^\s*GNU GENERAL PUBLIC LICENSE$/m;

const text = (root: string, file: string) =>
  NodeFS.readFileSync(NodePath.join(root, file), "utf8").trim();

/** Every crate of our helper programs that comes from crates.io, once per version. */
export function lockedCrates(root: string): ReadonlyArray<LockedCrate> {
  const found = new Map<string, LockedCrate>();
  for (const file of LOCKFILES) {
    const crates = text(root, file).matchAll(
      /^name = "([^"]+)"\nversion = "([^"]+)"\nsource = "[^"]+"\nchecksum = "([0-9a-f]{64})"$/gm,
    );
    let count = 0;
    for (const [, name = "", version = "", checksum = ""] of crates) {
      found.set(`${name} ${version}`, { name, version, checksum });
      count += 1;
    }
    if (count === 0) throw new Error(`${file}: no crate found`);
  }
  return [...found.values()].sort((left, right) =>
    `${left.name} ${left.version}`.localeCompare(`${right.name} ${right.version}`, "en"),
  );
}

/** The licence file that a Node.js download carries beside the program, of the one running this. */
export function nodeLicence(): string | null {
  const file = NodePath.join(NodePath.dirname(process.execPath), "../LICENSE");
  return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : null;
}

/**
 * What is missing from the list, one sentence each. `root` is this repository, `builtWith` what
 * nodeLicence gives: the command line can only be built with the Node.js it ships.
 */
export function missingNotices(
  notices: ReadonlyArray<Notice>,
  root: string,
  builtWith: string | null,
): ReadonlyArray<string> {
  const missing: Array<string> = [];
  const entry = (name: string) => {
    const [found] = notices.filter((notice) => notice.name === name);
    if (found === undefined) missing.push(`${name}: no entry`);
    return found;
  };

  const upstream = entry("T3 Code");
  if (upstream !== undefined && upstream.noticeText !== text(root, LICENCE_FILE)) {
    missing.push(`T3 Code: the text is not this repository's ${LICENCE_FILE}`);
  }

  const node = entry("Node.js");
  if (node !== undefined && builtWith !== null && node.noticeText !== builtWith.trim()) {
    missing.push("Node.js: the text is not the one the Node.js that builds this carries");
  }

  // The LGPL asks for its own text and the GPL's, and for the source of what is shipped. A new
  // version of the package no longer fits our entry, and its own notice has no such texts.
  for (const name of ["heic-to", "@breezystack/lamejs", "libheif", "libde265"]) {
    const library = entry(name);
    if (library === undefined) continue;
    if (!LESSER.test(library.noticeText)) missing.push(`${name}: no LGPL text`);
    if (!GENERAL.test(library.noticeText)) missing.push(`${name}: no GPL text`);
    if (!/^https:\/\/\S+\/tree\/\S+$/.test(library.sourceUrl ?? "")) {
      missing.push(`${name}: no link to the source of ${library.version ?? "its version"}`);
    }
  }

  // The LGPL 2.1 is whole without the GPL. Its source is a page of Ubuntu's, whose build it is.
  const notify = entry("libnotify");
  if (notify !== undefined && !LESSER.test(notify.noticeText)) {
    missing.push("libnotify: no LGPL text");
  }
  if (notify !== undefined && !notify.sourceUrl?.includes(`/libnotify/${notify.version}-`)) {
    missing.push(`libnotify: no link to the source of ${notify.version ?? "its version"}`);
  }

  const rust = entry("Rust crates");
  if (rust !== undefined) {
    const lines = new Set(rust.noticeText.split("\n").map((line) => line.split(" (")[0]));
    for (const { name, version } of lockedCrates(root)) {
      if (!lines.has(`${name} ${version}`)) {
        missing.push(`Rust crates: ${name} ${version} has no text`);
      }
    }
  }
  return missing;
}

/** Upstream raises Node.js often, so its version is read from package.json, not kept beside the text. */
function withNodeVersion(notices: ReadonlyArray<Notice>, root: string): ReadonlyArray<Notice> {
  const { engines } = JSON.parse(text(root, "package.json")) as {
    readonly engines: { readonly node: string };
  };
  return notices.map((notice) =>
    notice.name === "Node.js" ? { ...notice, version: engines.node } : notice,
  );
}

/** The list as a text a person can read: what is in it, then every licence in full. */
export function noticesText(notices: ReadonlyArray<Notice>): string {
  const title = (notice: Notice) =>
    `${notice.name}${notice.version === null ? "" : ` ${notice.version}`} (${notice.license})`;
  const rule = "=".repeat(80);
  return `${[
    `Software of others in our web app, command line and desktop app, and its licences\n(${notices.length} entries). One list for all three; each of them holds a part of it.\n\n${notices
      .map((notice) => `  ${title(notice)}`)
      .join("\n")}`,
    ...notices.map((notice) =>
      [
        `${title(notice)}${notice.sourceUrl === null ? "" : `\n${notice.sourceUrl}`}`,
        notice.noticeText,
      ].join("\n\n"),
    ),
  ].join(`\n\n${rule}\n\n`)}\n`;
}

/**
 * Holds a web build's list to missingNotices and writes LICENSE and THIRD-PARTY-NOTICES.txt beside
 * it. The command line and the desktop app carry the same web build and put both files further up
 * (fork/patches/notices-in-downloads.patch).
 */
export function forkNotices(): Plugin {
  const root = NodePath.join(import.meta.dirname, "../..");
  return {
    name: "fork:notices",
    apply: "build",
    writeBundle(outputOptions) {
      // This development mode leaves upstream's list out, and nothing it builds is handed out.
      if (process.env.T3CODE_BUILT_DEV === "1") return;
      if (outputOptions.dir === undefined) {
        return this.error("fork-notices: the build has no output directory");
      }
      const manifest = JSON.parse(text(outputOptions.dir, MANIFEST_FILE)) as Manifest;
      const builtWith = nodeLicence();
      if (builtWith === null) {
        this.warn("fork-notices: this Node.js has no LICENSE beside it to hold our text to");
      }
      const missing = missingNotices(manifest.entries, root, builtWith);
      if (missing.length > 0) {
        this.error(
          `fork-notices: ${missing.length} licence text(s) missing; read fork/README.md, "Licence texts":\n- ${missing.join("\n- ")}`,
        );
      }
      const shipped = manifest.entries.filter(({ name }) => !isLeftOutPackage(name));
      const entries = withNodeVersion(shipped, root);
      const write = (file: string, content: string) =>
        NodeFS.writeFileSync(NodePath.join(outputOptions.dir ?? "", file), content);
      write(MANIFEST_FILE, `${JSON.stringify({ ...manifest, entries })}\n`);
      write(LICENCE_FILE, NodeFS.readFileSync(NodePath.join(root, LICENCE_FILE), "utf8"));
      write(NOTICES_FILE, noticesText(entries));
    },
  };
}
