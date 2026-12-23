import { expect, it } from "vite-plus/test";

import { sharesReleaseRepository } from "./cliRelease.ts";

it.each([
  ["a release of ours from before the field", "0.1.17-nightly.20261217.901902", undefined, true],
  ["our release without it in the descriptor", "0.1.18-nightly.20261223.901536", undefined, true],
  ["an official server, which reports none", "0.1.17-nightly.20261217.5712", undefined, false],
  ["a server of another repository", "0.1.18", "example/other", false],
  ["a server of ours", "0.1.18", "rockface-dev/t3code", true],
] as const)("tells whose releases it finds: %s", (_, serverVersion, releaseRepository, ours) => {
  const server = { serverVersion, releaseRepository };
  expect(sharesReleaseRepository(server, "rockface-dev/t3code")).toBe(ours);
  expect(sharesReleaseRepository(server, "example/other")).toBe(
    releaseRepository === "example/other",
  );
});
