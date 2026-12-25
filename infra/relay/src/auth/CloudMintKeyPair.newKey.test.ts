// oxlint-disable effecttsgo/any-unknown-in-error-context -- ScratchStack.deploy is typed with `any` in its error channel by Alchemy.
import { KeyPairProvider } from "alchemy/KeyPair";
import * as State from "alchemy/State";
import * as Test from "@alchemy.run/test/Vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { describe, expect } from "vite-plus/test";

import { CloudMintKeyPair } from "./CloudMintKeyPair.ts";

const prod = Test.make({
  providers: KeyPairProvider(),
  state: State.inMemoryState(),
  stage: "prod",
});
const preview = Test.make({
  providers: KeyPairProvider(),
  state: State.inMemoryState(),
  stage: "pr-1",
});

// The stack without the key pair: what a plan looks like that would delete it.
const withoutTheKeyPair = Effect.succeed("no key pair declared");

// The row of the key pair, as `alchemy state list <stack>/<stage> --recursive` prints it.
const keyPairRows = (stack: Test.ScratchStack) =>
  State.listState({ path: `${stack.name}/${stack.stage}`, recursive: true }).pipe(
    Effect.map((paths) => paths.filter((path) => path.endsWith("/CloudMintKeyPair"))),
    // A stage that holds nothing any more is no path at all.
    Effect.catchTags({ InvalidStatePath: () => Effect.succeed<ReadonlyArray<string>>([]) }),
    Effect.provide(stack.state),
  );

// What `alchemy state delete <path>` runs: the record goes, nothing else is touched.
const stateDelete = (stack: Test.ScratchStack, path: string, recursive = false) =>
  State.deleteState({ path, recursive }).pipe(Effect.provide(stack.state));

// The engine's refusal, by its name or by its words.
const REFUSED = /ProtectedResource|RemovalPolicy\.protect/u;

describe("the relay's signing key in production: how it is replaced on purpose", () => {
  prod.test.provider("a deploy keeps the pair, and no plan may delete it", (stack) =>
    Effect.gen(function* () {
      const first = yield* stack.deploy(CloudMintKeyPair);
      const second = yield* stack.deploy(CloudMintKeyPair);
      expect(second.publicKey).toBe(first.publicKey);
      expect(Redacted.value(second.privateKey)).toBe(Redacted.value(first.privateKey));

      const refused = yield* stack.deploy(withoutTheKeyPair).pipe(Effect.exit);
      expect(refused._tag).toBe("Failure");
      expect(String(refused)).toMatch(REFUSED);
      expect(String(refused)).toContain("CloudMintKeyPair");

      // The refusal applied nothing: the next deploy still has the same pair.
      const third = yield* stack.deploy(CloudMintKeyPair);
      expect(third.publicKey).toBe(first.publicKey);
    }),
  );

  prod.test.provider(
    "the key leaked: its record is deleted, and the next deploy makes a pair",
    (stack) =>
      Effect.gen(function* () {
        const leaked = yield* stack.deploy(CloudMintKeyPair);
        const rows = yield* keyPairRows(stack);
        expect(rows).toEqual([`${stack.name}/prod/CloudMintKeyPair`]);

        yield* stateDelete(stack, rows[0]!);
        expect(yield* keyPairRows(stack)).toEqual([]);

        // No refusal: the plan creates a pair, it neither replaces nor deletes one.
        const fresh = yield* stack.deploy(CloudMintKeyPair);
        expect(fresh.publicKey).not.toBe(leaked.publicKey);
        expect(Redacted.value(fresh.privateKey)).not.toBe(Redacted.value(leaked.privateKey));

        // The new pair is kept and protected like the old one was.
        expect((yield* stack.deploy(CloudMintKeyPair)).publicKey).toBe(fresh.publicKey);
        const refused = yield* stack.deploy(withoutTheKeyPair).pipe(Effect.exit);
        expect(refused._tag).toBe("Failure");
        expect(String(refused)).toMatch(REFUSED);
      }),
  );

  prod.test.provider("the store was lost: the first deploy on an empty one makes a pair", (stack) =>
    Effect.gen(function* () {
      const before = yield* stack.deploy(CloudMintKeyPair);

      // Every record of the stage goes, as when the store itself is gone. The pair has no copy
      // anywhere else, so nothing can bring the old one back.
      yield* stateDelete(stack, `${stack.name}/prod`, true);
      const after = yield* stack.deploy(CloudMintKeyPair);
      expect(after.publicKey).not.toBe(before.publicKey);
    }),
  );

  preview.test.provider("outside production the pair is not protected", (stack) =>
    Effect.gen(function* () {
      yield* stack.deploy(CloudMintKeyPair);
      // The control for the refusals above: the same plan goes through on another stage.
      expect(yield* stack.deploy(withoutTheKeyPair)).toBe("no key pair declared");
      expect(yield* keyPairRows(stack)).toEqual([]);
    }),
  );
});
