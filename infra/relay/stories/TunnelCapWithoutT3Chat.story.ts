import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import * as ManagedEndpointProvider from "../src/environments/ManagedEndpointProvider.ts";
import * as RelaySchema from "../src/persistence/schema.ts";
import * as Story from "../testkit/story/Story.ts";

describe("Spec: the tunnel cap on a relay without T3 Chat", () => {
  const story = Story.make({
    name: "tunnel-cap-without-t3-chat",
    startTime: "2026-12-17T12:00:00.000Z",
    // Overrides the kit's T3 Chat settings; the cast is for exactOptionalPropertyTypes.
    config: { t3Chat: undefined as never },
  });

  it.effect("does not apply the free plan's cap, and still stops at 100", () => {
    const alice = Story.User.ref("user_self_hosted");
    const provision = (environmentId: string) =>
      Effect.flatMap(ManagedEndpointProvider.ManagedEndpointProvider, (provider) =>
        provider.provision({
          userId: alice.userId,
          environmentId,
          origin: { localHttpHost: "127.0.0.1", localHttpPort: 3773 },
        }),
      );

    return story(
      Story.User.exists(alice),
      Story.User.getT3ChatLink(alice),
      Story.ok({ available: false, link: null, maxTunnelsOverride: 100 }),
      Story.do("provision 5 environments, 2 over the free plan's cap", ({ ctx }) =>
        Effect.forEach([1, 2, 3, 4, 5], (n) => ctx.run(provision(`env-own-${n}`)), {
          concurrency: "unbounded",
        }).pipe(Effect.map(() => expect(ctx.cloudflare.tunnels.size).toBe(5))),
      ),
      Story.do("fill the account up to 99", ({ ctx }) =>
        Effect.gen(function* () {
          const now = DateTime.formatIso(yield* DateTime.now);
          yield* Effect.promise(() =>
            ctx.db.insert(RelaySchema.relayManagedEndpointAllocations).values(
              Array.from({ length: 94 }, (_, n) => ({
                userId: alice.userId,
                environmentId: `env-filler-${n}`,
                hostname: `filler-${n}.example.test`,
                tunnelId: `tun-filler-${n}`,
                tunnelName: `filler-${n}`,
                createdAt: now,
                updatedAt: now,
              })),
            ),
          );
        }),
      ),
      Story.do("the 100th is provisioned", ({ ctx }) => ctx.run(provision("env-own-100"))),
      Story.expect("the 101st is refused, naming 100", ({ ctx }) =>
        Effect.result(ctx.run(provision("env-own-101"))).pipe(
          Effect.map((result) => {
            expect(Result.isFailure(result)).toBe(true);
            if (Result.isFailure(result)) {
              expect(result.failure).toMatchObject({
                _tag: "ManagedTunnelLimitExceeded",
                maxTunnels: 100,
                activeTunnels: 100,
              });
            }
          }),
        ),
      ),
    );
  });
});
