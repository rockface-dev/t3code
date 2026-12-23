// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- Plain Node tooling run on finished builds: no Effect runtime, only built-ins.
// Reads finished builds, opened all the way, and holds every place an upstream name still stands
// against the table in audit-table.ts. A place no line expects fails it, and so does a line
// nothing matches. `--report <file>` writes the list of record. How it is called is in `main`,
// at the end; why and how it works: fork/README.md, "The audit".
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { AUDIT_COPIES, AUDIT_LINES, AUDIT_NAME_LINES, type AuditArtifact } from "./audit-table.ts";

// The long forms, in any letter case: the product's name (a NUL may stand between two letters,
// as UTF-16 writes them), then the organisation's, its other product's, and their two domains.
const NAME = "t\\0?3\\0?(?:[-_ ]\\0?)?c\\0?o\\0?d\\0?e";
const OTHERS = "t3[-_ ]?(?:tools|chat)|t3\\.(?:codes|chat)(?![A-Za-z0-9])";
const LONG_FORMS = new RegExp(`${NAME}|${OTHERS}`, "gi");
// The short forms, only as upstream writes them and where a word begins ("T3_", never "DXT3_").
const SHORT_FORMS = /(?<![A-Za-z0-9])T3_|\.t3(?![A-Za-z0-9])/g;
// In a binary file a short form counts only inside readable text, because three bytes also turn
// up by chance: this many printable characters in a row, or a whole string between two NULs
// (or the file's ends).
const READABLE_RUN = 16;
const READABLE_STRING = 5;
const PRINTABLE = /^[\t\n\r\x20-\x7e]$/;
// How much text either side of a place a line of the table may name.
const WINDOW = 200;
const TOKEN = /[A-Za-z0-9_\-./@:$]/;
const CORE = /[A-Za-z0-9_-]/;
const ARTIFACTS: ReadonlyArray<AuditArtifact> = ["desktop", "cli", "web"];
// How many places of one file a failed run prints; the report holds them all.
const SHOWN = 8;

const longForms = (text: string) => text.match(LONG_FORMS)?.length ?? 0;
const allForms = (text: string) => longForms(text) + (text.match(SHORT_FORMS)?.length ?? 0);

// A path with a build's version and content hashes taken out, so a line can name it.
export function stablePath(path: string): string {
  return path
    .replace(
      /t3-\d+\.\d+\.\d+(?:-[a-z]+(?:\.\d+)*)?-(linux|darwin|win32)-(x64|arm64)/g,
      "t3-<version>-$1-$2",
    )
    .replace(/(server-compile-cache\/)[0-9a-f]{8}$/, "$1<hash>")
    .replace(/-[A-Za-z0-9_-]{8}(\.[A-Za-z0-9]+(?:\.map)?)$/, "-<hash>$1");
}

export interface Place {
  readonly artifact: AuditArtifact;
  // The path as it is, for counts and messages; `file` is it with version and hashes taken out.
  readonly path: string;
  readonly file: string;
  // The field of a source map the place stands in; nothing in any other file.
  readonly field: string | undefined;
  readonly token: string;
  // The name from the form on, to where it ends: what a copy of a file is compared by.
  readonly core: string;
  readonly window: string;
  // Where the form stands inside the window.
  readonly start: number;
  readonly end: number;
}

function isReadable(text: string, at: number, length: number): boolean {
  let left = at;
  let right = at + length;
  while (left > 0 && at - left < READABLE_RUN && PRINTABLE.test(text[left - 1] ?? "")) left -= 1;
  while (right < text.length && right - at < READABLE_RUN && PRINTABLE.test(text[right] ?? "")) {
    right += 1;
  }
  if (right - left >= READABLE_RUN) return true;
  const bounded = (left === 0 || text[left - 1] === "\0") && (text[right] ?? "\0") === "\0";
  return bounded && right - left >= READABLE_STRING;
}

function grow(text: string, at: number, end: number, from: number, part: RegExp): string {
  let left = at;
  let right = end;
  while (left > from && part.test(text[left - 1] ?? "")) left -= 1;
  while (right < text.length && right - at < WINDOW && part.test(text[right] ?? "")) right += 1;
  return text.slice(left, right);
}

type Source = Pick<Place, "artifact" | "path" | "file" | "field">;

export function placesIn(source: Source, text: string): Array<Place> {
  // As git tells them apart: a binary file has a NUL byte near its start.
  const binary = text.slice(0, 8000).includes("\0");
  const spans: Array<readonly [number, number]> = [];
  for (const match of text.matchAll(LONG_FORMS)) {
    spans.push([match.index, match.index + match[0].length]);
  }
  const long = spans.length;
  for (const match of text.matchAll(SHORT_FORMS)) {
    const at = match.index;
    const end = at + match[0].length;
    if (binary && !isReadable(text, at, match[0].length)) continue;
    // A short form that is part of a long one ("T3_CODE", ".t3.codes") is that place.
    if (spans.slice(0, long).some(([from, to]) => from < end && at < to)) continue;
    spans.push([at, end]);
  }
  spans.sort((left, right) => left[0] - right[0]);
  return spans.map(([at, end]) => {
    const from = Math.max(0, at - WINDOW);
    return {
      ...source,
      token: grow(text, at, end, from, TOKEN),
      core: grow(text, at, end, at, CORE),
      window: text.slice(from, end + WINDOW),
      start: at - from,
      end: end - from,
    };
  });
}

interface Expectation {
  readonly id: string;
  readonly artifacts: ReadonlyArray<AuditArtifact>;
  readonly files?: RegExp;
  readonly field?: string;
  readonly text: RegExp;
}

function prepare(lines: ReadonlyArray<Expectation>): ReadonlyArray<Expectation> {
  const seen = new Set<string>();
  return lines.map((line) => {
    if (seen.has(line.id)) throw new Error(`fork-brand audit: two lines are called "${line.id}"`);
    seen.add(line.id);
    const flags = line.text.flags.replace("g", "");
    return { ...line, text: new RegExp(line.text.source, `${flags}g`) };
  });
}

// The first line that names this place: its text must stand in the window and hold the form.
export function lineFor(place: Place, lines: ReadonlyArray<Expectation>): string | undefined {
  for (const line of lines) {
    if (!line.artifacts.includes(place.artifact)) continue;
    if (line.files !== undefined && !line.files.test(place.file)) continue;
    // A line for a source map's field is for that field only, and no other line is.
    if (line.field !== place.field) continue;
    for (const match of place.window.matchAll(line.text)) {
      if (match.index <= place.start && match.index + match[0].length >= place.end) return line.id;
    }
  }
  return undefined;
}

interface ArchiveNode {
  readonly files?: Record<string, ArchiveNode>;
  readonly size?: number;
  readonly offset?: string;
  readonly unpacked?: boolean;
  readonly link?: string;
}

interface Entry {
  readonly path: string;
  readonly name: string;
  // A file's bytes, a link's target; nothing for a folder.
  readonly content: Buffer | undefined;
}

function readExactly(descriptor: number, length: number, position: number, what: string): Buffer {
  const buffer = Buffer.alloc(length);
  if (NodeFS.readSync(descriptor, buffer, 0, length, position) !== length) {
    throw new Error(`fork-brand audit: ${what} ends before its ${length} byte(s) are read`);
  }
  return buffer;
}

// An Electron app archive: a size-prefixed JSON index, then the files end to end. A file the
// index marks as unpacked must lie whole beside the archive, behind no link, where the walk of
// the folder reads it.
function* archiveEntries(path: string, shown: string): Generator<Entry> {
  const unpacked = `${NodeFS.realpathSync(path)}.unpacked`;
  const descriptor = NodeFS.openSync(path, "r");
  try {
    const head = readExactly(descriptor, 16, 0, shown);
    const base = 8 + head.readUInt32LE(4);
    const index = readExactly(descriptor, head.readUInt32LE(12), 16, shown).toString("utf8");
    const pending: Array<readonly [string, ArchiveNode]> = [["", JSON.parse(index) as ArchiveNode]];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const [at, node] = next;
      for (const [name, entry] of Object.entries(node.files ?? {})) {
        const inner = `${at}/${name}`;
        const entryPath = `${shown}:${inner}`;
        if (entry.files !== undefined) {
          yield { path: entryPath, name, content: undefined };
          pending.push([inner, entry]);
        } else if (entry.link !== undefined) {
          yield { path: entryPath, name, content: Buffer.from(entry.link) };
        } else if (entry.unpacked === true) {
          const beside = NodePath.join(unpacked, inner);
          const found = NodeFS.lstatSync(beside, { throwIfNoEntry: false });
          const whole = found?.isFile() === true && found.size === entry.size;
          if (!whole || NodeFS.realpathSync(beside) !== beside) {
            throw new Error(`fork-brand audit: ${entryPath} is not whole beside the archive`);
          }
          yield { path: entryPath, name, content: undefined };
        } else {
          const offset = Number(entry.offset);
          if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(entry.size)) {
            throw new Error(`fork-brand audit: ${entryPath} has no size or place in the archive`);
          }
          const content = readExactly(descriptor, entry.size ?? 0, base + offset, entryPath);
          yield { path: entryPath, name, content };
        }
      }
    }
  } finally {
    NodeFS.closeSync(descriptor);
  }
}

// Every file, folder and link of an artifact; archives are opened, links are read, not followed.
function* entries(root: string, directory = root): Generator<Entry> {
  for (const entry of NodeFS.readdirSync(directory, { withFileTypes: true })) {
    const full = NodePath.join(directory, entry.name);
    const path = NodePath.relative(root, full).split(NodePath.sep).join("/");
    if (entry.isSymbolicLink()) {
      yield { path, name: entry.name, content: Buffer.from(NodeFS.readlinkSync(full)) };
    } else if (entry.isDirectory()) {
      yield { path, name: entry.name, content: undefined };
      yield* entries(root, full);
    } else if (entry.isFile() && entry.name.endsWith(".asar")) {
      yield { path, name: entry.name, content: undefined };
      yield* archiveEntries(full, path);
    } else {
      yield {
        path,
        name: entry.name,
        content: entry.isFile() ? NodeFS.readFileSync(full) : undefined,
      };
    }
  }
}

type Text = readonly [field: string | undefined, text: string];

// A list of texts, as a source map's names, its sources and their content are.
function isTextList(value: unknown): boolean {
  if (value === undefined) return true;
  return Array.isArray(value) && value.every((item) => item === null || typeof item === "string");
}

// A version 3 source map is read field by field, each with its name, so that a line can be for
// one field. Any other file is one text, byte for byte: one that only ends in .map, one whose
// lists are not lists of text, and one that reading as JSON would lose a name from.
function texts(file: string, content: Buffer): ReadonlyArray<Text> {
  const raw = content.toString("latin1");
  const whole: ReadonlyArray<Text> = [[undefined, raw]];
  if (!file.endsWith(".map")) return whole;
  let map: unknown;
  try {
    map = JSON.parse(content.toString("utf8"));
  } catch {
    return whole;
  }
  if (typeof map !== "object" || map === null) return whole;
  const { version, mappings, names, sources, sourcesContent } = map as Record<string, unknown>;
  if (version !== 3 || typeof mappings !== "string") return whole;
  if (![names, sources, sourcesContent].every(isTextList)) return whole;
  const fields = Object.entries(map as Record<string, unknown>).map(
    ([field, value]) => [field, `${JSON.stringify(field)}:${JSON.stringify(value)}`] as const,
  );
  // JSON keeps only the last of two fields of one name; the first is still in the file.
  const inFields = fields.reduce((sum, [, text]) => sum + allForms(text), 0);
  return allForms(raw) > inFields ? whole : fields;
}

interface Listed {
  readonly module?: unknown;
  readonly file?: unknown;
}
const LISTED_COPY = /^[a-f0-9]{8}$/;
const LISTED_CHUNK = /^(?:app|server)\.asar\/apps\/server\/dist\/[^/\\]+\.mjs$/;

// The list a prepared cache ships with: which chunk each of its files is the compiled copy of.
// Held to what the program itself accepts in it (scripts/lib/server-compile-cache.ts), and no
// file may be listed twice.
function copiesListed(path: string, content: Buffer, originals: Map<string, string>): void {
  const list = JSON.parse(content.toString("utf8")) as { readonly entries?: unknown };
  const folder = NodePath.posix.dirname(path);
  for (const entry of Array.isArray(list.entries) ? list.entries : []) {
    const { module, file } = (entry ?? {}) as Listed;
    const copy = typeof file === "string" && LISTED_COPY.test(file) ? `${folder}/${file}` : "";
    const chunk = typeof module === "string" && LISTED_CHUNK.test(module) ? module : "";
    if (copy === "" || chunk === "" || originals.has(copy)) {
      throw new Error(`fork-brand audit: ${path} lists an entry the program would refuse`);
    }
    const original = `${NodePath.posix.dirname(folder)}/${chunk.replace(".asar/", ".asar:/")}`;
    originals.set(copy, original);
  }
}

interface Count {
  places: number;
  readonly files: Set<string>;
  readonly tokens: Map<string, number>;
}

function audit(roots: ReadonlyMap<AuditArtifact, string>, report: string | undefined): number {
  const lines = prepare(AUDIT_LINES);
  const twice = AUDIT_COPIES.find((copy) => lines.some((line) => line.id === copy.id));
  if (twice !== undefined) throw new Error(`fork-brand audit: two lines are called "${twice.id}"`);
  const nameLines = prepare(AUDIT_NAME_LINES.map((line) => ({ ...line, text: line.path })));
  const counts = new Map<string, Count>();
  const unexpected = new Map<string, Array<string>>();
  const tally = (key: string, path: string, token: string) => {
    const count = counts.get(key) ?? { places: 0, files: new Set(), tokens: new Map() };
    count.places += 1;
    count.files.add(path);
    count.tokens.set(token, (count.tokens.get(token) ?? 0) + 1);
    counts.set(key, count);
  };
  const miss = (place: Source, what: string) => {
    const field = place.field === undefined ? "" : `#${place.field}`;
    const key = `${place.artifact}: ${place.path}${field}`;
    unexpected.set(key, [...(unexpected.get(key) ?? []), what]);
  };
  const totals = new Map<AuditArtifact, { files: number; places: number; names: number }>();
  for (const [artifact, root] of roots) {
    const total = { files: 0, places: 0, names: 0 };
    totals.set(artifact, total);
    const copies = AUDIT_COPIES.filter((copy) => copy.artifacts.includes(artifact));
    // For the files that are copies: which file each is a copy of, and what the lines expect.
    const originals = new Map<string, string>();
    const expected = new Map<string, Set<string>>();
    const waiting: Array<Place> = [];
    for (const { path, name, content } of entries(root)) {
      const file = stablePath(path);
      const stableName = stablePath(`/${name}`).slice(1);
      // A long form counts in the name as it is; the bare "t3" only once a hash is taken out.
      const hidden = longForms(name) !== longForms(stableName);
      if (hidden || /t3/i.test(stableName)) {
        total.names += 1;
        const place: Place = {
          artifact,
          path,
          file,
          field: undefined,
          token: name,
          core: name,
          window: file,
          start: file.length - stableName.length,
          end: file.length,
        };
        // A long form the hash pattern took out is in no line's text: a person must read it.
        const known = !hidden && file.endsWith(stableName);
        const id = known ? lineFor(place, nameLines) : undefined;
        if (id === undefined) miss(place, "the name itself");
        else tally(`${artifact} name ${id}`, path, stableName);
      }
      if (content === undefined) continue;
      total.files += 1;
      if (copies.some((copy) => copy.list.test(file))) copiesListed(path, content, originals);
      for (const [field, text] of texts(file, content)) {
        for (const place of placesIn({ artifact, path, file, field }, text)) {
          total.places += 1;
          const id = lineFor(place, lines);
          if (id === undefined) {
            waiting.push(place);
          } else {
            tally(`${artifact} ${id}`, path, place.token);
            expected.set(path, (expected.get(path) ?? new Set()).add(place.core));
          }
        }
      }
    }
    for (const place of waiting) {
      const copy = copies.find((line) => line.files.test(place.file));
      const original = copy === undefined ? undefined : originals.get(place.path);
      const known = original !== undefined && expected.get(original)?.has(place.core) === true;
      if (copy !== undefined && known) {
        tally(`${artifact} ${copy.id}`, place.path, place.token);
      } else {
        const around = place.window.slice(Math.max(0, place.start - 70), place.end + 70);
        miss(place, `${place.token} in ${JSON.stringify(around)}`);
      }
    }
  }
  // A line is judged only when every artifact it names was read: it may live in one not built.
  const stale: Array<string> = [];
  let notJudged = 0;
  const judged = [
    ...[...lines, ...AUDIT_COPIES].map((line) => [line.id, line.artifacts] as const),
    ...nameLines.map((line) => [`name ${line.id}`, line.artifacts] as const),
  ];
  for (const [key, artifacts] of judged) {
    if (!artifacts.every((artifact) => roots.has(artifact))) {
      notJudged += 1;
    } else if (!artifacts.some((artifact) => counts.has(`${artifact} ${key}`))) {
      stale.push(key);
    }
  }
  if (report !== undefined) {
    const record = {
      totals: Object.fromEntries(totals),
      lines: Object.fromEntries(
        [...counts].map(([key, count]) => [
          key,
          {
            places: count.places,
            files: count.files.size,
            tokens: Object.fromEntries([...count.tokens].sort((a, b) => b[1] - a[1])),
          },
        ]),
      ),
      unexpected: Object.fromEntries(unexpected),
      stale,
    };
    // Written beside the earlier report, then put in its place: a failed write loses nothing,
    // and nothing but a file is ever replaced.
    if (NodeFS.lstatSync(report, { throwIfNoEntry: false })?.isFile() === false) {
      throw new Error(`fork-brand audit: ${report} is there and is not a file`);
    }
    const partial = `${report}.${process.pid}.partial`;
    NodeFS.writeFileSync(partial, `${JSON.stringify(record, null, 1)}\n`, { flag: "wx" });
    NodeFS.renameSync(partial, report);
  }
  for (const [artifact, total] of totals) {
    console.log(
      `fork-brand audit: ${artifact}: ${total.files} file(s) and link(s) read, ${total.places} place(s) and ${total.names} name(s) hold an upstream form`,
    );
  }
  const missed = [...unexpected.values()].reduce((sum, list) => sum + list.length, 0);
  if (missed > 0) {
    console.error(
      `fork-brand audit: ${missed} place(s) in ${unexpected.size} file(s) that no line of the table expects (up to ${SHOWN} shown for each; --report has all):`,
    );
    for (const [file, list] of unexpected) {
      console.error(`  ${file} (${list.length})`);
      for (const what of [...new Set(list)].slice(0, SHOWN)) console.error(`    ${what}`);
    }
  }
  console.log(
    `fork-brand audit: read ${[...roots.keys()].join(", ")}; ${notJudged} line(s) name an artifact that was not read and were not judged for being stale`,
  );
  if (stale.length > 0) {
    console.error(
      `fork-brand audit: ${stale.length} line(s) of the table that nothing matches any more: ${stale.join(", ")}`,
    );
  }
  if (missed > 0 || stale.length > 0) {
    console.error("fork-brand audit: read what changed, then bring audit-table.ts up to date");
    return 1;
  }
  const all = lines.length + nameLines.length + AUDIT_COPIES.length;
  console.log(`fork-brand audit: every place is expected by one of ${all} line(s)`);
  return 0;
}

// The report's folder as it really is, so that a link cannot lead the report into an artifact.
function realReportPath(report: string): string {
  return NodePath.join(NodeFS.realpathSync(NodePath.dirname(report)), NodePath.basename(report));
}

// 0 every place expected; 1 a place or a line is not; 2 called wrongly; 3 something unreadable.
function main(argv: ReadonlyArray<string>): number {
  const usage = "node fork/brand/audit.ts [--report <file>] desktop=<dir> cli=<dir> web=<dir>";
  const reportAt = argv.indexOf("--report");
  const report = reportAt === -1 ? undefined : argv[reportAt + 1];
  const roots = new Map<AuditArtifact, string>();
  try {
    for (const [index, argument] of argv.entries()) {
      if (reportAt !== -1 && (index === reportAt || index === reportAt + 1)) continue;
      const cut = argument.indexOf("=");
      const artifact = ARTIFACTS.find((known) => known === argument.slice(0, Math.max(cut, 0)));
      const given = NodePath.resolve(argument.slice(cut + 1));
      if (NodeFS.statSync(given, { throwIfNoEntry: false })?.isDirectory() !== true) {
        console.error(`fork-brand audit: ${given} is not a folder: ${usage}`);
        return 2;
      }
      // The folder as it really is, so that one folder cannot be given under two names.
      const directory = NodeFS.realpathSync(given);
      const twice = artifact !== undefined && roots.has(artifact);
      if (artifact === undefined || twice || [...roots.values()].includes(directory)) {
        console.error(`fork-brand audit: "${argument}" is no artifact or is given twice: ${usage}`);
        return 2;
      }
      roots.set(artifact, directory);
    }
    if (roots.size === 0 || (reportAt !== -1 && report === undefined)) {
      console.error(`usage: ${usage}`);
      return 2;
    }
    const reportPath = report === undefined ? undefined : realReportPath(report);
    for (const root of reportPath === undefined ? [] : roots.values()) {
      if (!NodePath.relative(root, reportPath ?? "").startsWith(`..${NodePath.sep}`)) {
        console.error(`fork-brand audit: the report ${reportPath} is inside an artifact`);
        return 2;
      }
    }
    return audit(roots, reportPath);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 3;
  }
}

process.exitCode = main(process.argv.slice(2));
