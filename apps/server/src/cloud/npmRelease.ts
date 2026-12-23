import {
  ServerNpmReleaseError,
  ServerNpmReleaseInput,
  type ServerNpmRelease,
} from "@t3tools/contracts/server";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { resolveNewestVersion } from "../cli/update.ts";

const decodeInput = Schema.decodeUnknownEffect(ServerNpmReleaseInput);

export class NpmRelease extends Context.Service<
  NpmRelease,
  {
    readonly get: (
      input: ServerNpmReleaseInput,
    ) => Effect.Effect<ServerNpmRelease | null, ServerNpmReleaseError>;
  }
>()("t3/cloud/npmRelease") {}

export const make = Effect.fn("NpmRelease.make")(function* () {
  // This build is not on npm. The updater's own lookup answers, so a version offered here is one
  // the updater can install.
  const cache = yield* Cache.makeWith(
    Effect.fn("NpmRelease.lookup")(function* (spec: string) {
      if (spec !== "latest" && spec !== "nightly") {
        return yield* new ServerNpmReleaseError({ reason: "Only a release track can be checked." });
      }
      return yield* resolveNewestVersion(spec === "latest" ? "stable" : "nightly").pipe(
        Effect.map((version): ServerNpmRelease => ({ version })),
        Effect.catchIf(
          (error) => error.unpublished === true,
          () => Effect.succeed(null),
        ),
        Effect.mapError((error) => new ServerNpmReleaseError({ reason: error.reason })),
      );
    }),
    {
      capacity: 32,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.minutes(1) : Duration.zero),
    },
  );
  return NpmRelease.of({
    get: Effect.fn("NpmRelease.get")(function* (input) {
      const { spec } = yield* decodeInput(input).pipe(
        Effect.mapError(
          // oxlint-disable-next-line t3code/require-error-cause -- RPC wire error with no cause field; the reason already names the invalid input
          () => new ServerNpmReleaseError({ reason: "Invalid release version or track." }),
        ),
      );
      return yield* Cache.get(cache, spec);
    }),
  });
});

export const layer = Layer.effect(NpmRelease, make());
