import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  hostRequestObservedLabel,
  verifiedHostRequestCode,
  type HostRequestDecision,
  managedRelaySessionAtom,
} from "@t3tools/client-runtime/relay";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { RelayHostRequest } from "@t3tools/contracts/relay";
import { MonitorSmartphoneIcon } from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import {
  type ApprovedHostRequest,
  approvedHostRequestsAtom,
  claimedHostRequests,
  forgetApprovedHostRequest,
  noteListedApprovals,
  rememberApprovedHostRequest,
  stillConnecting,
} from "../../cloud/approvedHostRequests";
import {
  decideManagedRelayHostRequestCommand,
  useManagedRelayEnvironments,
  useManagedRelayHostRequests,
  useHostRequestNotice,
} from "../../cloud/managedRelayState";
import { relayFailureReason } from "@t3tools/client-runtime/relay";
import { isElectron } from "../../env";
import { useClientSettings, useClientSettingsHydrated } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { announce } from "../../lib/announce";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { ClerkUserProfileRow } from "../clerk/ClerkUserProfilePage";
import { DialogWindow } from "../DialogWindow";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

function useHostRequestDecision(accountId: string | null) {
  const gt = useGT();
  const m = useMessages();
  const decide = useAtomCommand(decideManagedRelayHostRequestCommand, { reportFailure: false });
  const [busy, setBusy] = useState(false);

  const run = async (request: RelayHostRequest, decision: HostRequestDecision) => {
    if (!accountId || busy) return;
    setBusy(true);
    const result = await decide({ accountId, request, decision });
    setBusy(false);
    if (result._tag === "Success") {
      if (decision === "approve") {
        const approved = { accountId, lastListedAt: Date.now(), request };
        rememberApprovedHostRequest(appAtomRegistry, approved);
      } else {
        forgetApprovedHostRequest(appAtomRegistry, request.environmentId);
      }
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const cause = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: decision === "approve" ? gt`Could not add machine` : gt`Could not reject machine`,
      description:
        relayFailureReason(cause, m) ?? thrownErrorMessage(cause, m) ?? gt`Try again in a moment.`,
    });
  };

  return { busy, run };
}

function HostRequestDetails({ request }: { readonly request: RelayHostRequest }) {
  const observed = hostRequestObservedLabel(request);
  const { platform, arch } = request.reported;
  return (
    <>
      <p>
        <T>
          Reported: <Var>{platform}</Var> <Var>{arch}</Var>, T3 Code{" "}
          <Var>{request.reported.version}</Var>
        </T>
      </p>
      {observed ? (
        <p>
          <T>
            Seen from <Var>{observed}</Var>
          </T>
        </p>
      ) : null}
    </>
  );
}

export function DesktopHostRequestNotice() {
  const enabled = useClientSettings((settings) => settings.hostRequestNotificationsEnabled);
  const hydrated = useClientSettingsHydrated();
  const accountId = useAtomValue(managedRelaySessionAtom)?.accountId;
  return hydrated && enabled && accountId ? (
    <HostRequestWatcher key={accountId} accountId={accountId} />
  ) : null;
}

function HostRequestWatcher({ accountId }: { readonly accountId: string }) {
  const { notice, review, mute } = useHostRequestNotice(accountId);
  const { busy, run } = useHostRequestDecision(accountId);
  const gt = useGT();
  const toast = notice?.kind === "toast" ? notice.request : null;
  const hostName = toast?.reported.hostName;
  const requestId = toast?.requestId;
  const onReview = useEffectEvent(() => review(toast));
  const onDismiss = useEffectEvent(mute);
  const title = gt`Add machine to T3 Connect?`;
  const reviewLabel = gt({
    context: "verb, review a machine's request to join T3 Connect",
  })`Review`;
  const nameLabel = gt`Reported name`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep one toast until the request is reviewed, dismissed or withdrawn
  useEffect(() => {
    if (!requestId) return;
    let active = true;
    const id = toastManager.add({
      type: "info",
      title,
      description: (
        <span className="block truncate">
          {nameLabel} · <bdi>{hostName}</bdi>
        </span>
      ),
      timeout: 0,
      actionProps: {
        children: reviewLabel,
        "aria-haspopup": "dialog",
        className: "static! after:absolute after:inset-0",
        onClick: () => {
          if (active) onReview();
        },
      },
      onClose: () => {
        if (active) onDismiss();
      },
    });
    return () => {
      active = false;
      toastManager.close(id);
    };
  }, [requestId, hostName, title, reviewLabel, nameLabel]);

  if (notice?.kind !== "review") return null;
  const { request, code } = notice;
  return (
    <DialogWindow onWindowClosed={() => review(null)}>
      <AlertDialog
        open
        onOpenChange={(open) => {
          if (!open && !busy) mute();
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription render={<div />}>
              {code ? (
                <>
                  <p
                    className="font-mono text-2xl font-semibold tracking-wider text-foreground"
                    dir="ltr"
                  >
                    {code}
                  </p>
                  <p className="mt-1 text-foreground">
                    <T>Add it only if the machine shows this code.</T>
                  </p>
                </>
              ) : (
                <p className="mt-4 text-destructive-foreground" role="alert">
                  <T>This request's key does not match. Reject it.</T>
                </p>
              )}
              <p className="mt-4">
                {gt`Reported name`} · <bdi>{request.reported.hostName}</bdi>
              </p>
              <HostRequestDetails request={request} />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="ghost" disabled={busy} onClick={mute}>
              <T>Not now</T>
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void run(request, "reject")}>
              <T>Reject</T>
            </Button>
            {code ? (
              <Button disabled={busy} onClick={() => void run(request, "approve")}>
                <T>Add machine</T>
              </Button>
            ) : null}
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </DialogWindow>
  );
}

/** Speaks what the list below only shows: a new machine asks, and how an approved one ended. */
function useSpokenHostRequests(input: {
  readonly accountId: string | null;
  /** Null until the relay has answered for this account. */
  readonly listed: ReadonlyArray<RelayHostRequest> | null;
  readonly approved: ReadonlyArray<ApprovedHostRequest>;
  readonly connecting: ReadonlyArray<ApprovedHostRequest>;
  readonly linkedEnvironmentIds: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const notified = useClientSettings((settings) => settings.hostRequestNotificationsEnabled);
  const known = useRef<{ accountId: string | null; ids: Set<string> } | null>(null);
  const before = useRef<ReadonlyArray<ApprovedHostRequest>>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the relay's polls bring these changes, no handler here sees them
  useEffect(() => {
    const { accountId, listed, approved, connecting, linkedEnvironmentIds } = input;
    const has = (list: ReadonlyArray<ApprovedHostRequest>, id: string) =>
      list.some(({ request }) => request.requestId === id);
    if (listed && known.current?.accountId !== accountId) {
      // These stand on the page as it opens and are read there; only later ones are news.
      known.current = { accountId, ids: new Set(listed.map(({ requestId }) => requestId)) };
    }
    for (const { requestId, reported, status } of listed ?? []) {
      if (status !== "pending" || known.current?.ids.has(requestId)) continue;
      known.current?.ids.add(requestId);
      // The desktop app's own notice is a toast, which is spoken already.
      if (isElectron && notified) continue;
      announce(`${gt`Add machine to T3 Connect?`} ${reported.hostName}`, requestId);
    }
    for (const { accountId: owner, request } of before.current) {
      const { requestId, environmentId, reported } = request;
      // One rejected or removed here is no longer among the approved, and needs no word.
      if (owner !== accountId || has(connecting, requestId) || !has(approved, requestId)) continue;
      const linked = linkedEnvironmentIds.includes(environmentId);
      announce(`${reported.hostName}: ${linked ? gt`Connected` : gt`Not connected`}`, requestId);
    }
    before.current = connecting;
  });
}

/** Machines asking to join this account through `t3 connect --for`. Hidden when there are none. */
export function T3ConnectHostRequests({ className }: { readonly className?: string }) {
  const titleId = useId();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const requests = useManagedRelayHostRequests();
  const { busy, run } = useHostRequestDecision(requests.accountId);
  const listed = requests.data;
  // Every minute too: while the relay cannot be reached the last list stays, and so does the row.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the shared registry holds when the relay last listed an approval, and only a mounted list polls for it
  useEffect(() => {
    if (listed) noteListedApprovals(appAtomRegistry, listed, now);
  }, [listed, now]);
  const environments = useManagedRelayEnvironments();
  const linkedEnvironmentIds = (environments.data ?? []).map((linked) => linked.environmentId);
  const approved = useAtomValue(approvedHostRequestsAtom);
  const { accountId } = requests;
  const connecting = stillConnecting(approved, { accountId, now, linkedEnvironmentIds });
  const waiting = listed ?? [];
  useSpokenHostRequests({ accountId, listed, approved, connecting, linkedEnvironmentIds });
  const claimed = claimedHostRequests(waiting, connecting);
  const list = [...waiting, ...claimed];
  if (list.length === 0 && !requests.error) return null;
  return (
    <section className={cn("border-t py-4", className)} aria-labelledby={titleId}>
      <h3 id={titleId} className="text-sm font-medium text-foreground">
        <T>Machines waiting to join</T>
      </h3>
      {requests.error ? (
        <div className="mt-2 flex items-start justify-between gap-4 text-xs" role="alert">
          <p className="min-w-0 text-destructive-foreground">{requests.error}</p>
          <Button type="button" size="sm" variant="outline" onClick={requests.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
      <ul className="mt-2">
        {list.map((request) => {
          const code = verifiedHostRequestCode(request);
          const { hostName } = request.reported;
          const nameId = `${titleId}-${request.requestId}`;
          return (
            <ClerkUserProfileRow
              key={request.requestId}
              icon={<MonitorSmartphoneIcon className="size-4" />}
            >
              <div className="flex items-start gap-4">
                <div className="min-w-0 flex-1 text-xs leading-4.5 text-muted-foreground">
                  <h4 id={nameId} className="truncate text-sm font-medium text-foreground">
                    {hostName}
                  </h4>
                  <div className="mt-1">
                    <HostRequestDetails request={request} />
                  </div>
                  <p>
                    <T>
                      Requested <Var>{formatRelativeTimeLabel(request.createdAt, m, now)}</Var>
                    </T>
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {claimed.includes(request) ? null : (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-describedby={nameId}
                      disabled={busy}
                      onClick={() => void run(request, "reject")}
                    >
                      <T>Reject</T>
                    </Button>
                  )}
                  {request.status === "pending" && code ? (
                    <Button
                      size="sm"
                      aria-describedby={nameId}
                      disabled={busy}
                      onClick={() => void run(request, "approve")}
                    >
                      <T>Add machine</T>
                    </Button>
                  ) : null}
                </div>
              </div>
              {code ? (
                <p className="mt-2 font-mono text-sm text-foreground">{code}</p>
              ) : (
                <p className="mt-2 text-xs text-destructive-foreground" role="alert">
                  <T>This request's key does not match. Reject it.</T>
                </p>
              )}
              {code ? (
                <p className="text-xs text-muted-foreground" role="status">
                  {request.status === "pending" ? (
                    <T>Add it only if the machine shows this code.</T>
                  ) : (
                    <T>Waiting for the machine to connect</T>
                  )}
                </p>
              ) : null}
            </ClerkUserProfileRow>
          );
        })}
      </ul>
    </section>
  );
}
