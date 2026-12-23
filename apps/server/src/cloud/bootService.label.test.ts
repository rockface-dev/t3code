import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import * as BootService from "./bootService.ts";
import { pinnedRuntimePaths } from "./pinnedRuntime.ts";
import { runServicePreflight } from "./servicePreflight.ts";

const version = "1.2.3";

it.effect("a unit written under another name needs no repair", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-boot-service-label-" });
    const runtime = pinnedRuntimePaths(path, baseDir, version, "linux");
    yield* fs.makeDirectory(runtime.versionDir, { recursive: true });
    yield* fs.writeFileString(runtime.entryPath, "");
    yield* fs.writeFileString(runtime.sentinelPath, `${version}\n`);
    // The answers of a systemd that runs the service.
    const answerTo = ({ command, args }: ProcessRunner.ProcessRunInput) => {
      if (command === "busctl") {
        return JSON.stringify({ type: "as", data: [path.join(baseDir, "units")] });
      }
      if (args.includes("__service-preflight")) {
        return JSON.stringify(
          runServicePreflight({
            version,
            databasePath: args[2]!,
            launcherProtocol: Number(args[4]),
          }),
        );
      }
      if (args.includes("show-user")) return "yes\n";
      return args.includes("is-enabled") ? "enabled\n" : "";
    };
    const service = yield* BootService.make({
      baseDir,
      logsDir: baseDir,
      cliVersion: version,
      host: { execPath: "/usr/bin/t3" },
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(
            ProcessRunner.ProcessRunner,
            ProcessRunner.ProcessRunner.of({
              run: (input) =>
                Effect.succeed({
                  stdout: answerTo(input),
                  stderr: "",
                  code: ChildProcessSpawner.ExitCode(0),
                  timedOut: false,
                  stdoutTruncated: false,
                  stderrTruncated: false,
                  stdoutInvalidUtf8: false,
                  stderrInvalidUtf8: false,
                }),
            }),
          ),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("unexpected request")),
          ),
          ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: baseDir } })),
        ),
      ),
    );

    const { unitPath } = yield* service.install();
    const unit = yield* fs.readFileString(unitPath);
    const renamed = unit.replace(/^Description=.*$/m, "Description=Another name");
    expect(renamed).not.toBe(unit);
    yield* fs.writeFileString(unitPath, renamed);
    expect((yield* service.status).current).toBe(true);
    yield* fs.writeFileString(unitPath, renamed.replace("Restart=always", "Restart=no"));
    expect((yield* service.status).current).toBe(false);
  }).pipe(
    Effect.provideService(HostProcess.Platform, "linux"),
    Effect.provideService(HostProcess.UserId, 1000),
    Effect.provide(NodeServices.layer),
  ),
);
