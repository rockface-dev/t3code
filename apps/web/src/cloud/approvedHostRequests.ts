import type { RelayHostRequest } from "@t3tools/contracts/relay";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

/** The least an approved machine stays listed once the relay no longer lists its approval. */
export const CONNECTING_MS = 3 * 60_000;

export interface ApprovedHostRequest {
  readonly accountId: string;
  /** When the relay last listed the approval; at first, when it was given. */
  readonly lastListedAt: number;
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

/**
 * An approval can wait for days for its machine, so the short wait counts from the claim. Changes
 * only the ones still remembered: a machine rejected here must not come back from an older list.
 */
export function noteListedApprovals(
  registry: AtomRegistry.AtomRegistry,
  listed: ReadonlyArray<RelayHostRequest>,
  now: number,
): void {
  const ids = new Set(listed.map(({ requestId }) => requestId));
  const changes = ({ lastListedAt, request }: ApprovedHostRequest) =>
    lastListedAt !== now && ids.has(request.requestId);
  registry.update(approvedHostRequestsAtom, (current) =>
    current.some(changes)
      ? current.map((entry) => (changes(entry) ? { ...entry, lastListedAt: now } : entry))
      : current,
  );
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
    ({ accountId, lastListedAt, request }) =>
      accountId === input.accountId &&
      input.now - lastListedAt <= CONNECTING_MS &&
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
