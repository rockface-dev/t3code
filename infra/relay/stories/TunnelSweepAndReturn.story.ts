import { describe, expect, it } from "@effect/vitest";
import { eq } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import * as ManagedEndpointProvider from "../src/environments/ManagedEndpointProvider.ts";
import * as RelaySchema from "../src/persistence/schema.ts";
import * as Story from "../testkit/story/Story.ts";

const START = "2026-12-24T12:00:00.000Z";
const ORIGIN = { localHttpHost: "127.0.0.1", localHttpPort: 3773 };

const goesOffline = (host: Story.HostRef) => [
  Story.do(`${host.id} loses its last connection`, (state) =>
    Effect.gen(function* () {
      const tunnel = state.ctx.cloudflare.tunnels.get(state.getLinkedHost(host).tunnelId!)!;
      tunnel.status = "down";
      tunnel.connections = 0;
      tunnel.connsInactiveAt = DateTime.formatIso(yield* DateTime.now);
    }),
  ),
  Story.Host.respondWith(host, { offline: true }),
];

const rowsOf = (state: Story.StoryState, host: Story.HostRef) =>
  Effect.promise(async () => ({
    allocations: await state.ctx.db
      .select()
      .from(RelaySchema.relayManagedEndpointAllocations)
      .where(eq(RelaySchema.relayManagedEndpointAllocations.environmentId, host.id)),
    links: await state.ctx.db
      .select()
      .from(RelaySchema.relayEnvironmentLinks)
      .where(eq(RelaySchema.relayEnvironmentLinks.environmentId, host.id)),
  }));

const setModes = (main: "off" | "dry-run" | "enabled", legacy: "off" | "dry-run" | "enabled") =>
  Story.do(`cleanup ${main}, legacy cleanup ${legacy}`, ({ ctx }) => {
    Object.assign(ctx.config, {
      managedEndpointCleanupMode: main,
      legacyManagedEndpointCleanupMode: legacy,
    });
  });

describe("Spec: the tunnel sweep, and the computer that comes back", () => {
  const story = Story.make({ name: "tunnel-sweep-and-return", startTime: START });

  it.effect.each([
    { off: "3 hours", rest: "2 hours" },
    { off: "a day", rest: "23 hours" },
    { off: "a week", rest: "167 hours" },
  ] as const)(
    "the relay gives a computer that was off for $off a new tunnel at its old address when its server asks",
    ({ rest }) => {
      const owner = Story.User.ref("user_returns");
      const box = Story.Host.ref("env-returns");
      let oldTunnel = "";
      let oldAddress = "";

      return story(
        setModes("enabled", "enabled"),
        Story.User.link(owner, box),
        Story.Host.registerRecovery(box),
        Story.ok({ status: "ready" }),
        Story.do("note its tunnel and address", (state) => {
          oldTunnel = state.getLinkedHost(box).tunnelId!;
          oldAddress = state.getLinkedHost(box).endpoint.httpBaseUrl;
        }),
        goesOffline(box),

        Story.advance("1 hour"),
        Story.reap({ scanned: 0, deleted: 0 }),
        Story.advance(rest),
        // `enqueued` too: the queue's consumer would drop a job that the sweep should not have sent.
        setModes("off", "enabled"),
        Story.reap({ scanned: 1, wouldDelete: 0, wouldDeleteLegacy: 0, enqueued: 0, deleted: 0 }),
        setModes("dry-run", "enabled"),
        Story.reap({ scanned: 1, wouldDelete: 1, wouldDeleteLegacy: 0, enqueued: 0, deleted: 0 }),
        Story.expect("off and dry-run left its tunnel alone", ({ ctx }) => {
          expect(ctx.cloudflare.tunnels.get(oldTunnel)?.deletedAt).toBeNull();
        }),
        setModes("enabled", "enabled"),
        Story.reap({ wouldDelete: 1, deleted: 1, deletedLegacy: 0 }),
        Story.expect("only the tunnel is gone: name, row and link stay", (state) =>
          Effect.gen(function* () {
            expect(state.ctx.cloudflare.tunnels.get(oldTunnel)?.deletedAt).not.toBeNull();
            expect(state.ctx.cloudflare.dnsRecords.size).toBe(1);
            const { allocations, links } = yield* rowsOf(state, box);
            expect(allocations[0]).toMatchObject({ tunnelId: oldTunnel, tunnelReleasedAt: null });
            expect(links[0]?.revokedAt).toBeNull();
          }),
        ),

        // The story plays the server's part here: register the saved tunnel, then ask for a new one.
        Story.Host.registerRecovery(box),
        Story.ok({ status: "recovery_required" }),
        Story.Host.recoverTunnel(box),
        Story.ok(),
        Story.Host.respondWith(box, {}),
        Story.expect("a new tunnel, the same address, one DNS record", (state) => {
          const { tunnelId } = state.getLinkedHost(box);
          expect(tunnelId).not.toBe(oldTunnel);
          expect(state.ctx.cloudflare.tunnels.get(tunnelId!)?.deletedAt).toBeNull();
          expect([...state.ctx.cloudflare.dnsRecords.values()]).toMatchObject([
            { name: new URL(oldAddress).host, content: `${tunnelId}.cfargotunnel.com` },
          ]);
        }),
        Story.response("the address did not change", (res) => {
          expect(res.body).toMatchObject({ endpoint: { httpBaseUrl: oldAddress } });
        }),
        Story.User.checkStatus(owner, box, { dpop: Story.Dpop.ref("after") }),
        Story.ok({ status: "online" }),
        Story.reap({ deleted: 0 }),
      );
    },
  );

  it.effect("counts a swept tunnel toward the account's limit; a legacy one no longer", () => {
    const owner = Story.User.ref("user_counted");
    const seed = (recoveryEnabled: boolean) =>
      Story.Cloudflare.seedManagedTunnels(
        [1, 2, 3].map((n) => ({
          id: `counted-${n}`,
          suffix: `000000000000000${n}`,
          status: "down",
          timestamp: "2026-12-01T12:00:00.000Z",
          recoveryEnabled,
          userId: owner.userId,
        })),
      );
    const fourth = Story.do("provision a fourth computer", ({ ctx }) =>
      Effect.result(
        ctx.run(
          Effect.flatMap(ManagedEndpointProvider.ManagedEndpointProvider, (provider) =>
            provider.provision({ userId: owner.userId, environmentId: "env-4", origin: ORIGIN }),
          ),
        ),
      ).pipe(
        Effect.map((result) => {
          outcome = Result.isFailure(result) ? result.failure._tag : "provisioned";
        }),
      ),
    );
    let outcome = "";
    const legacyStory = Story.make({ name: "tunnel-sweep-legacy-counted", startTime: START });

    return Effect.gen(function* () {
      yield* story(
        Story.User.exists(owner),
        seed(true),
        Story.reap({ deleted: 3, deletedLegacy: 0 }),
        fourth,
      );
      expect(outcome).toBe("ManagedTunnelLimitExceeded");
      yield* legacyStory(
        Story.User.exists(owner),
        setModes("off", "enabled"),
        seed(false),
        Story.reap({ deleted: 3, deletedLegacy: 3 }),
        fourth,
      );
      expect(outcome).toBe("provisioned");
    });
  });

  it.effect(
    "a removal that Cloudflare refused is left to the legacy cleanup, which keeps its rows",
    () => {
      const owner = Story.User.ref("user_refused");
      const box = Story.Host.ref("env-refused");
      let tunnelId = "";

      return story(
        Story.User.link(owner, box),
        Story.Host.registerRecovery(box),
        Story.ok({ status: "ready" }),
        Story.do("note its tunnel", (state) => {
          tunnelId = state.getLinkedHost(box).tunnelId!;
        }),
        Story.Cloudflare.failTunnelOp("tunnel.delete"),
        Story.User.unlink(owner, box),
        Story.status(500),
        Story.Cloudflare.clearFailures(),

        // While its connector is up, no mode takes it.
        Story.do("its connector stays up", ({ ctx }) => {
          ctx.cloudflare.tunnels.get(tunnelId)!.status = "healthy";
        }),
        setModes("enabled", "enabled"),
        Story.advance("72 hours"),
        Story.reap({ scanned: 0, deleted: 0 }),
        goesOffline(box),
        Story.advance("47 hours"),
        Story.reap({ skippedLegacy: 1, deleted: 0 }),
        Story.advance("2 hours"),
        setModes("enabled", "off"),
        Story.reap({ skippedLegacy: 1, wouldDelete: 0, deleted: 0 }),
        setModes("dry-run", "dry-run"),
        Story.reap({ wouldDelete: 0, wouldDeleteLegacy: 1, deleted: 0 }),
        setModes("off", "enabled"),
        Story.reap({ deleted: 1, deletedLegacy: 1 }),
        Story.expect("the tunnel is gone", ({ ctx }) => {
          expect(ctx.cloudflare.tunnels.get(tunnelId)?.deletedAt).not.toBeNull();
        }),
        Story.Host.recoverTunnel(box),
        Story.status(401),
        Story.advance("40 days"),
        Story.cron(),
        Story.expect("the rows are still there after 40 days", (state) =>
          Effect.gen(function* () {
            const { allocations, links } = yield* rowsOf(state, box);
            expect(allocations).toHaveLength(1);
            expect(links).toHaveLength(1);
          }),
        ),

        Story.User.unlink(owner, box),
        Story.cron(),
        Story.expect("removing it once more takes the rows", (state) =>
          Effect.gen(function* () {
            const { allocations, links } = yield* rowsOf(state, box);
            expect(allocations).toHaveLength(0);
            expect(links).toHaveLength(0);
          }),
        ),
      );
    },
  );

  it.effect("a DNS record that Cloudflare did not remove outlives every cleanup", () => {
    const owner = Story.User.ref("user_dns");
    const box = Story.Host.ref("env-dns");

    return story(
      setModes("enabled", "enabled"),
      Story.User.link(owner, box),
      Story.Host.registerRecovery(box),
      Story.do("Cloudflare refuses to delete DNS records", ({ ctx }) => {
        ctx.cloudflare.onDnsOp = (op, target) =>
          op === "dns.delete"
            ? Effect.fail(
                new ManagedEndpointProvider.ManagedEndpointDnsClientError({
                  operation: "delete-record",
                  ...(target === undefined ? {} : { dnsRecordId: target }),
                  cause: new Error("injected"),
                }),
              )
            : undefined;
      }),
      Story.User.unlink(owner, box),
      Story.status(500),
      Story.Cloudflare.clearFailures(),
      goesOffline(box),
      Story.advance("49 hours"),
      Story.reap({ deletedLegacy: 1 }),
      Story.advance("40 days"),
      Story.cron(),
      Story.expect("its DNS record is still there", ({ ctx }) => {
        expect(ctx.cloudflare.dnsRecords.size).toBe(1);
      }),
    );
  });

  it.effect(
    "without the webhook a deleted account's computer keeps its rows and gets its tunnel again",
    () => {
      const gone = Story.User.ref("user_gone");
      const box = Story.Host.ref("env-gone");
      let oldTunnel = "";

      return story(
        setModes("enabled", "enabled"),
        Story.User.link(gone, box),
        Story.Host.registerRecovery(box),
        Story.ok({ status: "ready" }),
        Story.do("Clerk no longer knows the account", (state) => {
          oldTunnel = state.getLinkedHost(box).tunnelId!;
          const { ctx } = state;
          ctx.identity.users.clear();
          ctx.identity.sessionTokens.clear();
          ctx.identity.oauthTokens.clear();
        }),
        goesOffline(box),
        Story.advance("3 hours"),
        Story.reap({ deleted: 1 }),
        Story.Host.recoverTunnel(box),
        Story.ok(),
        Story.do("its new tunnel connects and stays up", (state) => {
          const { tunnelId } = state.getLinkedHost(box);
          expect(tunnelId).not.toBe(oldTunnel);
          state.ctx.cloudflare.tunnels.get(tunnelId!)!.status = "healthy";
        }),
        Story.advance("40 days"),
        Story.cron(),
        Story.expect("its new tunnel and its rows are still there", (state) =>
          Effect.gen(function* () {
            const { tunnelId } = state.getLinkedHost(box);
            expect(state.ctx.cloudflare.tunnels.get(tunnelId!)?.deletedAt).toBeNull();
            const { allocations, links } = yield* rowsOf(state, box);
            expect(allocations).toHaveLength(1);
            expect(links).toHaveLength(1);
            const deletions = yield* Effect.promise(() =>
              state.ctx.db
                .select()
                .from(RelaySchema.relayAccountDeletions)
                .where(eq(RelaySchema.relayAccountDeletions.userId, gone.userId)),
            );
            expect(deletions).toHaveLength(0);
          }),
        ),
      );
    },
  );
});
