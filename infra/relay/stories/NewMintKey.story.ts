import { describe, expect, it } from "@effect/vitest";
import {
  RELAY_CLOUD_MINT_KEYS_PATH,
  RelayEnvironmentConnectScope,
  RelayEnvironmentStatusScope,
  RelayWebClientId,
} from "@t3tools/contracts/relay";
import { readRelayJwtKeyId, relayKeyId, signRelayJwt } from "@t3tools/shared/relayJwt";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import * as RelayRuntime from "../src/runtime.ts";
import * as Crypto from "../testkit/story/Crypto.ts";
import * as Story from "../testkit/story/Story.ts";

const START = "2026-12-25T12:00:00.000Z";

interface RelayKey {
  readonly privateKey: string;
  readonly publicKey: string;
}
// The kit's maker of Ed25519 pairs; the computer id it also makes up is not used.
const makeKey = (): RelayKey => {
  const pair = Crypto.makeTestHost();
  return { privateKey: pair.privateKeyPem, publicKey: pair.publicKeyPem };
};
// The key the relay signed with when the computers linked, and the one it signs with now.
const OLD_KEY = makeKey();
const NEW_KEY = makeKey();

const keyIdOf = (publicKey: string) =>
  relayKeyId(publicKey).pipe(Effect.provide(RelayRuntime.layerWebcrypto), Effect.orDie);
// A token as the relay makes its own: signed with the key, and naming it.
const signedBy = (key: RelayKey, typ: string, payload: Readonly<Record<string, unknown>>) =>
  Effect.flatMap(keyIdOf(key.publicKey), (kid) =>
    signRelayJwt({ privateKey: key.privateKey, typ, kid, payload }),
  ).pipe(Effect.provide(RelayRuntime.layerWebcrypto), Effect.orDie);
const proofOf = (bodyText: string) =>
  (JSON.parse(bodyText || "{}") as { readonly proof?: string }).proof ?? "";
const cannotCheckYet = (request: "health" | "mint") =>
  new Response(
    JSON.stringify({
      _tag: "EnvironmentHttpInternalServerError",
      message: `Cloud ${request} request cannot be checked yet; retry later.`,
    }),
    { status: 500, headers: { "content-type": "application/json" } },
  );

// The computer behind the tunnel, answering as apps/server does (its own test of these answers is
// CloudMintKeys.newKey.test.ts): a token that names a key it did not pin makes it ask the relay
// for key manifests, and with none to follow it answers 500, "cannot be checked yet".
const makeComputer = (host: Story.HostRef) => {
  const seen = { pinned: "", manifestAnswers: [] as Array<unknown> };
  const install = (state: Story.StoryState) => {
    const { hostname } = state.getLinkedHost(host);
    // The kit's own computer answers for the key it trusts, which is the relay's present one.
    state.ctx.http.registerHost(hostname, state.ensureHost(host));
    const trusting = state.ctx.http.hostResponders.get(hostname)!;
    state.ctx.http.hostResponders.set(hostname, (recorded, raw) =>
      Effect.gen(function* () {
        const named = yield* readRelayJwtKeyId(proofOf(recorded.bodyText)).pipe(Effect.orDie);
        if (named === (yield* keyIdOf(seen.pinned))) {
          // A link hands the key over without its last line break, so keys are compared by id.
          return named === (yield* keyIdOf(state.ctx.config.cloudMintPublicKey))
            ? yield* trusting(recorded, raw)
            : yield* Effect.die(
                "this story sends the computer no token of a key it pinned earlier",
              );
        }
        seen.manifestAnswers.push((yield* state.ctx.fetch(RELAY_CLOUD_MINT_KEYS_PATH)).body);
        return cannotCheckYet(
          new URL(recorded.url).pathname.endsWith("/health") ? "health" : "mint",
        );
      }),
    );
  };
  return {
    seen,
    pins: (what: string, key: (state: Story.StoryState) => string) =>
      Story.do(`${host.id} pins ${what}`, (state) =>
        Effect.sync(() => {
          seen.pinned = key(state);
          install(state);
        }),
      ),
  };
};

// A request to the relay with an access token made outside it, signed as the relay signs its own.
// It is what a browser holds from before the change, and what a thief of the key can make.
const withTokenSignedBy = (
  key: RelayKey,
  user: Story.UserRef,
  dpop: Story.DpopRef,
  path: string,
  body?: (state: Story.StoryState) => string,
) =>
  Story.do(`POST ${path} with a token signed outside the relay`, (state) =>
    Effect.gen(function* () {
      const session = state.ensureDpop(dpop);
      const now = yield* state.nowSeconds;
      const token = yield* signedBy(key, "t3-relay-dpop-access+jwt", {
        iss: Crypto.TEST_RELAY_ISSUER,
        aud: Crypto.TEST_RELAY_ISSUER,
        sub: user.userId,
        jti: `outside-${now}-${path}-${key === OLD_KEY ? "old" : "new"}`,
        iat: now,
        exp: now + 1_800,
        client_id: RelayWebClientId,
        scope: `${RelayEnvironmentConnectScope} ${RelayEnvironmentStatusScope}`,
        cnf: { jkt: session.key.thumbprint },
      });
      const proof = session.key.signProof({
        method: "POST",
        url: `${Crypto.TEST_RELAY_ISSUER}${path}`,
        iat: now,
        accessToken: token,
      });
      const sent = body?.(state);
      yield* state.http("POST", path, {
        headers: {
          authorization: `DPoP ${token}`,
          dpop: proof,
          ...(sent === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(sent === undefined ? {} : { body: sent }),
      });
    }),
  );

// A link challenge made outside the relay, signed as the relay signs its own.
const challengeSignedBy = (key: RelayKey, user: Story.UserRef) =>
  Story.do("a link challenge signed outside the relay", (state) =>
    Effect.gen(function* () {
      const now = yield* state.nowSeconds;
      state.lastChallenge = yield* signedBy(key, "t3-link-challenge+jwt", {
        kind: "environment_link_challenge",
        iss: Crypto.TEST_RELAY_ISSUER,
        aud: Crypto.TEST_RELAY_ISSUER,
        sub: user.userId,
        jti: `outside-challenge-${now}-${key === OLD_KEY ? "old" : "new"}`,
        iat: now,
        exp: now + 300,
        notificationsEnabled: true,
        liveActivitiesEnabled: true,
        managedTunnelsEnabled: true,
      });
    }),
  );

describe("Spec: the relay signs with a new key (every computer links again)", () => {
  const story = Story.make({
    name: "new-mint-key",
    startTime: START,
    config: {
      cloudMintPrivateKey: Redacted.make(NEW_KEY.privateKey),
      cloudMintPublicKey: NEW_KEY.publicKey,
    },
  });

  it.effect(
    "a computer that linked under the old key is cut off, waiting does not help, and linking again mends it",
    () => {
      const alice = Story.User.ref("user_new_key");
      const box = Story.Host.ref("env-new-key-1", { label: "Linked Before" });
      const browser = Story.Dpop.ref("new-key-browser");
      const computer = makeComputer(box);

      return story(
        // The rows of a link do not hold the relay's key, so a link made here stands for one made
        // before the change. What differs is the key the computer pinned then.
        Story.User.link(alice, box),
        computer.pins("the old key, as its link gave it", () => OLD_KEY.publicKey),

        // The computer is still in the account, and the browser's sign-in still works.
        Story.User.listEnvironments(alice),
        Story.response("the computer is still listed", (res) => {
          expect(res.status).toBe(200);
          expect(JSON.stringify(res.body)).toContain(box.id);
        }),

        Story.User.checkStatus(alice, box, { dpop: browser }),
        Story.response("the browser is told the computer is offline", (res) => {
          expect(res.status).toBe(200);
          expect(res.body).toMatchObject({
            environmentId: box.id,
            status: "offline",
            endpointFailure: "invalid_response",
            error: expect.stringContaining("cannot be checked yet"),
          });
        }),
        Story.expect("the computer asked the relay for newer keys and got none", () => {
          expect(computer.seen.manifestAnswers).toEqual([{ manifests: [] }]);
        }),

        Story.User.connect(alice, box, { dpop: browser }),
        Story.status(502, {
          code: "environment_endpoint_unavailable",
          reason: "endpoint_request_failed",
          endpointFailure: "invalid_response",
        }),

        // A day later nothing has changed by itself: there is no manifest to follow.
        Story.advance("25 hours"),
        Story.User.exchangeDpop(alice, { dpop: browser }),
        Story.ok(),
        Story.User.checkStatus(alice, box, { dpop: browser }),
        Story.ok({ status: "offline", endpointFailure: "invalid_response" }),
        Story.User.connect(alice, box, { dpop: browser }),
        Story.status(502),

        // `connect link` on the computer: the same computer, the same account, a new link.
        Story.User.link(alice, box),
        Story.response("the link hands the computer the relay's present key", (res) => {
          expect((res.body as { readonly cloudMintPublicKey: string }).cloudMintPublicKey).toBe(
            NEW_KEY.publicKey.trim(),
          );
        }),
        computer.pins(
          "the key its new link gave it",
          (state) =>
            (state.lastResponse!.body as { readonly cloudMintPublicKey: string })
              .cloudMintPublicKey,
        ),

        Story.User.checkStatus(alice, box, { dpop: browser }),
        Story.ok({ environmentId: box.id, status: "online" }),
        Story.User.connect(alice, box, { dpop: browser }),
        Story.response("the browser gets a credential for the computer again", (res, state) => {
          expect(res.status).toBe(200);
          expect(res.body).toMatchObject({
            environmentId: box.id,
            endpoint: state.getLinkedHost(box).endpoint,
          });
        }),
      );
    },
  );

  it.effect("at the relay the old key opens nothing any more", () => {
    const alice = Story.User.ref("user_old_key");
    const box = Story.Host.ref("env-old-key-1", { label: "Linked After" });
    const second = Story.Host.ref("env-old-key-2", { label: "Second Computer" });
    const third = Story.Host.ref("env-old-key-3", { label: "Third Computer" });
    const browser = Story.Dpop.ref("old-key-browser");
    const statusPath = `/v1/environments/${box.id}/status`;
    const connectPath = `/v1/environments/${box.id}/connect`;
    const connectBody = (state: Story.StoryState) =>
      JSON.stringify({ clientProofKeyThumbprint: state.ensureDpop(browser).key.thumbprint });

    return story(
      Story.User.link(alice, box),

      // The control: a token made outside the relay with its present key is taken, so the
      // refusals below are about the key and not about how these tokens are made.
      withTokenSignedBy(NEW_KEY, alice, browser, statusPath),
      Story.ok({ environmentId: box.id, status: "online" }),
      withTokenSignedBy(NEW_KEY, alice, browser, connectPath, connectBody),
      Story.ok({ environmentId: box.id }),

      // The same tokens with the old key: a browser's from before the change, or a thief's.
      withTokenSignedBy(OLD_KEY, alice, browser, statusPath),
      Story.status(401),
      withTokenSignedBy(OLD_KEY, alice, browser, connectPath, connectBody),
      Story.status(401),

      // The browser needs nothing new from the user: its sign-in gets it a token of the new key.
      Story.User.checkStatus(alice, box, { dpop: browser }),
      Story.ok({ environmentId: box.id, status: "online" }),

      // The other token the relay takes back is the challenge of a link. Same control, same end.
      challengeSignedBy(NEW_KEY, alice),
      Story.User.completeLink(alice, second),
      Story.ok(),
      challengeSignedBy(OLD_KEY, alice),
      Story.User.completeLink(alice, third),
      Story.status(400, { reason: "challenge_invalid" }),
    );
  });
});
