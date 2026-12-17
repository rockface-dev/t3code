import { describe, expect, it } from "@effect/vitest";

import * as Story from "../testkit/story/Story.ts";

describe("Spec: removing a computer that is online", () => {
  const story = Story.make({
    name: "remove-online-computer",
    startTime: "2026-12-17T12:00:00.000Z",
  });

  it.effect("disconnects its connector, deletes the tunnel and answers success", () => {
    const owner = Story.User.ref("user_remove_online");
    const box = Story.Host.ref("env-online");

    return story(
      Story.User.link(owner, box),
      Story.Cloudflare.setConnections(box, 4),
      Story.User.unlink(owner, box),
      Story.ok({ ok: true }),
      Story.expect("tunnel and DNS name are gone", (state) => {
        const tunnelId = state.getLinkedHost(box).tunnelId!;
        expect(state.ctx.cloudflare.tunnels.get(tunnelId)?.deletedAt).not.toBeNull();
        expect(state.ctx.cloudflare.dnsRecords.size).toBe(0);
      }),
      Story.User.listEnvironments(owner),
      Story.ok({ environments: [] }),
    );
  });
});
