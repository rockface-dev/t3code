// oxlint-disable effecttsgo/node-builtin-import -- Vite's build plugin runs before an Effect runtime exists.
// Stops a web build that holds a 3D model. Upstream's are Apple's files, without a licence to pass
// them on (fork/README.md, "3D device models"); the command line and the desktop app carry this
// same web build, so no download can hold one either.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Plugin } from "vite-plus";

const MODEL_FILE = /\.(?:glb|gltf|usdz?|usda|usdc|reality)$/i;
// A binary glTF file begins with this, whatever it is called.
const GLB_START = "glTF";
// A small asset is written into the program file as an address that holds the data.
const INLINED_MODEL = /data:model\/[a-z.+-]+[;,]/i;
const TEXT_FILE = /\.(?:m?js|cjs|css|html|json)$/;

function startsAsGlb(path: string): boolean {
  const file = NodeFS.openSync(path, "r");
  try {
    const start = Buffer.alloc(GLB_START.length);
    NodeFS.readSync(file, start, 0, start.length, 0);
    return start.toString("latin1") === GLB_START;
  } finally {
    NodeFS.closeSync(file);
  }
}

/** The files under `directory` that are a 3D model or hold one, as paths from it. */
export function findModels(directory: string): ReadonlyArray<string> {
  return NodeFS.readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => NodePath.join(entry.parentPath, entry.name))
    .filter(
      (path) =>
        MODEL_FILE.test(path) ||
        startsAsGlb(path) ||
        (TEXT_FILE.test(path) && INLINED_MODEL.test(NodeFS.readFileSync(path, "utf8"))),
    )
    .map((path) => NodePath.relative(directory, path))
    .sort();
}

export function forkNoDeviceModels(): Plugin {
  return {
    name: "fork:no-device-models",
    apply: "build",
    // Reads what was written, so a file copied from public/ counts as well.
    writeBundle(outputOptions) {
      if (outputOptions.dir === undefined) {
        return this.error("fork-models: the build has no output directory");
      }
      const found = findModels(outputOptions.dir);
      if (found.length > 0) {
        this.error(
          `fork-models: the build holds ${found.length} 3D model(s): ${found.join(", ")}; read fork/README.md, "3D device models"`,
        );
      }
    },
  };
}
