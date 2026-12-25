import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { disallowedDriverReason } from "../policy/managedProviders.ts";
import * as ServerSettings from "../serverSettings.ts";
import { BUILT_IN_DRIVERS } from "./builtInDrivers.ts";

const cursor = ProviderDriverKind.make("cursor");
const instanceId = ProviderInstanceId.make("cursor");

const layerSettings = ServerSettings.layer.pipe(
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ManagedPolicy.layerTest()),
  Layer.provide(SqlitePersistence.layerMemory),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-left-out-drivers-" })),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

describe("the driver that needs Cursor's SDK", () => {
  // The registry lists an instance with such a reason as unavailable, and starts nothing for it.
  it("is the only one this build keeps from running, and says why", () => {
    const reasons = BUILT_IN_DRIVERS.flatMap(({ driverKind }) => {
      const reason = disallowedDriverReason(undefined, driverKind);
      return reason === undefined ? [] : [[driverKind, reason]];
    });
    expect(reasons).toEqual([
      [cursor, expect.stringMatching(/^This build does not include Grok Build: .* ACP Registry/)],
    ]);
  });

  it.effect("stays in the settings, and writes no titles any more", () =>
    Effect.gen(function* () {
      const service = yield* ServerSettings.ServerSettingsService;
      const saved = yield* service.updateSettings({
        providerInstances: { [instanceId]: { driver: cursor, enabled: true } },
        textGenerationModelSelection: { instanceId, model: "auto" },
      });
      expect(saved.providerInstances[instanceId]?.driver).toBe(cursor);
      expect(saved.textGenerationModelSelection.instanceId).toBe("codex");
    }).pipe(Effect.provide(layerSettings)),
  );
});
