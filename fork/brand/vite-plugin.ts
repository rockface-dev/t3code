// oxlint-disable effecttsgo/node-builtin-import -- Vite's build plugin runs before an Effect runtime exists.
// Renames upstream's product names in a finished build to this fork's (fork/identity.json "brand"),
// and wraps the translation library's hash module so a renamed sentence still finds its
// translation, which is stored under a hash of upstream's text. Why and how: fork/README.md, "Names".
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Plugin } from "vite-plus";

export interface ForkBrandName {
  readonly upstream: string;
  readonly ours: string;
  // Renamed only as a whole word ("T3 home", never "T3CODE_HOME"); as an identifier it is renamed in every chunk alike.
  readonly alone?: boolean;
}

export interface ForkBrandOptions {
  // Texts that hold an upstream name as the name of a real thing. They stay, and each must be in the output.
  readonly keep?: ReadonlyArray<string>;
  // Kept like `keep`, but not required: a text of a package this build may or may not bundle.
  readonly keepIfThere?: ReadonlyArray<string>;
  // Code that gives another program a value spelled like a product name (`NAME = "T3 Code"`). The
  // value stays upstream's: it is written backwards and turned round when the program runs.
  readonly protect?: ReadonlyArray<string>;
  readonly skipFiles?: ReadonlyArray<string>;
  // Set where the build bundles the translation library: its hash wrapper must then be in the output.
  readonly translations?: boolean;
  // Also rename text files the build copied into its output directory (a web app's public files).
  readonly copiedFiles?: boolean;
  // One of several builds into one output (a preload beside the main program): kept texts may be absent.
  readonly partial?: boolean;
  // The file this build is for. A test of upstream's builds the same job from a few stand-in lines
  // with none of the kept texts: under the test runner, a build without this file is not asked for them.
  readonly realEntry?: string;
  readonly names?: ReadonlyArray<ForkBrandName>;
}

const HASH_MODULE = "generaltranslation/id";
const WRAPPER_PREFIX = "\0fork-brand:hash:";
const TEXT_FILE = /\.(?:m?js|cjs|css|html|json|webmanifest|txt|xml|svg)$/;
// Characters that need no escape inside quoted or back-quoted JavaScript, HTML or JSON.
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 -]*[A-Za-z0-9]$/;
const HASHED_FILE = /[-.][A-Za-z0-9_-]{8}\.[a-z]+$/;
const BUILT_CODE = /\.(?:m?js|cjs)$/;
// Where a name that stands alone may start: after anything but an identifier's character, or right
// after an escape in code not yet minified ("Created\nT3 threads", where the "n" is no letter).
// Only escapes of a space or a break count: the escape of a letter ("\x41") is that letter.
const WORD_START = String.raw`(?:(?<![A-Za-z0-9_$])|(?<=(?<!\\)(?:\\\\)*\\(?:[nrtvf]|u00[aA]0|u20[0-9A-Fa-f]{2}|x[aA]0|x20)))`;
const WORD_END = "(?![A-Za-z0-9_$])";
// Words that follow an identifier and a space in code; anything else after "T3 " is a sentence.
const CODE_WORD = String.raw`(?:as|in|of|instanceof|from|extends)\b`;

// The wrapper holds every name backwards, so no name is in its text for the rename or the checks to meet.
const backwards = (text: string) => [...text].reverse().join("");

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function readForkBrandNames(): ReadonlyArray<ForkBrandName> {
  const identityPath = NodePath.join(import.meta.dirname, "..", "identity.json");
  const identity: unknown = JSON.parse(NodeFS.readFileSync(identityPath, "utf8"));
  const brand =
    typeof identity === "object" && identity !== null && "brand" in identity
      ? identity.brand
      : undefined;
  if (!Array.isArray(brand)) throw new Error(`${identityPath}: "brand" must be a list of names`);
  return brand.map((entry: unknown, index) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      !("upstream" in entry) ||
      !("ours" in entry) ||
      typeof entry.upstream !== "string" ||
      typeof entry.ours !== "string"
    ) {
      throw new Error(`${identityPath}: brand[${index}] needs "upstream" and "ours"`);
    }
    const alone = "alone" in entry && entry.alone === true;
    return { upstream: entry.upstream, ours: entry.ours, ...(alone ? { alone } : {}) };
  });
}

// Other ways a name with a space is written, renamed too: translators join it to the next word
// with hyphens ("T3-Code-Version"), and an address holds it encoded ("name=T3%20Code").
export function withWrittenForms(
  names: ReadonlyArray<ForkBrandName>,
): ReadonlyArray<ForkBrandName> {
  const spaced = names.filter((name) => name.upstream.includes(" "));
  const written = ["-", "%20"].flatMap((joint) =>
    spaced.map((name) => ({
      upstream: name.upstream.replaceAll(" ", joint),
      ours: name.ours.replaceAll(" ", joint),
    })),
  );
  return [...names, ...written];
}

function checkOptions(names: ReadonlyArray<ForkBrandName>, keep: ReadonlyArray<string>): void {
  if (names.length === 0) throw new Error("fork-brand: no names to rename");
  for (const { upstream, ours } of names) {
    if (!SAFE_NAME.test(upstream) || !SAFE_NAME.test(ours)) {
      throw new Error(
        `fork-brand: "${upstream}" -> "${ours}": a name may hold only letters, digits, spaces and hyphens`,
      );
    }
    const held = names.find((other) => ours.includes(other.upstream));
    if (held) throw new Error(`fork-brand: "${ours}" holds the upstream name "${held.upstream}"`);
  }
  if (new Set(names.map((name) => name.upstream)).size !== names.length) {
    throw new Error("fork-brand: an upstream name is listed twice");
  }
  if (new Set(names.map((name) => name.ours)).size !== names.length) {
    throw new Error("fork-brand: two names of ours are the same");
  }
  for (const text of keep) {
    if (!names.some((name) => text.includes(name.upstream))) {
      throw new Error(`fork-brand: the kept text ${JSON.stringify(text)} holds no upstream name`);
    }
  }
}

const QUOTED = /"([^"\\]*)"/g;
// Each protected text with the form it gets: its one quoted value backwards, reversed at run time.
function protectedForms(
  names: ReadonlyArray<ForkBrandName>,
  protect: ReadonlyArray<string>,
): ReadonlyArray<readonly [string, string]> {
  return protect.map((text) => {
    const quoted = [...text.matchAll(QUOTED)];
    const value = quoted.length === 1 ? quoted[0]?.[1] : undefined;
    if (value === undefined || !SAFE_NAME.test(value)) {
      throw new Error(`fork-brand: ${JSON.stringify(text)} must hold one plain quoted value`);
    }
    const turned = backwards(value);
    if (names.some((name) => turned.includes(name.upstream) || turned.includes(name.ours))) {
      throw new Error(`fork-brand: ${JSON.stringify(text)} holds a name when read backwards`);
    }
    return [text, text.replace(`"${value}"`, `"${turned}".split("").reverse().join("")`)] as const;
  });
}

export interface RenameResult {
  readonly text: string;
  readonly renamed: number;
  readonly kept: ReadonlyMap<string, number>;
}

export function renameText(
  text: string,
  names: ReadonlyArray<ForkBrandName>,
  keep: ReadonlyArray<string>,
): RenameResult {
  const kept = new Map<string, number>();
  let renamed = 0;
  const byUpstream = new Map(names.map((name) => [name.upstream, name.ours]));
  const alone = new Set(names.filter((name) => name.alone === true).map((name) => name.upstream));
  // Longest first: a kept text holds an upstream name and must win over it.
  const keepSet = new Set(keep);
  const alternatives = [...keepSet, ...byUpstream.keys()]
    .sort((left, right) => right.length - left.length)
    .map((text) =>
      alone.has(text) ? `${WORD_START}${escapeRegExp(text)}${WORD_END}` : escapeRegExp(text),
    );
  const next = text.replace(new RegExp(alternatives.join("|"), "g"), (match) => {
    if (keepSet.has(match)) {
      kept.set(match, (kept.get(match) ?? 0) + 1);
      return match;
    }
    renamed += 1;
    return byUpstream.get(match) ?? match;
  });
  return { text: next, renamed, kept };
}

// A name that stands alone and still begins a sentence after the rename ("T3 threads"): one the
// whole-word rule missed. Looked for only in code not yet minified: its identifiers are the source's.
export function aloneLeft(
  text: string,
  names: ReadonlyArray<ForkBrandName>,
  keep: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const alone = names.filter((name) => name.alone === true).map((name) => name.upstream);
  if (alone.length === 0) return [];
  const keepSet = new Set(keep);
  const alternatives = [
    ...[...keepSet].sort((left, right) => right.length - left.length).map(escapeRegExp),
    ...alone.map((name) => `${escapeRegExp(name)}(?= (?!${CODE_WORD})[A-Za-z])`),
  ];
  const found: Array<string> = [];
  for (const match of text.matchAll(new RegExp(alternatives.join("|"), "g"))) {
    if (keepSet.has(match[0])) continue;
    found.push(text.slice(Math.max(0, match.index - 40), match.index + 40));
  }
  return found;
}

// Longest of ours first, so a name of ours inside a longer one is not put back alone.
function byOurLength(names: ReadonlyArray<ForkBrandName>): ReadonlyArray<number> {
  return names
    .map((_, index) => index)
    .sort((left, right) => (names[right]?.ours.length ?? 0) - (names[left]?.ours.length ?? 0));
}

// Our name where the rename can have put it: anywhere, or for a name that stands alone only as a
// word of its own, so the way back is as narrow as the way there.
const oursPattern = (name: ForkBrandName) =>
  name.alone === true
    ? `${WORD_START}${escapeRegExp(name.ours)}${WORD_END}`
    : escapeRegExp(name.ours);

// What the wrapper does to a text before hashing, here for whole chunks.
export function putBack(text: string, names: ReadonlyArray<ForkBrandName>): string {
  let next = text;
  for (const index of byOurLength(names)) {
    const name = names[index];
    if (name) next = next.replace(new RegExp(oursPattern(name), "g"), () => name.upstream);
  }
  return next;
}

function firstDifference(left: string, right: string): string {
  let index = 0;
  while (index < left.length && left[index] === right[index]) index += 1;
  return left.slice(Math.max(0, index - 40), index + 60);
}

function wrapperSource(names: ReadonlyArray<ForkBrandName>, hashModuleId: string): string {
  // Each of our names as the pattern putBack uses, and upstream's name for it, both backwards.
  const pairs = byOurLength(names).flatMap((index) => {
    const name = names[index];
    return name ? [[backwards(oursPattern(name)), backwards(name.upstream)]] : [];
  });
  return [
    `import { hashSource as upstreamHashSource } from ${JSON.stringify(hashModuleId)};`,
    `export * from ${JSON.stringify(hashModuleId)};`,
    `const forwards = (text) => [...text].reverse().join("");`,
    `const pairs = ${JSON.stringify(pairs)}.map(([ours, upstream]) => [new RegExp(forwards(ours), "g"), forwards(upstream)]);`,
    `function back(value) {`,
    `  if (typeof value === "string") {`,
    `    let text = value;`,
    `    for (const [ours, upstream] of pairs) text = text.replace(ours, () => upstream);`,
    `    return text;`,
    `  }`,
    `  if (Array.isArray(value)) return value.map(back);`,
    `  if (value !== null && typeof value === "object") {`,
    `    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, back(entry)]));`,
    `  }`,
    `  return value;`,
    `}`,
    `export function hashSource(input, hashFunction) {`,
    `  const original = { ...input, source: back(input.source) };`,
    `  if (input.context !== undefined) original.context = back(input.context);`,
    `  return upstreamHashSource(original, hashFunction);`,
    `}`,
    ``,
  ].join("\n");
}

export function forkBrandPlugin(options: ForkBrandOptions = {}): Plugin {
  const given = options.names ?? readForkBrandNames();
  const required = options.keep ?? [];
  const keep = [...required, ...(options.keepIfThere ?? [])];
  checkOptions(given, keep);
  const protect = protectedForms(given, options.protect ?? []);
  const protectedSeen = new Set<string>();
  const names = withWrittenForms(given);
  const skipFiles = new Set(options.skipFiles ?? []);
  // Minified code makes two-character identifiers of its own, so in built code a name that stands alone is not looked for.
  const whole = names.filter((name) => name.alone !== true);
  let renamed = 0;
  let wrappers = 0;
  let longestChunkLines = 0;
  const kept = new Map<string, number>();
  const count = (result: RenameResult) => {
    renamed += result.renamed;
    for (const [text, found] of result.kept) kept.set(text, (kept.get(text) ?? 0) + found);
  };

  return {
    name: "fork:brand",
    apply: "build",
    enforce: "pre",
    renderStart() {
      renamed = 0;
      wrappers = 0;
      longestChunkLines = 0;
      kept.clear();
      protectedSeen.clear();
    },
    async resolveId(source, importer, resolveOptions) {
      if (source !== HASH_MODULE) return null;
      const resolved = await this.resolve(source, importer, { ...resolveOptions, skipSelf: true });
      if (resolved === null || resolved.external) {
        return this.error(`fork-brand: cannot wrap ${HASH_MODULE} as imported by ${importer}`);
      }
      return `${WRAPPER_PREFIX}${resolved.id}`;
    },
    load(id) {
      if (!id.startsWith(WRAPPER_PREFIX)) return null;
      return wrapperSource(names, id.slice(WRAPPER_PREFIX.length));
    },
    // Chunks are renamed before their names are hashed, so a renamed file never keeps an old URL.
    renderChunk(source, chunk) {
      let code = source;
      for (const [text, form] of protect) {
        if (!code.includes(text)) continue;
        protectedSeen.add(text);
        code = code.replaceAll(text, () => form);
      }
      const result = renameText(code, names, keep);
      // The wrapper puts names back the same way; where this is not exact, a hash would change.
      const restored = putBack(result.text, names);
      if (restored !== code) {
        this.error(
          `fork-brand: putting the names back does not give ${chunk.name} as it was, near ${JSON.stringify(firstDifference(restored, code))}; one of our names is already in the text, or two names overlap`,
        );
      }
      const missed = aloneLeft(result.text, names, keep);
      if (missed.length > 0) {
        this.error(
          `fork-brand: ${missed.length} name(s) that stand alone were not renamed in ${chunk.name}, first near ${JSON.stringify(missed[0])}`,
        );
      }
      count(result);
      longestChunkLines = Math.max(longestChunkLines, code.split("\n").length);
      if (Object.keys(chunk.modules).some((id) => id.startsWith(WRAPPER_PREFIX))) wrappers += 1;
      return result.text === source ? null : { code: result.text, map: null };
    },
    generateBundle(_outputOptions, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk") continue;
        const left = renameText(file.code, whole, keep).renamed;
        if (left > 0) this.error(`fork-brand: ${left} upstream name(s) left in ${file.fileName}`);
      }
    },
    // What is not a chunk (the page, a worker, copied public files) is renamed where it was written.
    writeBundle(outputOptions, bundle) {
      const directory = outputOptions.dir;
      if (directory === undefined) {
        return this.error("fork-brand: the build has no output directory");
      }
      const emitted = Object.values(bundle)
        .filter((file) => file.type !== "chunk")
        .map((file) => file.fileName);
      // Only what the build emitted can carry a content hash in its name; copied files never do.
      const mayBeHashed = new Set(emitted.filter((fileName) => HASHED_FILE.test(fileName)));
      const copied =
        options.copiedFiles === true
          ? NodeFS.readdirSync(directory, { recursive: true, withFileTypes: true })
              .filter((entry) => entry.isFile())
              .map((entry) =>
                NodePath.relative(directory, NodePath.join(entry.parentPath, entry.name))
                  .split(NodePath.sep)
                  .join("/"),
              )
              .filter((fileName) => !(fileName in bundle))
          : [];
      const renamedAfterNaming: Array<string> = [];
      for (const fileName of [...emitted, ...copied]) {
        if (!TEXT_FILE.test(fileName) || skipFiles.has(NodePath.basename(fileName))) continue;
        const path = NodePath.join(directory, fileName);
        if (!NodeFS.existsSync(path)) continue;
        const before = NodeFS.readFileSync(path, "utf8");
        const built = BUILT_CODE.test(fileName) && !copied.includes(fileName);
        const result = renameText(before, built ? whole : names, keep);
        count(result);
        if (result.text === before) continue;
        NodeFS.writeFileSync(path, result.text);
        if (mayBeHashed.has(fileName)) renamedAfterNaming.push(fileName);
      }
      if (renamedAfterNaming.length > 0) {
        this.error(
          `fork-brand: renamed after their names were hashed, so a cached copy would keep the old text: ${renamedAfterNaming.join(", ")}; give the build that makes them (a worker's) this plugin too`,
        );
      }
      const { realEntry } = options;
      const standIn =
        process.env.VITEST === "true" &&
        realEntry !== undefined &&
        !Object.values(bundle).some((file) => file.type === "chunk" && realEntry in file.modules);
      const partial = options.partial === true || standIn;
      for (const text of partial ? [] : required) {
        if (!kept.has(text)) {
          this.error(
            `fork-brand: the kept text ${JSON.stringify(text)} is no longer in the output; read what upstream changed and update the list`,
          );
        }
      }
      for (const [text] of partial ? [] : protect) {
        if (!protectedSeen.has(text)) {
          this.error(
            `fork-brand: the protected text ${JSON.stringify(text)} is no longer in the output; read what upstream changed and update the list`,
          );
        }
      }
      if (options.translations === true && !standIn && wrappers === 0) {
        this.error(
          `fork-brand: the wrapper for ${HASH_MODULE} is not in the output, so renamed sentences would lose their translations`,
        );
      }
      this.info(
        `fork-brand: renamed ${renamed} name(s), kept ${[...kept.values()].reduce((sum, value) => sum + value, 0)}, hash wrapper in ${wrappers} chunk(s), longest chunk ${longestChunkLines} line(s) when renamed`,
      );
    },
  };
}
