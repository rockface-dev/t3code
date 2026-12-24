import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import packageJson from "../../package.json" with { type: "json" };
import {
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
} from "../serverRuntimeState.ts";

/** The record of a running server, with this process standing in for it. */
export const recordServer = Effect.fn("recordServer")(function* (
  baseDir: string,
  serviceManaged = true,
) {
  yield* persistServerRuntimeState({
    path: `${baseDir}/userdata/server-runtime.json`,
    state: yield* makePersistedServerRuntimeState({
      config: { host: undefined, devUrl: undefined },
      port: 3773,
      serviceManaged,
    }),
  });
});

export const answer = async () =>
  Response.json({
    environmentId: "service-test-environment",
    label: "service-test",
    platform: { os: "linux", arch: "x64" },
    serverVersion: packageJson.version,
    capabilities: {},
  });

/** Runs a command that waits for the server of `baseDir`, beside one that answers. */
export const besideRunningServer =
  (baseDir: string) =>
  <A, E, R>(command: Effect.Effect<A, E, R>) =>
    recordServer(baseDir).pipe(
      Effect.andThen(command),
      Effect.provideService(FetchHttpClient.Fetch, answer),
    );
