import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RelayHostRequest } from "@t3tools/contracts/relay";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import {
  approvedHostRequestsAtom,
  claimedHostRequests,
  CONNECTING_MS,
  forgetApprovedHostRequest,
  noteListedApprovals,
  rememberApprovedHostRequest,
  stillConnecting,
} from "./approvedHostRequests";

const request: RelayHostRequest = {
  requestId: "hr_0123456789abcdef",
  status: "pending",
  environmentId: EnvironmentId.make("env-1"),
  environmentPublicKey: "key",
  hostKeyThumbprint: "thumbprint",
  managedTunnelsEnabled: true,
  reported: { hostName: "my-computer", platform: "linux", arch: "x64", version: "1.0.0" },
  observed: null,
  createdAt: "2026-12-17T08:00:00.000Z",
  lastSeenAt: "2026-12-17T08:00:00.000Z",
  expiresAt: "2026-12-24T08:00:00.000Z",
  decidedAt: null,
};
const approved = [{ accountId: "user-1", lastListedAt: 1_000, request }];
const current = { accountId: "user-1", now: 1_000, linkedEnvironmentIds: ["env-other"] };

describe("stillConnecting", () => {
  it("keeps an approved machine until it is linked", () => {
    expect(stillConnecting(approved, current)).toEqual(approved);
    expect(stillConnecting(approved, { ...current, linkedEnvironmentIds: ["env-1"] })).toEqual([]);
  });

  it("gives up after a while, and never shows another account's machine", () => {
    const last = 1_000 + CONNECTING_MS;
    expect(stillConnecting(approved, { ...current, now: last })).toEqual(approved);
    expect(stillConnecting(approved, { ...current, now: last + 1 })).toEqual([]);
    expect(stillConnecting(approved, { ...current, accountId: "user-2" })).toEqual([]);
    expect(stillConnecting(approved, { ...current, accountId: null })).toEqual([]);
  });
});

describe("claimedHostRequests", () => {
  it("lists an approved machine itself only once the relay dropped its request", () => {
    expect(claimedHostRequests([request], approved)).toEqual([]);
    expect(claimedHostRequests([], approved)).toEqual([{ ...request, status: "approved" }]);
  });
});

describe("approvedHostRequestsAtom", () => {
  it("outlives the window that approved, holds a machine once, and forgets a removed one", () => {
    const registry = AtomRegistry.make();
    const close = registry.mount(approvedHostRequestsAtom);
    rememberApprovedHostRequest(registry, { ...approved[0]!, lastListedAt: 1 });
    rememberApprovedHostRequest(registry, approved[0]!);
    close();
    expect(registry.get(approvedHostRequestsAtom)).toEqual(approved);
    const listed: ReadonlyArray<RelayHostRequest> = [{ ...request, status: "approved" }];
    const before = registry.get(approvedHostRequestsAtom);
    noteListedApprovals(registry, [], 2_000);
    noteListedApprovals(registry, listed, 1_000);
    expect(registry.get(approvedHostRequestsAtom)).toBe(before);
    noteListedApprovals(registry, listed, 2_000);
    expect(registry.get(approvedHostRequestsAtom)).toEqual([
      { ...approved[0]!, lastListedAt: 2_000 },
    ]);
    forgetApprovedHostRequest(registry, "env-1");
    noteListedApprovals(registry, listed, 3_000);
    expect(registry.get(approvedHostRequestsAtom)).toEqual([]);
  });
});
