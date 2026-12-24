import { assert, it } from "@effect/vitest";
import * as Cause from "effect/Cause";

import { expectedErrorText } from "./expectedError.ts";
import { ThemePublishError } from "./theme.ts";
import { CliUpdateError } from "./update.ts";

it("tells a person the sentence of an expected failure, and leaves a fault its trace", () => {
  const offline = new CliUpdateError({
    reason: "Could not list t3 releases.",
    cause: new TypeError("fetch failed", {
      cause: Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }),
    }),
  });
  assert.equal(
    expectedErrorText(Cause.fail(offline)),
    "Could not list t3 releases.\n  Reason: fetch failed\n  Reason: getaddrinfo ENOTFOUND",
  );
  assert.isUndefined(expectedErrorText(Cause.die(offline)));
  assert.isUndefined(expectedErrorText(Cause.fail(new Error())));
  assert.isUndefined(expectedErrorText(Cause.fail("not an error")));
  // A typed error around an exception nobody foresaw is still a fault: the trace is its only record.
  for (const cause of [
    new TypeError("x is not a function"),
    Object.assign(new TypeError("path must be a string"), { code: "ERR_INVALID_ARG_TYPE" }),
    "thrown text",
  ]) {
    const fault = new ThemePublishError({ themesDir: "/themes", cause });
    assert.isUndefined(expectedErrorText(Cause.fail(fault)));
  }
  const denied = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
  const refused = new ThemePublishError({ themesDir: "/themes", cause: denied });
  assert.include(expectedErrorText(Cause.fail(refused)), "Reason: EACCES: permission denied");
});
