import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSelfUpdateCapability } from "@t3tools/contracts/environment";
import { CLI_RELEASE_REPOSITORY } from "@t3tools/shared/cliRelease";
import { mSource } from "gt-react";
import { expect, it } from "vite-plus/test";

import {
  awaitsTrackSwitch,
  collectChannelSwitchTargets,
  collectServerUpdateTargets,
  type UpdateEverythingMachine,
} from "./updateEverything.logic";

function machine(
  id: string,
  serverVersion: string,
  selfUpdate: ServerSelfUpdateCapability,
  releaseRepository: string | undefined,
  databaseMigration?: number,
): UpdateEverythingMachine {
  return {
    environmentId: EnvironmentId.make(id),
    label: id,
    serverConfig: {
      environment: {
        environmentId: EnvironmentId.make(id),
        label: id,
        platform: { os: "linux", arch: "x64" },
        serverVersion,
        capabilities: {
          repositoryIdentity: true,
          serverSelfUpdate: selfUpdate,
          ...(selfUpdate === "desktop-managed"
            ? { desktopAppUpdate: true, desktopAppChannelSwitch: true }
            : {}),
        },
        ...(databaseMigration === undefined ? {} : { databaseMigration }),
      },
      settings: { continueThreadsAfterServerUpdate: false },
      ...(releaseRepository === undefined ? {} : { releaseRepository }),
    },
    connected: true,
    hostedByThisApp: false,
    canMaintain: true,
    updateState: { status: "idle" },
  };
}

it("an update leaves a server that installs from another repository alone", () => {
  const { targets, skipped } = collectServerUpdateTargets(
    [
      machine("ours", "0.0.40", "boot-service", CLI_RELEASE_REPOSITORY),
      machine("service", "0.0.40", "boot-service", "example/other"),
      machine("desktop", "0.0.40", "desktop-managed", "example/other"),
      machine("official", "0.0.40", "boot-service", undefined),
    ],
    "0.0.50",
  );
  expect(targets.map((target) => target.serverLabel)).toEqual(["ours"]);
  expect(skipped.map((entry) => [entry.label, entry.reason])).toEqual([
    ["service", "update T3 Code on that machine"],
    ["desktop", "update T3 Code on that machine"],
    ["official", "update T3 Code on that machine"],
  ]);
});

it("a track switch leaves a server that installs from another repository alone", () => {
  const version = "0.1.4-nightly.20261027.3796";
  const nightly = { channel: "nightly" as const, version, databaseMigration: 72 };
  const service = machine("service", "0.1.2", "boot-service", "example/other", 70);
  // Current, so only its saved track would change.
  const desktop = machine("desktop", version, "desktop-managed", "example/other");
  const { targets, skipped } = collectChannelSwitchTargets([service, desktop], nightly);
  expect(targets).toEqual([]);
  expect(skipped.map((entry) => [entry.label, entry.reason])).toEqual([
    ["service", "update T3 Code on that machine"],
  ]);
  expect(awaitsTrackSwitch(service, "nightly", mSource)).toBe(false);
  const ours = machine("ours", "0.1.2", "boot-service", CLI_RELEASE_REPOSITORY, 70);
  expect(awaitsTrackSwitch(ours, "nightly", mSource)).toBe(true);
});
