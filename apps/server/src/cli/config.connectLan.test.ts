import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as NetService from "@t3tools/shared/Net";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { resolveServerConfig } from "./config.ts";

// `loopbackByDefault` is what opens the local network while T3 Connect is on.
it.layer(NodeServices.layer)("the desktop app's server", (it) => {
  it.effect.each([
    { env: {}, opens: undefined },
    { env: { T3CODE_LAN: "false" }, opens: undefined },
    { env: { T3CODE_LAN: "true" }, opens: true },
  ])("lets T3 Connect open the local network only when asked: $env", ({ env, opens }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-connect-lan-" });
      const config = yield* resolveServerConfig(
        {
          mode: Option.some("desktop"),
          port: Option.some(4888),
          host: Option.none(),
          baseDir: Option.some(baseDir),
          cwd: Option.none(),
          devUrl: Option.none(),
          noBrowser: Option.none(),
          bootstrapFd: Option.none(),
          autoBootstrapProjectFromCwd: Option.none(),
          logWebSocketEvents: Option.none(),
          tailscaleServeEnabled: Option.none(),
          tailscaleServePort: Option.none(),
          lan: Option.none(),
        },
        Option.none(),
      ).pipe(
        Effect.provide(
          Layer.mergeAll(ConfigProvider.layer(ConfigProvider.fromEnv({ env })), NetService.layer),
        ),
      );
      expect(config.host).toBe("127.0.0.1");
      expect(config.loopbackByDefault).toBe(opens);
    }),
  );
});
