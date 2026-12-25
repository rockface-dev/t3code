// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch -- Plain Node tooling run by hand: no Effect runtime, only built-ins.
// Writes fork/licences/rust-crates.txt: the licence texts of every crate our three helper programs
// are built from, as each crate carries them. Run it by hand when a Cargo.lock changed (the build
// says so): `node fork/licences/rust-crates.ts`. Each crate comes from crates.io and must have the
// checksum the lockfile gives. A build never runs this; it reads the file.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { lockedCrates } from "./notices.ts";

const root = NodePath.join(import.meta.dirname, "../..");
const NOTICE_FILE = /^(?:licen[cs]e|copying|copyright|notice|unlicense)/i;
// Crates that carry no licence file: the one of their project. None is in a Linux build (macOS,
// Windows and UEFI only).
const PROJECT_FILES: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /^(?:objc2|dispatch2)/,
    "madsmtm/objc2/ee9a7ada2131f5944b8750428e265c15632f2a19/LICENSE-MIT.txt",
  ],
  [/^winapi-/, "retep998/winapi-rs/0.3.9/LICENSE-MIT"],
  [/^r-efi$/, "r-efi/r-efi/v6.0.0/AUTHORS"],
];
const RUST_LICENCE = "https://raw.githubusercontent.com/rust-lang/rust/1.92.0/LICENSE-MIT";

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** The crate's licence as it declares it, and its licence files. */
async function readCrate(name: string, version: string, checksum: string, directory: string) {
  const id = `${name}-${version}`;
  const archived = await download(`https://static.crates.io/crates/${name}/${id}.crate`);
  if (NodeCrypto.createHash("sha256").update(archived).digest("hex") !== checksum) {
    throw new Error(`${id}: not the file Cargo.lock names`);
  }
  const archive = NodePath.join(directory, `${id}.crate`);
  NodeFS.writeFileSync(archive, archived);
  NodeChildProcess.execFileSync("tar", ["-xzf", archive, "-C", directory]);
  const folder = NodePath.join(directory, id);
  const manifest = NodeFS.readFileSync(NodePath.join(folder, "Cargo.toml"), "utf8");
  const licence = /^license = "([^"]+)"$/m.exec(manifest)?.[1] ?? "";
  if (licence === "") throw new Error(`${id}: declares no licence`);
  let files = NodeFS.readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && NOTICE_FILE.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  // Where the crate offers a choice that includes MIT, this build takes MIT.
  const choices = licence.split(/ OR |\//);
  const mit = files.filter((entry) => /mit/i.test(entry));
  if (choices.includes("MIT") && !licence.includes(" AND ") && mit.length > 0) files = mit;
  const texts = files.map((entry) =>
    NodeFS.readFileSync(NodePath.join(folder, entry), "utf8").replaceAll("\r\n", "\n").trim(),
  );
  if (texts.length === 0) {
    const file = PROJECT_FILES.find(([pattern]) => pattern.test(name))?.[1];
    if (file === undefined) throw new Error(`${id}: carries no licence file; add its project's`);
    texts.push(
      (await download(`https://raw.githubusercontent.com/${file}`)).toString("utf8").trim(),
    );
  }
  return { crate: `${name} ${version}`, licence, text: texts.join("\n\n") };
}

const crates = lockedCrates(root);
const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fork-crates-"));
try {
  const read: Array<Awaited<ReturnType<typeof readCrate>>> = [];
  for (let at = 0; at < crates.length; at += 8) {
    const some = crates.slice(at, at + 8);
    read.push(
      ...(await Promise.all(
        some.map((crate) => readCrate(crate.name, crate.version, crate.checksum, directory)),
      )),
    );
  }
  // Crates with the same text, to the letter, share one copy of it.
  const byText = new Map<string, typeof read>();
  for (const crate of read) byText.set(crate.text, [...(byText.get(crate.text) ?? []), crate]);
  const sections = [...byText].map(
    ([text, users]) =>
      `${users.map((crate) => `${crate.crate} (${crate.licence})`).join("\n")}\n\n${text}`,
  );
  const rust = (await download(RUST_LICENCE)).toString("utf8").trim();
  NodeFS.writeFileSync(
    NodePath.join(import.meta.dirname, "rust-crates.txt"),
    `${[`Rust's standard library (MIT OR Apache-2.0)\n\n${rust}`, ...sections].join(`\n\n${"-".repeat(80)}\n\n`)}\n`,
  );
  console.log(`rust-crates.txt: ${read.length} crates, ${byText.size} different texts`);
} finally {
  NodeFS.rmSync(directory, { recursive: true, force: true });
}
