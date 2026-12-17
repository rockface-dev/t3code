import type { RelayHostRequest } from "@t3tools/contracts/relay";
import { Atom, type AtomRegistry } from "effect/reactivity";

/** How long an approved machine stays listed while it connects. */
export const CONNECTING_MS = 3 * 60_000;

export interface ApprovedHostRequest {
  readonly accountId: string;
  readonly approvedAt: number;
  readonly request: RelayHostRequest;
}

/** Shared, so Settings and the account window agree and closing either forgets nothing. */
export const approvedHostRequestsAtom = Atom.make<ReadonlyArray<ApprovedHostRequest>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("managed-relay:web:approved-host-requests"),
);

export function rememberApprovedHostRequest(
  registry: AtomRegistry.AtomRegistry,
  approved: ApprovedHostRequest,
): void {
  forgetApprovedHostRequest(registry, approved.request.environmentId);
  registry.update(approvedHostRequestsAtom, (current) => [...current, approved]);
}

/** For a rejected or removed machine, so its row does not come back. */
export function forgetApprovedHostRequest(
  registry: AtomRegistry.AtomRegistry,
  environmentId: string,
): void {
  registry.update(approvedHostRequestsAtom, (current) =>
    current.filter(({ request }) => request.environmentId !== environmentId),
  );
}

/** The machines approved here that are not linked yet. */
export function stillConnecting(
  approved: ReadonlyArray<ApprovedHostRequest>,
  input: {
    readonly accountId: string | null;
    readonly now: number;
    readonly linkedEnvironmentIds: ReadonlyArray<string>;
  },
): ReadonlyArray<ApprovedHostRequest> {
  return approved.filter(
    ({ accountId, approvedAt, request }) =>
      accountId === input.accountId &&
      input.now - approvedAt < CONNECTING_MS &&
      !input.linkedEnvironmentIds.includes(request.environmentId),
  );
}

/**
 * The relay drops a request once the machine claims it, before the machine is linked. These are the
 * ones to keep listed until then, so the machine does not seem to vanish.
 */
export function claimedHostRequests(
  waiting: ReadonlyArray<RelayHostRequest>,
  connecting: ReadonlyArray<ApprovedHostRequest>,
): ReadonlyArray<RelayHostRequest> {
  return connecting
    .filter(({ request }) => !waiting.some(({ requestId }) => requestId === request.requestId))
    .map(({ request }) => ({ ...request, status: "approved" }));
}
