// oxlint-disable effecttsgo/node-builtin-import -- Vite's config loads this before an Effect runtime exists.
import * as NodePath from "node:path";

import type { UserConfig } from "vite-plus";
import type { Rolldown } from "vite-plus/pack";

import { forkBrandPlugin } from "./vite-plugin.ts";

// Identifiers, not branding: old profile folders the app looks for, the marker in the `t3` launcher
// that both apps write into the shared ~/.t3/bin, and the SnapShots helper's name. And upstream's
// company, which is not ours to rename (the custom-frontend picker's sentence, hidden by apply.ts).
const keep = [
  "T3 Code (Alpha)",
  "T3 Code (Dev)",
  "T3 Code SnapShots",
  "Written by T3 Code: runs the desktop app's bundled t3 CLI.",
  "T3 Tools",
];
const MAIN_ENTRY = "src/main.ts";

interface PackJob {
  readonly entry?: unknown;
  readonly plugins?: Rolldown.RolldownPluginOption;
}

const isMain = (job: PackJob) => Array.isArray(job.entry) && job.entry.includes(MAIN_ENTRY);

// Every job gets the rename, so a job upstream adds later cannot ship upstream's names.
function forkBrandDesktopPack<Job extends PackJob>(jobs: ReadonlyArray<Job>) {
  if (!jobs.some(isMain)) throw new Error(`fork-brand: no pack job builds ${MAIN_ENTRY}`);
  return jobs.map((job) => ({
    ...job,
    plugins: [
      job.plugins,
      isMain(job)
        ? forkBrandPlugin({
            translations: true,
            keep,
            realEntry: NodePath.join(import.meta.dirname, "../../apps/desktop", MAIN_ENTRY),
          })
        : forkBrandPlugin({ partial: true, keep }),
    ],
  }));
}

/** Upstream's build settings of the desktop app, with ours around them (applyBuildSettings in fork/apply.ts). */
export function forkDesktopSettings(upstream: UserConfig): UserConfig {
  const { pack } = upstream;
  if (!Array.isArray(pack)) throw new Error("fork-brand: the desktop app has no list of pack jobs");
  return { ...upstream, pack: forkBrandDesktopPack(pack) };
}
