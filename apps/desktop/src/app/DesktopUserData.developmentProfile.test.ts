import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { resolveUserDataPath } from "./DesktopUserData.ts";

it.effect("uses its own development profile beside an older app's", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-dev-profile-" });
    yield* fs.makeDirectory(path.join(directory, "T3 Code (Dev)"));
    assert.equal(
      yield* resolveUserDataPath({
        appDataDirectory: directory,
        isDevelopment: true,
        platform: "linux",
      }),
      path.join(directory, "t3code-dev"),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
