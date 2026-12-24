import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Command from "effect/cli/Command";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";
import * as TestConsole from "effect/testing/TestConsole";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import { pinnedRuntimePaths } from "../cloud/pinnedRuntime.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ProcessRunner from "../processRunner.ts";
import { serviceCommand } from "./service.ts";
import { runUpdate } from "./update.ts";
import { answer, recordServer } from "./waitForServer.testkit.ts";

const logPath = "/t3-home/userdata/logs/boot-service.log";

/** A service that is installed, as `install` and `status` report it. */
const installedService = (current: boolean) => {
  const unitPath = "/t3-home/t3code.service";
  return BootService.BootService.of({
    status: Effect.succeed({ supported: true, installed: true, current, unitPath, logPath }),
    withStopped: (operation) => operation,
    restart: Effect.succeed("restarted"),
    install: () =>
      Effect.succeed({
        program: ["/test/t3/runtime/versions/1.0.0/t3", "__service-launcher"],
        baseDir: "/test/t3",
        unitPath,
        logPath,
      }),
    uninstall: Effect.succeed(true),
  });
};

const processOutput = (stdout: string) => ({
  stdout,
  stderr: "",
  code: ChildProcessSpawner.ExitCode(0),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

const layerTest = Layer.mergeAll(NodeServices.layer, NetService.layer, FetchHttpClient.layer);

it.layer(layerTest)("a command that starts the service", (it) => {
  it.effect.each([
    { label: "fails when the new version never answers", said: "did not answer" },
    {
      label: "fails when the installed version never answers",
      current: true,
      said: "did not answer",
    },
    { label: "waits for a slow start", answersFrom: 2, said: "Service updated" },
    {
      label: "names another server",
      answersFrom: 1,
      managed: false,
      said: "Another T3 Code server",
    },
  ])("install $label", ({ current = false, answersFrom = Infinity, managed = true, said }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-service-cli-test-" });
      yield* recordServer(baseDir, managed);
      const asked = Promise.withResolvers<void>();
      let requests = 0;
      const running = yield* Command.runWith(serviceCommand, { version: packageJson.version })([
        "install",
        "--base-dir",
        baseDir,
      ]).pipe(
        Effect.as(""),
        Effect.catchTags({ UserError: (error) => Effect.succeed(error.message) }),
        Effect.zipWith(TestConsole.logLines, (failure, lines) => ({
          failure,
          output: lines.join("\n"),
        })),
        Effect.provideService(BootService.BootService, installedService(current)),
        Effect.provideService(HostProcess.Environment, {}),
        Effect.provideService(FetchHttpClient.Fetch, (_input, init) => {
          asked.resolve();
          if (++requests >= answersFrom) return answer();
          return new Promise((_resolve, reject) =>
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
          );
        }),
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
            Layer.fresh(TestConsole.layer),
          ),
        ),
        Effect.forkChild,
      );
      yield* Effect.promise(() => asked.promise);
      yield* TestClock.adjust(answersFrom === Infinity ? "2 minutes" : "1 minute");
      const { failure, output } = yield* Fiber.join(running);
      if (answersFrom === Infinity) {
        expect(failure).toContain(said);
        expect(failure).toContain(logPath);
        expect(output).not.toMatch(/Service updated|already installed/);
      } else {
        expect(failure).toBe("");
        expect(output).toContain(said);
      }
    }),
  );

  it.effect.each([
    { name: "says so when the restarted service never answers", answers: false },
    { name: "waits until the restarted service answers", answers: true },
  ])("$name", ({ answers }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-restart-" });
      const unitDir = path.join(baseDir, "units");
      const targetVersion = "99.0.0";
      for (const version of ["0.0.1", targetVersion]) {
        const runtime = pinnedRuntimePaths(path, baseDir, version, "linux");
        yield* fs.makeDirectory(runtime.versionDir, { recursive: true });
        yield* fs.writeFileString(runtime.entryPath, "");
        yield* fs.writeFileString(runtime.sentinelPath, `${version}\n`);
      }
      yield* recordServer(baseDir);
      // The answers of a systemd that runs the service, and of the versions on disk.
      const runner = ProcessRunner.ProcessRunner.of({
        run: ({ command, args }) => {
          const version = path.basename(path.dirname(command));
          const ready = { status: "ready", version, launcherProtocol: Number(args[4]) };
          return Effect.succeed(
            processOutput(
              command === "busctl"
                ? JSON.stringify({ type: "as", data: [unitDir] })
                : args.includes("__service-preflight")
                  ? JSON.stringify(ready)
                  : args.includes("--version")
                    ? `t3 v${version}\n`
                    : args.includes("show-user")
                      ? "yes\n"
                      : args.includes("is-enabled")
                        ? "enabled\n"
                        : "p1\nftxt\nn/usr/bin/true\n",
            ),
          );
        },
      });
      const asked = yield* Deferred.make<void>();
      const layerHost = Layer.mergeAll(
        Layer.succeed(ProcessRunner.ProcessRunner, runner),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Deferred.succeed(asked, undefined).pipe(
              Effect.andThen(
                answers
                  ? Effect.succeed(
                      HttpClientResponse.fromWeb(
                        request,
                        Response.json({
                          environmentId: "update-test-environment",
                          label: "update-test",
                          platform: { os: "linux", arch: "x64" },
                          serverVersion: targetVersion,
                          capabilities: {},
                        }),
                      ),
                    )
                  : Effect.never,
              ),
            ),
          ),
        ),
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: baseDir } })),
      );
      const service = yield* BootService.make({
        baseDir,
        logsDir: baseDir,
        cliVersion: "0.0.1",
      }).pipe(Effect.provide(layerHost));
      yield* service.install();
      const running = yield* runUpdate({
        baseDir,
        logsDir: baseDir,
        databasePath: path.join(baseDir, "userdata", "statev2.sqlite"),
        serverRuntimeStatePath: path.join(baseDir, "userdata", "server-runtime.json"),
        channel: undefined,
        requestedVersion: targetVersion,
        allowDowngrade: false,
        assumeYes: true,
      }).pipe(
        Effect.as(""),
        Effect.catch((error) => Effect.succeed(error.message)),
        Effect.zipWith(TestConsole.logLines, (failure, lines) => ({
          failure,
          output: lines.join("\n"),
        })),
        Effect.provideService(BootService.BootService, service),
        Effect.provide(
          Layer.mergeAll(layerHost, ManagedPolicy.layerTest(), Layer.fresh(TestConsole.layer)),
        ),
        Effect.forkChild,
      );
      yield* Deferred.await(asked);
      if (!answers) yield* TestClock.adjust("2 minutes");
      const { failure, output } = yield* Fiber.join(running);
      const restarted = `Background service restarted on ${targetVersion}`;
      if (answers) {
        assert.equal(failure, "");
        assert.include(output, restarted);
      } else {
        assert.include(failure, `t3@${targetVersion}, but its server did not answer`);
        assert.include(failure, path.join(baseDir, "boot-service.log"));
        assert.notInclude(output, restarted);
      }
    }).pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.UserId, 1000),
      Effect.provideService(HostProcess.Environment, { PATH: "" }),
    ),
  );
});
