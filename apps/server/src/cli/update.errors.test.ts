import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestConsole from "effect/testing/TestConsole";

import * as BootService from "../cloud/bootService.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ProcessRunner from "../processRunner.ts";
import { resolveNewestVersion, runUpdate } from "./update.ts";

/** A computer without the background service. The update asks for nothing else before it stops. */
const onlyBusctl = ProcessRunner.ProcessRunner.of({
  run: ({ command }) =>
    command === "busctl"
      ? Effect.succeed({
          stdout: "",
          stderr: "",
          code: ChildProcessSpawner.ExitCode(1),
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        })
      : Effect.die(`unexpected command: ${command}`),
});

it.effect.each([
  { status: 403, says: "Try again in an hour" },
  { status: 429, says: "Try again in an hour" },
  { status: 500, says: "Check the connection" },
])("says what to do when GitHub answers $status to the release list", ({ status, says }) =>
  Effect.gen(function* () {
    const error = yield* resolveNewestVersion("nightly").pipe(
      Effect.flip,
      Effect.provideService(HostProcess.Environment, {}),
      Effect.provideService(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response("", { status }))),
        ),
      ),
    );
    assert.include(error.message, says);
  }),
);

it.effect("names the releases page, never a token, for a version that does not exist", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-no-version-" });
    const error = yield* runUpdate({
      baseDir,
      logsDir: baseDir,
      databasePath: path.join(baseDir, "userdata", "statev2.sqlite"),
      serverRuntimeStatePath: path.join(baseDir, "server-runtime.json"),
      channel: undefined,
      requestedVersion: "99.0.0",
      allowDowngrade: false,
      assumeYes: true,
    }).pipe(
      Effect.flip,
      Effect.provide(
        Layer.mergeAll(
          BootService.layer({ baseDir, logsDir: baseDir, cliVersion: "0.0.0" }).pipe(
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("unexpected request of the service")),
              ),
            ),
          ),
          ManagedPolicy.layerTest(),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, new Response("", { status: 404 })),
              ),
            ),
          ),
          Layer.fresh(TestConsole.layer),
        ).pipe(
          Layer.provideMerge(Layer.succeed(ProcessRunner.ProcessRunner, onlyBusctl)),
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: baseDir } }))),
        ),
      ),
    );

    assert.include(error.message, "There is no t3@99.0.0 for this machine");
    assert.include(error.message, "/releases");
    assert.notInclude(error.message, "token");
  }).pipe(
    Effect.provideService(HostProcess.Platform, "linux"),
    Effect.provideService(HostProcess.Architecture, "x64"),
    Effect.provideService(HostProcess.Environment, { PATH: "" }),
    Effect.provide(NodeServices.layer),
  ),
);
