import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as Story from "../testkit/story/Story.ts";

// What Cloudflare tells a Worker about each request. The harness makes plain requests.
const withCloudflareLocation = Effect.acquireRelease(
  Effect.sync(() =>
    Object.defineProperty(Request.prototype, "cf", {
      configurable: true,
      get: () => ({ colo: "JNB", country: "ZA", city: "Gqeberha", continent: "AF" }),
    }),
  ),
  () => Effect.sync(() => Reflect.deleteProperty(Request.prototype, "cf")),
);

describe("Spec: what request spans say about where a user is", () => {
  it.effect("the continent, and nothing closer", () =>
    Effect.gen(function* () {
      yield* withCloudflareLocation;
      const story = Story.make({ name: "edge-location", recordSpans: true });
      const owner = Story.User.ref("user_edge_location", { email: "owner@example.test" });
      const box = Story.Host.ref("env-edge-location");

      yield* story(
        Story.User.link(owner, box),
        Story.expect("the server spans hold the continent only", ({ ctx }) => {
          const requests = ctx.spans.filter((span) => span.kind === "server");
          expect(requests.length).toBeGreaterThan(0);
          for (const span of requests) {
            expect(span.attributes.get("relay.edge.continent")).toBe("AF");
          }
          for (const span of ctx.spans) {
            const values = [...span.attributes.values()];
            for (const closer of ["JNB", "ZA", "Gqeberha"]) expect(values).not.toContain(closer);
          }
        }),
      );
    }),
  );
});
