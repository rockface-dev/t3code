import * as NodeAssert from "node:assert/strict";

import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ServerConfig } from "@t3tools/contracts/server";
import { CLI_RELEASE_REPOSITORY } from "@t3tools/shared/cliRelease";
import { expect, it } from "@effect/vitest";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { vi } from "vite-plus/test";

import { npmReleaseAtom, npmReleaseFailureMessage } from "./npmRelease";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { serverEnvironment } from "./server";

vi.mock("./server", () => ({
  serverEnvironment: { npmRelease: vi.fn(), configValueAtom: vi.fn() },
}));
vi.mock("./presentation", () => ({
  environmentSummaries: { connectedEnvironmentIdsAtom: Atom.make(["first", "second"]) },
}));
vi.mock("./primaryEnvironment", () => ({
  primaryEnvironmentIdAtom: Atom.make<EnvironmentId | null>(null),
}));

const version = "0.0.46-nightly.20261012.3021";
const first = EnvironmentId.make("first");
const second = EnvironmentId.make("second");
const decodeServerConfig = Schema.decodeUnknownSync(ServerConfig);

const configFor = (
  environmentId: EnvironmentId | null,
  supported = true,
  releaseRepository: string | null = CLI_RELEASE_REPOSITORY,
) =>
  decodeServerConfig({
    environment: {
      environmentId,
      label: environmentId,
      platform: { os: "linux", arch: "x64" },
      serverVersion: version,
      capabilities: {
        repositoryIdentity: true,
        ...(supported ? { npmReleaseLookup: true } : {}),
      },
    },
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test",
    },
    cwd: "/test",
    keybindingsConfigPath: "/test/keybindings.json",
    keybindings: [],
    issues: [],
    providers: [],
    availableEditors: [],
    observability: {
      logsDirectoryPath: "/test/logs",
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
    },
    settings: {},
    ...(releaseRepository === null ? {} : { releaseRepository }),
  });

function setup(supported = true) {
  vi.mocked(serverEnvironment.configValueAtom)
    .mockReset()
    .mockImplementation((environmentId) => Atom.make(configFor(environmentId, supported)));
  return vi.mocked(serverEnvironment.npmRelease).mockReset();
}

it.effect(
  "resolves track metadata through the primary environment and follows primary changes",
  () =>
    Effect.gen(function* () {
      const query = setup();
      query.mockImplementation(({ environmentId }) =>
        Atom.make(
          AsyncResult.success({ version, databaseMigration: environmentId === first ? 42 : 43 }),
        ),
      );
      const registry = AtomRegistry.make();
      const release = npmReleaseAtom("nightly");
      NodeAssert.ok(
        Atom.isWritable<EnvironmentId | null, EnvironmentId | null>(primaryEnvironmentIdAtom),
        "Expected the mocked primary environment atom to be writable.",
      );
      registry.set(primaryEnvironmentIdAtom, first);
      const unmount = registry.mount(release);
      try {
        expect(
          yield* AtomRegistry.getResult(registry, release, { suspendOnWaiting: true }),
        ).toEqual({
          version,
          databaseMigration: 42,
        });
        registry.set(primaryEnvironmentIdAtom, second);
        expect(
          yield* AtomRegistry.getResult(registry, release, { suspendOnWaiting: true }),
        ).toEqual({
          version,
          databaseMigration: 43,
        });
      } finally {
        unmount();
        registry.dispose();
      }
    }),
);

it.effect.each([null, first])(
  "asks a connected server that reads this build's releases when the primary cannot (%s)",
  (primary) =>
    Effect.gen(function* () {
      const query = setup();
      vi.mocked(serverEnvironment.configValueAtom).mockImplementation((environmentId) =>
        Atom.make(configFor(environmentId, true, environmentId === first ? null : undefined)),
      );
      query.mockImplementation(() => Atom.make(AsyncResult.success({ version })));
      const registry = AtomRegistry.make();
      const release = npmReleaseAtom("nightly");
      NodeAssert.ok(
        Atom.isWritable<EnvironmentId | null, EnvironmentId | null>(primaryEnvironmentIdAtom),
        "Expected the mocked primary environment atom to be writable.",
      );
      registry.set(primaryEnvironmentIdAtom, primary);
      const unmount = registry.mount(release);
      try {
        const found = yield* AtomRegistry.getResult(registry, release, { suspendOnWaiting: true });
        expect(found).toEqual({ version });
        expect(query.mock.calls.map(([input]) => input.environmentId)).toEqual([second]);
      } finally {
        unmount();
        registry.dispose();
      }
    }),
);

it.effect("asks a connected server while the primary is not connected", () =>
  Effect.gen(function* () {
    const query = setup();
    query.mockImplementation(() => Atom.make(AsyncResult.success({ version })));
    const registry = AtomRegistry.make();
    const release = npmReleaseAtom("nightly");
    NodeAssert.ok(
      Atom.isWritable<EnvironmentId | null, EnvironmentId | null>(primaryEnvironmentIdAtom),
      "Expected the mocked primary environment atom to be writable.",
    );
    // Its config is known, but it is not among the connected servers.
    registry.set(primaryEnvironmentIdAtom, EnvironmentId.make("offline"));
    const unmount = registry.mount(release);
    try {
      yield* AtomRegistry.getResult(registry, release, { suspendOnWaiting: true });
      expect(query.mock.calls.map(([input]) => input.environmentId)).toEqual([first]);
    } finally {
      unmount();
      registry.dispose();
    }
  }),
);

it.effect("says a server must be updated first when none reads this build's releases", () =>
  Effect.gen(function* () {
    const query = setup();
    vi.mocked(serverEnvironment.configValueAtom).mockImplementation((environmentId) =>
      Atom.make(configFor(environmentId, true, null)),
    );
    const registry = AtomRegistry.make();
    const release = npmReleaseAtom("nightly");
    const unmount = registry.mount(release);
    try {
      const found = yield* AtomRegistry.getResult(registry, release).pipe(Effect.exit);
      NodeAssert.ok(Exit.isFailure(found), "Expected the lookup to fail.");
      expect(npmReleaseFailureMessage(found.cause)).toBe(
        "Could not check for releases: No connected server supports this check. Update one first.",
      );
      expect(query).not.toHaveBeenCalled();
    } finally {
      unmount();
      registry.dispose();
    }
  }),
);
