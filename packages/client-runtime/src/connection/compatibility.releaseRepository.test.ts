import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@t3tools/contracts/environment";
import { expect, it } from "vite-plus/test";

import { orchestrationProtocolCompatibilityError } from "./compatibility.ts";

it("offers no remote update to an older host that installs from another repository", () => {
  const error = orchestrationProtocolCompatibilityError({
    environmentId: EnvironmentId.make("environment-remote"),
    label: "Build Mac",
    platform: { os: "darwin", arch: "arm64" },
    serverVersion: "9.0.0",
    releaseRepository: "example/other",
    orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION - 1,
    capabilities: { repositoryIdentity: true, serverSelfUpdate: "boot-service" },
  });
  expect(error?.message).toContain("Update T3 Code on Build Mac to connect.");
  expect(error).not.toHaveProperty("serverUpdateRequired");
});
