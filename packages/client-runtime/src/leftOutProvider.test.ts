import { expect, it } from "vite-plus/test";

import { isFirstClassAcpAgent } from "./acpAgents.ts";
import { NEW_PROVIDER_DEFINITIONS } from "./newProvider.ts";

// What takes the place of Cursor's SDK: the same agents from the ACP Registry.
it("offers Cursor and Grok Build from the ACP Registry, not as a provider of our own", () => {
  expect(NEW_PROVIDER_DEFINITIONS.map(({ driverKind }) => driverKind)).not.toContain("cursor");
  expect(["cursor", "grok-build"].some((id) => isFirstClassAcpAgent({ id }))).toBe(false);
  expect(isFirstClassAcpAgent({ id: "claude-acp" })).toBe(true);
});
