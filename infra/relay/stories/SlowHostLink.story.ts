import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import * as Story from "../testkit/story/Story.ts";

/** Until `ready()` holds, woken by `signal`, or until the request has already answered. */
const settle = <A, E>(
  signal: Queue.Queue<void>,
  ready: () => boolean,
  request: Fiber.Fiber<A, E>,
) =>
  Effect.raceFirst(
    Effect.gen(function* () {
      while (!ready()) yield* Queue.take(signal);
    }),
    Effect.asVoid(Fiber.await(request)),
  );

/**
 * The recorded failure: about 1.2 s of earlier Cloudflare calls, then a 7.9 s tunnel
 * configuration, each under Cloudflare's own 8 s limit and 9.1 s in all.
 */
const linkThroughSlowCloudflare = (box: Story.HostRef): Story.StoryStep => ({
  kind: "host",
  summary: "host links while Cloudflare takes 1.2 s to create the tunnel and 7.9 s to configure it",
  run: Effect.fn("linkThroughSlowCloudflare")(function* (state: Story.StoryState) {
    const cloudflare = state.ctx.cloudflare;
    const created = yield* Queue.unbounded<void>();
    let creating = 0;
    cloudflare.onTunnelOp = (op) =>
      op === "tunnel.create"
        ? Effect.sync(() => {
            creating += 1;
            Queue.offerUnsafe(created, undefined);
          }).pipe(Effect.andThen(Effect.sleep("1200 millis")))
        : undefined;
    const slow = cloudflare.slowTunnelOp;
    if (slow === undefined) return yield* Effect.die("slow tunnel.putConfiguration first");
    const request = yield* Effect.forkChild(Story.Host.linkEnrollment(box).run(state));
    yield* settle(created, () => creating > 0, request);
    yield* TestClock.adjust("1200 millis");
    yield* settle(slow.changes, () => slow.waiting > 0, request);
    yield* TestClock.adjust("7900 millis");
    yield* Fiber.join(request);
    cloudflare.onTunnelOp = undefined;
  }),
});

/** Holds Cloudflare's slowed call until just before 25 s, checks it is still running, then 25 s. */
const linkCutAt25Seconds = (box: Story.HostRef): Story.StoryStep => ({
  kind: "host",
  summary: "host links while Cloudflare does not answer",
  run: Effect.fn("linkCutAt25Seconds")(function* (state: Story.StoryState) {
    const slow = state.ctx.cloudflare.slowTunnelOp;
    if (slow === undefined) return yield* Effect.die("slow tunnel.putConfiguration first");
    const request = yield* Effect.forkChild(Story.Host.linkEnrollment(box).run(state));
    yield* settle(slow.changes, () => slow.waiting > 0, request);
    yield* TestClock.adjust("24900 millis");
    expect(slow.waiting).toBe(1);
    yield* TestClock.adjust("100 millis");
    yield* Fiber.join(request);
  }),
});

const approved = (owner: Story.UserRef, box: Story.HostRef): ReadonlyArray<Story.StoryStep> => [
  Story.User.exists(owner),
  Story.Host.requestEnrollment(box),
  Story.ok({ status: "pending" }),
  Story.User.approveHostRequest(owner, box),
  Story.ok(),
  Story.Host.pollEnrollment(box),
  Story.ok({ status: "approved" }),
];

describe("Spec: a host's enrollment link while Cloudflare is slow", () => {
  const story = Story.make({ name: "slow-host-link", startTime: "2026-12-22T12:00:00.000Z" });

  it.effect("links when provisioning takes 9.1 s, past the API's 9 s", () => {
    const owner = Story.User.ref("user_slow_host_link", { email: "owner@example.test" });
    const box = Story.Host.ref("env-slow-host-link");

    return story(
      approved(owner, box),
      Story.Cloudflare.slowTunnelOp("tunnel.putConfiguration", "7900 millis"),
      linkThroughSlowCloudflare(box),
      Story.ok({ cloudUserId: owner.userId }),
      Story.Host.pollEnrollment(box),
      Story.ok({ status: "linked", challenge: null }),
    );
  });

  it.effect("is cut at 25 s", () => {
    const owner = Story.User.ref("user_stuck_host_link", { email: "owner@example.test" });
    const box = Story.Host.ref("env-stuck-host-link");

    return story(
      approved(owner, box),
      Story.Cloudflare.slowTunnelOp("tunnel.putConfiguration", "60 seconds"),
      linkCutAt25Seconds(box),
      Story.status(504, { error: "relay_request_deadline_exceeded" }),
    );
  });
});
