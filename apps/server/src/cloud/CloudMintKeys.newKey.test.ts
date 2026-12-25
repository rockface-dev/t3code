import { describe, expect, it } from "@effect/vitest";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's Crypto has no generateKeyPairSync.
import * as NodeCrypto from "node:crypto";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { RELAY_CLOUD_MINT_KEYS_PATH } from "@t3tools/contracts/relay";
import { RELAY_MINT_REQUEST_TYP, relayKeyId, signRelayJwt } from "@t3tools/shared/relayJwt";
import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Signature from "effect/crypto/Signature";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as CloudMintKeys from "./CloudMintKeys.ts";
import {
  CLOUD_MINT_KEY_MANIFEST,
  CLOUD_MINT_PUBLIC_KEY,
  RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
  RELAY_URL_SECRET,
} from "./config.ts";

const ISSUER = "https://relay.example";
const AUDIENCE = "t3-env:env-1";
const Claims = Schema.Struct({ iss: Schema.String, sub: Schema.String });

const keyPair = () =>
  NodeCrypto.generateKeyPairSync("ed25519", {
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });

const crypto = Layer.mergeAll(Signature.layerWebCrypto, Digest.layerWebCrypto).pipe(
  Layer.provide(SecureRandom.layerWebCrypto),
);

// A computer's stored link, and a relay that has no key manifest to offer, as ours has none.
const makeComputer = () => {
  const stored = new Map<string, Uint8Array>();
  const relay = { asked: 0 };
  const secrets = ServerSecretStore.ServerSecretStore.of({
    get: (name) => Effect.sync(() => Option.fromUndefinedOr(stored.get(name))),
    set: (name, value) => Effect.sync(() => void stored.set(name, value)),
    create: (name, value) => Effect.sync(() => void stored.set(name, value)),
    getOrCreateRandom: () => Effect.die("unused"),
    remove: (name) => Effect.sync(() => void stored.delete(name)),
  });
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      expect(request.method).toBe("GET");
      expect(request.url).toBe(`${ISSUER}${RELAY_CLOUD_MINT_KEYS_PATH}`);
      relay.asked += 1;
      return HttpClientResponse.fromWeb(request, Response.json({ manifests: [] }));
    }),
  );
  const layer = CloudMintKeys.layer.pipe(
    Layer.provide(Layer.succeed(ServerSecretStore.ServerSecretStore, secrets)),
    Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    Layer.provide(
      Layer.succeed(ServerEnvironment.ServerEnvironment, {
        getEnvironmentId: Effect.succeed(EnvironmentId.make("env-1")),
        getDescriptor: Effect.die("unused"),
      }),
    ),
    Layer.provide(crypto),
  );
  // What a link writes: the relay's key of that moment, and no manifest followed from an older one.
  const link = (publicKey: string) =>
    Effect.all([
      secrets.set(CLOUD_MINT_PUBLIC_KEY, new TextEncoder().encode(publicKey)),
      secrets.set(RELAY_URL_SECRET, new TextEncoder().encode(ISSUER)),
      secrets.set(RELAY_ENVIRONMENT_CREDENTIAL_SECRET, new TextEncoder().encode("env-credential")),
      secrets.remove(CLOUD_MINT_KEY_MANIFEST),
    ]);
  return { relay, layer, link };
};

// How this computer judges a request to hand out a credential, signed as the relay signs: with
// the id of its key in the token.
const judges = (signer: { readonly privateKey: string; readonly publicKey: string }) =>
  Effect.gen(function* () {
    const now = Math.floor((yield* Clock.currentTimeMillis) / 1_000);
    const token = yield* signRelayJwt({
      privateKey: signer.privateKey,
      typ: RELAY_MINT_REQUEST_TYP,
      kid: yield* relayKeyId(signer.publicKey),
      payload: { iss: ISSUER, aud: AUDIENCE, sub: "user", iat: now, exp: now + 60 },
    });
    const keys = yield* CloudMintKeys.CloudMintKeys;
    const verified = yield* keys.verify(Claims, {
      token,
      typ: RELAY_MINT_REQUEST_TYP,
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    return verified._tag;
  });

describe("a computer whose relay took a new key without announcing it", () => {
  it.effect(
    "holds the new key's requests, still obeys the old key, until it is linked again",
    () => {
      const computer = makeComputer();
      const oldKey = keyPair();
      const newKey = keyPair();
      return Effect.gen(function* () {
        const keys = yield* CloudMintKeys.CloudMintKeys;
        yield* computer.link(oldKey.publicKey);

        // The relay now signs with a key this computer never heard of. It asks the relay, gets no
        // manifest, and answers "cannot tell yet", which its HTTP layer sends as 500, not 401.
        expect(yield* judges(newKey)).toBe("Unavailable");
        expect(computer.relay.asked).toBe(1);

        // Waiting mends nothing: a day later it asks again and still cannot tell.
        yield* TestClock.adjust("25 hours");
        expect(yield* judges(newKey)).toBe("Unavailable");
        expect(computer.relay.asked).toBe(2);

        // The old key still opens this computer: whoever holds it can ask for a credential.
        expect(yield* judges(oldKey)).toBe("Verified");

        // `connect link` pins the relay's present key. Now the new key is obeyed and the old one
        // is a key this computer does not know.
        yield* keys.replaceLink(computer.link(newKey.publicKey));
        expect(yield* judges(newKey)).toBe("Verified");
        expect(yield* judges(oldKey)).toBe("Unavailable");
      }).pipe(Effect.provide(Layer.merge(computer.layer, crypto)));
    },
  );
});
