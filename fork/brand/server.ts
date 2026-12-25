import type { UserConfig } from "vite-plus";

import { forkBrandPlugin } from "./vite-plugin.ts";

// What something outside this build reads, so it stays as upstream wrote it: the global a saved
// workflow file reads and the messages naming its call; the trailer and the title that mark
// checkpoint commits and Claude's compaction copies, which any build may have written; and the
// label prefix a linked server strips, where it is declared, so a whole build that lost it stops.
const keep = [
  "T3: {",
  "T3.workflow",
  "T3-Head-Moved-At",
  "T3 Code (background compaction)",
  'LINK_CLIENT_NAME_PREFIX = "T3 Code',
];
// Kept when a build has them: that prefix's whole value, as written and as the finished file
// escapes it; and other people's things in packages the server may not bundle (upstream's other
// product, which a theme is named after, its GitHub App and its company).
const keepIfThere = [
  "T3 Code · ",
  "T3 Code \\u00B7 ",
  "T3 Chat",
  "T3-Chat",
  "T3 Code for GitHub",
  "T3 Tools",
];
// The client name Codex's service lists models by.
const protect = ['CODEX_CLIENT_NAME = "T3 Code"'];

// The server is packed three times from one configuration. The output the desktop app carries
// and the embedded command line are the whole server; the download's one-file starter is a part.
const forkBrandServer = (options: { readonly whole: boolean }) =>
  forkBrandPlugin({ keep, keepIfThere, protect, partial: !options.whole });

/** Upstream's build settings of the server, with ours around them (applyBuildSettings in fork/apply.ts). */
export function forkServerSettings(upstream: UserConfig): UserConfig {
  const { pack } = upstream;
  if (pack === undefined || Array.isArray(pack)) {
    throw new Error("fork-brand: the server is no longer packed by one job; read what changed");
  }
  return {
    ...upstream,
    pack: {
      ...pack,
      plugins: [
        pack.plugins,
        // "1" is the one-file starter of the download, as upstream's settings read it.
        forkBrandServer({ whole: process.env.T3CODE_PACK_EXE !== "1" }),
      ],
    },
  };
}
