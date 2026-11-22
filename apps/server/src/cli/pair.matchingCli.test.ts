// oxlint-disable effecttsgo/node-builtin-import -- CLI integration exercises the filesystem.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestConsole from "effect/testing/TestConsole";

import { runCliWith } from "../binCli.ts";
import {
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
} from "../serverRuntimeState.ts";
import { hostShellWord } from "./invocation.ts";

const layerCliRuntime = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
  TestConsole.layer,
);

const port = 40773; // not the default one: the saved port is what is asked

/** A server of version 0.0.45, on another protocol than this build, that answers nothing else. */
const otherProtocolServer: typeof fetch = async (input) => {
  if (new Request(input).url !== `http://127.0.0.1:${port}/.well-known/t3/environment`) {
    return new Response(null, { status: 404 });
  }
  return Response.json({
    environmentId: "pair-test-environment",
    label: "pair-test",
    platform: { os: "linux", arch: "x64" },
    serverVersion: "0.0.45",
    orchestrationProtocolVersion: 1,
    capabilities: { repositoryIdentity: true },
  });
};

it.effect("names the unpacked runtime of the server's version on another protocol", () =>
  Effect.gen(function* () {
    const baseDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-pair-runtime-test-"));
    yield* persistServerRuntimeState({
      path: NodePath.join(baseDir, "userdata", "server-runtime.json"),
      state: yield* makePersistedServerRuntimeState({
        config: { host: "127.0.0.1", devUrl: undefined },
        port,
      }),
    });
    const platform = yield* HostProcess.Platform;
    const versionDir = NodePath.join(baseDir, "runtime", "versions", "0.0.45");
    const entry = NodePath.join(versionDir, platform === "win32" ? "t3.exe" : "t3");
    NodeFS.mkdirSync(versionDir, { recursive: true });
    NodeFS.writeFileSync(entry, "");
    const render = Effect.gen(function* () {
      const exit = yield* runCliWith(["pair", "--base-dir", baseDir], { version: "0.0.0" }).pipe(
        Effect.provide(layerCliRuntime),
        Effect.exit,
      );
      assert.isTrue(Exit.isFailure(exit));
      return Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "";
    });

    // Without the install sentinel the runtime may be half-unpacked.
    assert.include(yield* render, "Install the matching CLI with");

    NodeFS.writeFileSync(NodePath.join(versionDir, ".install-complete"), "0.0.45\n");
    const call = platform === "win32" ? "& " : "";
    const words = [entry, "--base-dir", baseDir];
    const [quotedEntry, ...args] = words.map((word) => hostShellWord(platform, word));
    assert.include(
      yield* render,
      `Pair with the matching CLI instead: \`${call}${quotedEntry} pair ${args.join(" ")}\`.`,
    );
  }).pipe(
    Effect.provideService(FetchHttpClient.Fetch, otherProtocolServer),
    Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  ),
);
