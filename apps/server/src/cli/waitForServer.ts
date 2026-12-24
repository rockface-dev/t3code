import { ExecutionEnvironmentDescriptor } from "@t3tools/contracts/environment";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as CliError from "effect/cli/CliError";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { resolveHostCliHint } from "./invocation.ts";

/**
 * Asks what `t3 pair` asks, but not with its code: pair.ts loads the server's authentication,
 * which loads service.ts again through the self-update, and the program then stops at its start.
 */
const serverAnswers = (origin: string) =>
  HttpClient.get(new URL("/.well-known/t3/environment", origin).toString()).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(ExecutionEnvironmentDescriptor)),
    Effect.timeout("2500 millis"),
    Effect.isSuccess,
  );

/**
 * Fails unless a server of this T3 home answers, found and asked as `t3 pair` does it. The
 * service manager cannot say: it calls a server that is about to stop on an error active.
 */
export const waitForServer = Effect.fn("cli.service.wait_for_server")(function* (input: {
  readonly baseDir: string;
  readonly version: string;
  readonly logPath: string;
}) {
  // As the service: never the development state this shell may be set to.
  const { serverRuntimeStatePath } = yield* ServerConfig.deriveServerPaths(
    input.baseDir,
    undefined,
  );
  yield* Console.log("Waiting for the server to answer...");
  const server = yield* Effect.gen(function* () {
    const state = Option.getOrUndefined(yield* readLiveServerRuntimeState(serverRuntimeStatePath));
    if (state === undefined) return undefined;
    return (yield* serverAnswers(state.origin)) ? state : undefined;
  }).pipe(
    Effect.repeat({ until: (state) => state !== undefined, schedule: Schedule.spaced("1 second") }),
    Effect.timeoutOption("2 minutes"),
    Effect.map(Option.getOrUndefined),
  );
  if (server === undefined) {
    const restart = yield* resolveHostCliHint("service restart", Option.some(input.baseDir));
    return yield* new CliError.UserError({
      cause: "service-start",
      userMessage: [
        `The service is set up with t3@${input.version}, but its server did not answer within 2 minutes. It may still be starting.`,
        `Log: ${input.logPath}`,
        `Next: Read the end of that log. If it shows an error, fix that, then run \`${restart}\`. If it is still upgrading the database, leave it running until that is done.`,
      ].join("\n  "),
    });
  }
  if (server.serviceManaged !== true) {
    yield* Console.log(
      `Another T3 Code server (pid ${server.pid}) already uses this T3 home. The service starts once that server stops.`,
    );
  }
});
