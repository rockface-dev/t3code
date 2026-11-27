import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AnalyticsService from "./AnalyticsService.ts";

/** One event from a server with no telemetry settings at all, in the given host environment. */
const sendWithDefaults = (hostEnvironment: NodeJS.ProcessEnv) =>
  Effect.gen(function* () {
    const sent: Array<{ readonly url: string; readonly tier: unknown }> = [];
    const client = HttpClient.make((request) =>
      Effect.sync(() => {
        const body =
          request.body._tag === "Uint8Array"
            ? (JSON.parse(new TextDecoder().decode(request.body.body)) as { tier?: unknown })
            : {};
        sent.push({ url: request.url, tier: body.tier });
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }),
    );
    yield* Effect.gen(function* () {
      const analytics = yield* AnalyticsService.AnalyticsService;
      yield* analytics.record("provider.turn.completed", {
        provider: "codex",
        model: "custom:codex",
        inputTokens: 1,
      });
      yield* analytics.flush;
    }).pipe(
      Effect.provide(
        AnalyticsService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              ServerConfig.ServerConfig.layerTest(process.cwd(), {
                prefix: "t3-telemetry-defaults-",
              }),
              ConfigProvider.layer(ConfigProvider.fromUnknown({})),
              Layer.succeed(HostProcess.Environment, hostEnvironment),
              Layer.succeed(HostProcess.Platform, "linux"),
              Layer.succeed(HostProcess.Architecture, "arm64"),
              Layer.succeed(HttpClient.HttpClient, client),
              ManagedPolicy.layerTest(),
              ServerSettings.layerTest(),
            ),
          ),
        ),
      ),
    );
    return sent;
  });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("Analytics defaults", (it) => {
  it.effect("with no settings, events go to this build's own ingest server and nowhere else", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* sendWithDefaults({}), [
        { url: "https://ingest.shipdifferent.dev/v2/events", tier: "minimal" },
      ]);
    }),
  );

  it.effect("with no settings, nothing is sent from a CI runner or with DO_NOT_TRACK", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* sendWithDefaults({ CI: "true" }), []);
      assert.deepEqual(yield* sendWithDefaults({ DO_NOT_TRACK: "1" }), []);
    }),
  );
});
