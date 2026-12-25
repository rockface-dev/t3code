import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";

/**
 * Drivers this build knows but cannot run: they need software whose licence does not let us pass it
 * on, so no download holds it (fork/left-out.ts). The text is what Settings shows for one that
 * somebody has set up, and why its threads do not go on.
 */
const LEFT_OUT_DRIVERS: ReadonlyMap<ProviderDriverKind, string> = new Map([
  [
    ProviderDriverKind.make("cursor"),
    "This build does not include Grok Build: the license of the Cursor SDK does not let us ship it. You can add Grok Build or Cursor from the ACP Registry instead (Add provider, then ACP Registry).",
  ],
]);

/** Why this build cannot run `driver`, or undefined when it can. */
export const leftOutDriverReason = (driver: ProviderDriverKind): string | undefined =>
  LEFT_OUT_DRIVERS.get(driver);
