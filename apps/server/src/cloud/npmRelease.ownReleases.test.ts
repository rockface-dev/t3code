import { expect, it } from "@effect/vitest";
import { ServerNpmReleaseError } from "@t3tools/contracts/server";
import { cliReleaseIndexPageUrl } from "@t3tools/shared/cliRelease";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";

import * as NpmRelease from "./npmRelease.ts";

const version = "0.1.5-nightly.20261030.1";

// Answers each request for the release index and records its URL.
const makeService = Effect.fnUntraced(function* (respond: (call: number) => Response) {
  const urls: URL[] = [];
  const httpClient = HttpClient.make((request) => {
    const url = new URL(request.url);
    urls.push(url);
    return Effect.succeed(HttpClientResponse.fromWeb(request, respond(urls.length)));
  });
  const service = yield* NpmRelease.make().pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.provideService(HostProcess.Environment, {}),
  );
  return { service, urls };
});

it.effect("reads a track's newest release from the repository the updater installs from", () =>
  Effect.gen(function* () {
    const { service, urls } = yield* makeService(() =>
      Response.json([
        { tag_name: "update-feed" },
        { tag_name: `v${version}` },
        { tag_name: "v0.1.5-nightly.20261029.1" },
      ]),
    );
    expect(yield* service.get({ spec: "nightly" })).toEqual({ version });
    expect(yield* service.get({ spec: "nightly" })).toEqual({ version });
    const index = new URL(cliReleaseIndexPageUrl(1));
    expect(urls.map((url) => url.origin + url.pathname)).toEqual([index.origin + index.pathname]);
    yield* TestClock.adjust("1 minute");
    expect(yield* service.get({ spec: "nightly" })).toEqual({ version });
    expect(urls).toHaveLength(2);
  }),
);

it.effect("answers null, in one request, when a short list has nothing on the track", () =>
  Effect.gen(function* () {
    const { service, urls } = yield* makeService(() =>
      Response.json([{ tag_name: `v${version}` }]),
    );
    expect(yield* service.get({ spec: "latest" })).toBeNull();
    expect(urls).toHaveLength(1);
  }),
);

it.effect("fails, and does not answer null, when it stops before the end of the list", () =>
  Effect.gen(function* () {
    const fullPage = Array.from({ length: 100 }, () => ({ tag_name: `v${version}` }));
    const { service, urls } = yield* makeService(() => Response.json(fullPage));
    const found = yield* service.get({ spec: "latest" }).pipe(Effect.result);
    expect(Result.isFailure(found)).toBe(true);
    expect(urls.map((url) => url.searchParams.get("page"))).toEqual(
      Array.from({ length: 10 }, (_, index) => String(index + 1)),
    );
  }),
);

it.effect("reports a failed lookup as a failure, and tries again the next time", () =>
  Effect.gen(function* () {
    const { service } = yield* makeService((call) =>
      call === 1
        ? new Response("rate limited", { status: 403 })
        : Response.json([{ tag_name: `v${version}` }]),
    );
    const first = yield* service.get({ spec: "nightly" }).pipe(Effect.result);
    expect(Result.isFailure(first)).toBe(true);
    if (Result.isFailure(first)) expect(first.failure).toBeInstanceOf(ServerNpmReleaseError);
    expect(yield* service.get({ spec: "nightly" })).toEqual({ version });
  }),
);

it.effect.each(["--registry=https://example.com", "9.9.9"])(
  "asks for nothing when the spec is not a track: %s",
  (spec) =>
    Effect.gen(function* () {
      const { service, urls } = yield* makeService(() => Response.json([]));
      expect(Result.isFailure(yield* service.get({ spec }).pipe(Effect.result))).toBe(true);
      expect(urls).toEqual([]);
    }),
);
